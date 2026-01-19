import fs from "fs";
import path from "path";
import { CONFIG } from "./config";
import { log } from "./logger";
import type { QuoteEvt } from "./strategy_mm";

type TokenState = {
  quotes: number;
  skips: number;
  lastBook: string;
  lastQuote: string;
  lastMid: number;

  inv: number;       // shares
  cash: number;      // USDC
};

type FillRow = {
  t: number;
  token: string;
  side: "BUY" | "SELL";
  price: number;
  size: number;
  fee: number;
  rebate: number;
  cashAfter: number;
  invAfter: number;
  mid: number;
  m2m: number;
};

function shortId(s: string) {
  return s.slice(0, 6) + ".." + s.slice(-4);
}

export class TestingReporter {
  private startedAt = Date.now();
  private snapshots = 0;
  private fills = 0;
  private makerFills = 0;
  private takerCross = 0;

  private skipsByReason: Record<string, number> = {};
  private perToken: Record<string, TokenState> = {};

  private logDir = CONFIG.LOG_DIR;
  private tradesCsvPath = path.join(this.logDir, "paper_trades.csv");
  private hbCsvPath = path.join(this.logDir, "paper_heartbeat.csv");

  constructor(private tokenIds: string[]) {
    this.ensureDirs();
    this.resetTokenStates(tokenIds);
    this.initCsv();
  }

  setTokens(tokenIds: string[], slug?: string) {
    this.tokenIds = tokenIds;
    this.startedAt = Date.now();
    this.snapshots = 0;
    this.fills = 0;
    this.makerFills = 0;
    this.takerCross = 0;
    this.skipsByReason = {};
    this.resetTokenStates(tokenIds);

    if (slug) log.info(`ROUND slug=${slug} tokens=${tokenIds.map(shortId).join(",")}`);
  }

  private ensureDirs() {
    if (!fs.existsSync(this.logDir)) fs.mkdirSync(this.logDir, { recursive: true });
  }

  private resetTokenStates(tokenIds: string[]) {
    // repartimos el cash inicial a partes iguales por token
    const per = CONFIG.PAPER_START_CASH / Math.max(1, tokenIds.length);
    this.perToken = Object.fromEntries(
      tokenIds.map((t) => [
        t,
        {
          quotes: 0,
          skips: 0,
          lastBook: "--/--",
          lastQuote: "(no quote yet)",
          lastMid: 0,
          inv: 0,
          cash: per,
        } as TokenState,
      ])
    );
  }

  private initCsv() {
    if (!fs.existsSync(this.tradesCsvPath)) {
      fs.writeFileSync(
        this.tradesCsvPath,
        "ts,token,side,price,size,fee,rebate,cashAfter,invAfter,mid,m2m\n",
        "utf8"
      );
    }
    if (!fs.existsSync(this.hbCsvPath)) {
      fs.writeFileSync(this.hbCsvPath, "ts,elapsed_s,snapshots,fills,cash,inv,m2m,skips_json\n", "utf8");
    }
  }

  onSnapshot() {
    this.snapshots += 1;
  }

  onQuote(q: QuoteEvt) {
    const st = this.perToken[q.tokenId];
    if (!st) return; // por seguridad

    st.lastBook = `${q.bid.toFixed(2)}/${q.ask.toFixed(2)}`;
    st.lastMid = q.mid;

    if (q.skipped) {
      st.skips += 1;
      this.skipsByReason[q.skipped] = (this.skipsByReason[q.skipped] ?? 0) + 1;
      st.lastQuote = `(skipped ${q.skipped})`;
      return;
    }

    st.quotes += 1;
    st.lastQuote = `${q.qBid.toFixed(2)}/${q.qAsk.toFixed(2)}`;

    // paper sim fills
    if (CONFIG.MODE === "paper") {
      this.simulatePaperFills(q);
    }
  }

  private feeAndRebate(notional: number) {
    const fee = (notional * CONFIG.MAKER_FEE_BPS) / 10_000;
    const rebate = (notional * CONFIG.MAKER_REBATE_BPS) / 10_000;
    return { fee, rebate };
  }

  private simulatePaperFills(q: QuoteEvt) {
    const st = this.perToken[q.tokenId];
    if (!st) return;

    // si por algún bug cruzamos el book, lo contamos
    if (q.qBid >= q.ask || q.qAsk <= q.bid) {
      this.takerCross += 1;
    }

    // prob dinámica: más prob si somos best (mejorando) y spread pequeño
    const spread = q.ask - q.bid;
    const isBestBid = q.qBid > q.bid + 1e-9;
    const isBestAsk = q.qAsk < q.ask - 1e-9;

    const spreadBoost = Math.max(0.5, Math.min(1.5, 0.02 / Math.max(0.005, spread))); // spread pequeño => más fills
    const base = CONFIG.PAPER_FILL_PROB;

    const pBid = Math.min(0.85, base * spreadBoost * (isBestBid ? 1.4 : 0.7));
    const pAsk = Math.min(0.85, base * spreadBoost * (isBestAsk ? 1.4 : 0.7));

    // BUY fill?
    if (Math.random() < pBid) {
      this.applyFill(q.tokenId, "BUY", q.qBid, q.size, q.mid);
    }

    // SELL fill? (solo si tienes inventory)
    if (st.inv >= q.size && Math.random() < pAsk) {
      this.applyFill(q.tokenId, "SELL", q.qAsk, q.size, q.mid);
    }
  }

  private applyFill(tokenId: string, side: "BUY" | "SELL", price: number, size: number, mid: number) {
    const st = this.perToken[tokenId];
    if (!st) return;

    // inventory cap para buys
    if (side === "BUY" && st.inv + size > CONFIG.MAX_INVENTORY_SHARES) return;

    const notional = price * size;
    const { fee, rebate } = this.feeAndRebate(notional);

    if (side === "BUY") {
      const cost = notional + fee - rebate;
      if (st.cash < cost) return; // sin cash no compra
      st.cash -= cost;
      st.inv += size;
    } else {
      const proceeds = notional - fee + rebate;
      st.cash += proceeds;
      st.inv -= size;
    }

    this.fills += 1;
    this.makerFills += 1;

    const m2m = this.totalM2M(mid);

    const row: FillRow = {
      t: Date.now(),
      token: shortId(tokenId),
      side,
      price,
      size,
      fee,
      rebate,
      cashAfter: st.cash,
      invAfter: st.inv,
      mid,
      m2m,
    };

    fs.appendFileSync(
      this.tradesCsvPath,
      `${row.t},${row.token},${row.side},${row.price.toFixed(4)},${row.size},${row.fee.toFixed(6)},${row.rebate.toFixed(
        6
      )},${row.cashAfter.toFixed(6)},${row.invAfter.toFixed(4)},${row.mid.toFixed(6)},${row.m2m.toFixed(6)}\n`,
      "utf8"
    );

    log.info(
      `FILL ${row.side} token=${row.token} px=${row.price.toFixed(3)} sz=${row.size} fee=${row.fee.toFixed(
        6
      )} reb=${row.rebate.toFixed(6)} cash=${row.cashAfter.toFixed(3)} inv=${row.invAfter.toFixed(2)} m2m=${row.m2m.toFixed(
        3
      )}`
    );
  }

  private totalCash() {
    return Object.values(this.perToken).reduce((a, s) => a + s.cash, 0);
  }

  private totalInv() {
    return Object.values(this.perToken).reduce((a, s) => a + s.inv, 0);
  }

  private totalM2M(midFallback?: number) {
    // m2m por token usando su lastMid si existe, si no fallback
    let m2m = 0;
    for (const s of Object.values(this.perToken)) {
      const mid = s.lastMid || midFallback || 0;
      m2m += s.cash + s.inv * mid;
    }
    return m2m;
  }

  heartbeat() {
    const elapsed_s = Math.floor((Date.now() - this.startedAt) / 1000);
    const cash = this.totalCash();
    const inv = this.totalInv();
    const m2m = this.totalM2M();

    log.info(
      `HB mode=${CONFIG.MODE} dry=${CONFIG.DRY_RUN ? 1 : 0} t=${elapsed_s}s snap=${this.snapshots} fills=${this.fills} cash=${cash.toFixed(
        4
      )} inv=${inv.toFixed(4)} m2m=${m2m.toFixed(4)} skips=${JSON.stringify(this.skipsByReason)}`
    );

    // CSV heartbeat
    fs.appendFileSync(
      this.hbCsvPath,
      `${Date.now()},${elapsed_s},${this.snapshots},${this.fills},${cash.toFixed(6)},${inv.toFixed(6)},${m2m.toFixed(
        6
      )},"${JSON.stringify(this.skipsByReason).replace(/"/g, '""')}"\n`,
      "utf8"
    );

    // imprime estado por token limpio
    for (const t of this.tokenIds) {
      const s = this.perToken[t];
      if (!s) continue;
      log.info(
        `TK token=${shortId(t)} book=${s.lastBook} quote=${s.lastQuote} mid=${(s.lastMid || 0).toFixed(3)} inv=${s.inv.toFixed(
          2
        )} cash=${s.cash.toFixed(4)} q=${s.quotes} sk=${s.skips}`
      );
    }
  }

  summary() {
    const elapsed_s = Math.floor((Date.now() - this.startedAt) / 1000);
    const cash = this.totalCash();
    const inv = this.totalInv();
    const m2m = this.totalM2M();

    log.info(
      `SUMMARY t=${elapsed_s}s snap=${this.snapshots} makerFills=${this.makerFills} takerCross=${this.takerCross} cash=${cash.toFixed(
        4
      )} inv=${inv.toFixed(4)} m2m=${m2m.toFixed(4)} skips=${JSON.stringify(this.skipsByReason)}`
    );
  }

  finalReport() {
    log.info("========== FINAL REPORT ==========");
    this.summary();
    log.info(`CSV trades: ${this.tradesCsvPath}`);
    log.info(`CSV heartbeat: ${this.hbCsvPath}`);
    log.info("==================================");
  }
}
