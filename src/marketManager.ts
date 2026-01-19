import pino from "pino";
import { findActiveBtc15mEvent, ActiveMarket } from "./market_discovery";

const log = pino({ level: "info" });

export class MarketManager {
  private active?: ActiveMarket;

  getActive(): ActiveMarket | undefined {
    return this.active;
  }

  async refresh(): Promise<ActiveMarket> {
    const next = await findActiveBtc15mEvent();
    if (!this.active || this.active.slug !== next.slug) {
      this.active = next;
      log.info({ slug: next.slug, tokenIds: next.tokenIds }, "Switched BTC 15m event");
    }
    return this.active;
  }
}
