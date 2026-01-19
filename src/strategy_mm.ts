import { ClobClient, Side } from "@polymarket/clob-client";
import { CONFIG, isLiveTrading } from "./config";
import { BookPool } from "./bookPool";
import { log } from "./logger";

export type QuoteEvt = {
  tokenId: string;
  bid: number;
  ask: number;
  mid: number;
  spread: number;
  qBid: number;
  qAsk: number;
  size: number;
  skipped?: string;
};

function shortId(s: string) {
  return s.slice(0, 6) + ".." + s.slice(-4);
}

function normalizeOrder(o: any) {
  return {
    orderId: o?.orderID ?? o?.orderId ?? o?.order_id ?? o?.id,
    tokenId: o?.tokenID ?? o?.tokenId ?? o?.token_id ?? o?.asset_id ?? o?.assetId ?? o?.market_token_id,
    side: (o?.side ?? o?.order_side ?? o?.orderSide ?? "").toString().toUpperCase(),
    price: Number(o?.price ?? o?.limit_price ?? o?.limitPrice ?? o?.maker_price ?? 0),
    size: Number(o?.size ?? o?.original_size ?? o?.originalSize ?? o?.amount ?? 0),
  };
}

export class MMStrategy {
  private lastDesired: Record<string, { bid: number; ask: number; ts: number }> = {};
  private lastEmitted: Record<string, QuoteEvt> = {};

  constructor(
    private client: ClobClient | null,
    private books: BookPool,
    private tokenIds: string[],
    private onQuote?: (q: QuoteEvt) => void
  ) {}

  setTokens(tokenIds: string[]) {
    this.tokenIds = tokenIds;
    this.lastDesired = {};
    this.lastEmitted = {};
  }

  getLastQuote(tokenId: string) {
    return this.lastEmitted[tokenId];
  }

  private clampPrice(p: number): number {
    return Math.max(0.001, Math.min(0.999, Number(p.toFixed(3))));
  }

  private almostEq(a: number, b: number, eps = 0.0005) {
    return Math.abs(a - b) <= eps;
  }

  private async cancelMyOrdersForToken(tokenId: string) {
    if (!this.client) return;

    const open = await (this.client as any).getOpenOrders?.();
    const mine = (open ?? [])
      .map(normalizeOrder)
      .filter((o: any) => String(o.tokenId) === String(tokenId) && o.orderId);

    for (const o of mine) {
      try {
        await (this.client as any).cancelOrder({ orderID: o.orderId });
      } catch (e) {
        log.warn(`LIVE cancel failed token=${shortId(tokenId)} order=${o.orderId} err=${String(e)}`);
      }
    }
  }

  private async replaceIfNeeded(tokenId: string, qBid: number, qAsk: number) {
    if (!this.client) return;

    const prev = this.lastDesired[tokenId];
    if (prev && this.almostEq(prev.bid, qBid) && this.almostEq(prev.ask, qAsk)) return;
    if (prev && Date.now() - prev.ts < CONFIG.REQUOTE_MIN_MS) return;

    await this.cancelMyOrdersForToken(tokenId);

    const common: any = {
      tokenID: tokenId,
      size: CONFIG.QUOTE_SIZE,
      timeInForce: "GTC",
      postOnly: true,
    };

    try {
      await (this.client as any).createAndPostOrder({ ...common, price: qBid, side: Side.BUY });
    } catch (e) {
      log.warn(`LIVE bid post failed token=${shortId(tokenId)} price=${qBid} err=${String(e)}`);
    }

    try {
      await (this.client as any).createAndPostOrder({ ...common, price: qAsk, side: Side.SELL });
    } catch (e) {
      // muy común si no tienes inventory (está bien)
      log.info(`LIVE ask post failed token=${shortId(tokenId)} price=${qAsk} err=${String(e)}`);
    }

    this.lastDesired[tokenId] = { bid: qBid, ask: qAsk, ts: Date.now() };
  }

  async tick(): Promise<void> {
    for (const tokenId of this.tokenIds) {
      const best = this.books.getBest(tokenId);
      if (!best) continue;

      const bid = best.bid;
      const ask = best.ask;
      if (!(bid >= 0 && ask > 0 && ask <= 1)) continue;
      if (ask <= bid) continue;

      const spread = ask - bid;
      const mid = (bid + ask) / 2;

      // filtros
      if (mid < CONFIG.MIN_MID || mid > CONFIG.MAX_MID) {
        const evt: QuoteEvt = { tokenId, bid, ask, mid, spread, qBid: 0, qAsk: 0, size: 0, skipped: "mid_out" };
        this.lastEmitted[tokenId] = evt;
        this.onQuote?.(evt);

        // ✅ LIVE: si nos salimos de rango, cancelamos órdenes existentes (para no quedarnos pillados)
        if (isLiveTrading() && this.client && !CONFIG.DRY_RUN) {
          await this.cancelMyOrdersForToken(tokenId);
        }
        continue;
      }

      if (spread < CONFIG.MIN_SPREAD || spread > CONFIG.MAX_SPREAD) {
        const evt: QuoteEvt = { tokenId, bid, ask, mid, spread, qBid: 0, qAsk: 0, size: 0, skipped: "spread_bad" };
        this.lastEmitted[tokenId] = evt;
        this.onQuote?.(evt);
        if (isLiveTrading() && this.client && !CONFIG.DRY_RUN) {
          await this.cancelMyOrdersForToken(tokenId);
        }
        continue;
      }

      // quote alrededor de mid
      let qBid = mid - CONFIG.BASE_SPREAD / 2;
      let qAsk = mid + CONFIG.BASE_SPREAD / 2;

      // mejora sin cruzar
      qBid = Math.min(qBid, bid + CONFIG.PRICE_IMPROVEMENT);
      qAsk = Math.max(qAsk, ask - CONFIG.PRICE_IMPROVEMENT);

      // post-only safe (no cruzar)
      qBid = Math.min(qBid, ask - 0.001);
      qAsk = Math.max(qAsk, bid + 0.001);

      qBid = this.clampPrice(qBid);
      qAsk = this.clampPrice(qAsk);

      const evt: QuoteEvt = { tokenId, bid, ask, mid, spread, qBid, qAsk, size: CONFIG.QUOTE_SIZE };
      this.lastEmitted[tokenId] = evt;

      // log humano
      log.info(
        `MM ${CONFIG.MODE} ${CONFIG.DRY_RUN ? "dry" : "real"} token=${shortId(tokenId)} book=${bid.toFixed(2)}/${ask.toFixed(
          2
        )} mid=${mid.toFixed(3)} spr=${spread.toFixed(3)} quote=${qBid.toFixed(2)}/${qAsk.toFixed(2)} sz=${CONFIG.QUOTE_SIZE}`
      );

      this.onQuote?.(evt);

      // PAPER o DRY_RUN => no órdenes
      if (!isLiveTrading() || !this.client || CONFIG.DRY_RUN) continue;

      try {
        await this.replaceIfNeeded(tokenId, qBid, qAsk);
      } catch (e) {
        log.error(`LIVE replace failed token=${shortId(tokenId)} err=${String(e)}`);
      }
    }
  }
}
