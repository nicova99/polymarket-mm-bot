import axios from "axios";
import { CONFIG } from "./config";

type Best = { bid: number; ask: number; ts: number };

export class BookPool {
  private bestByToken: Record<string, Best> = {};

  constructor(private tokenIds: string[]) {}

  setTokens(tokenIds: string[]) {
    this.tokenIds = tokenIds;
    this.bestByToken = {};
  }

  getBest(tokenId: string): { bid: number; ask: number } | null {
    const b = this.bestByToken[tokenId];
    if (!b) return null;
    return { bid: b.bid, ask: b.ask };
  }

  private toNum(x: any): number {
    if (typeof x === "number") return x;
    if (typeof x === "string") return Number(x);
    if (x && typeof x === "object" && x.price != null) return Number(x.price);
    return NaN;
  }

  private computeBest(book: any): { bid: number; ask: number } | null {
    const bids = Array.isArray(book?.bids) ? book.bids : [];
    const asks = Array.isArray(book?.asks) ? book.asks : [];
    if (bids.length === 0 || asks.length === 0) return null;

    let bestBid = -Infinity;
    for (const b of bids) {
      const p = this.toNum(b?.price ?? b);
      if (Number.isFinite(p) && p > bestBid) bestBid = p;
    }

    let bestAsk = Infinity;
    for (const a of asks) {
      const p = this.toNum(a?.price ?? a);
      if (Number.isFinite(p) && p < bestAsk) bestAsk = p;
    }

    if (!Number.isFinite(bestBid) || !Number.isFinite(bestAsk)) return null;
    if (!(bestBid >= 0 && bestBid < 1)) return null;
    if (!(bestAsk > 0 && bestAsk <= 1)) return null;
    if (bestAsk <= bestBid) return null;

    return { bid: bestBid, ask: bestAsk };
  }

  async pollOnce(): Promise<void> {
    for (const tokenId of this.tokenIds) {
      const res = await axios.get(`${CONFIG.CLOB_HOST}/book`, {
        params: { token_id: tokenId },
        headers: { Accept: "application/json" },
        timeout: 10_000,
      });

      const best = this.computeBest(res.data);
      if (!best) continue;
      this.bestByToken[tokenId] = { ...best, ts: Date.now() };
    }
  }
}
