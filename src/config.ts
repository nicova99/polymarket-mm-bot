import "dotenv/config";

function num(name: string, def: number) {
  const raw = process.env[name];
  if (raw == null || raw.trim() === "") return def;
  const v = Number(raw);
  if (!Number.isFinite(v)) throw new Error(`Invalid number env ${name}=${raw}`);
  return v;
}

function str(name: string, def: string) {
  const raw = process.env[name];
  if (raw == null || raw.trim() === "") return def;
  return raw;
}

function bool(name: string, def: boolean) {
  const raw = (process.env[name] ?? "").toLowerCase().trim();
  if (!raw) return def;
  return ["1", "true", "yes", "y", "on"].includes(raw);
}

export type Mode = "paper" | "live";

export const CONFIG = {
  MODE: (str("MODE", "paper") as Mode),
  DRY_RUN: bool("DRY_RUN", true),

  GAMMA_HOST: str("GAMMA_HOST", "https://gamma-api.polymarket.com"),
  CLOB_HOST: str("CLOB_HOST", "https://clob.polymarket.com"),
  CHAIN_ID: num("CHAIN_ID", 137),

  PRIVATE_KEY: str("PRIVATE_KEY", ""),
  FUNDER_ADDRESS: str("FUNDER_ADDRESS", ""),
  SIGNATURE_TYPE: num("SIGNATURE_TYPE", 0),

  BTC_15M_SLUG_PREFIX: str("BTC_15M_SLUG_PREFIX", "btc-updown-15m-"),

  REFRESH_MS: num("REFRESH_MS", 4000),
  REQUOTE_MIN_MS: num("REQUOTE_MIN_MS", 1500),

  QUOTE_SIZE: num("QUOTE_SIZE", 1),
  MAX_INVENTORY_SHARES: num("MAX_INVENTORY_SHARES", 10),

  BASE_SPREAD: num("BASE_SPREAD", 0.03),
  PRICE_IMPROVEMENT: num("PRICE_IMPROVEMENT", 0.001),

  MIN_MID: num("MIN_MID", 0.15),
  MAX_MID: num("MAX_MID", 0.85),
  MIN_SPREAD: num("MIN_SPREAD", 0.005),
  MAX_SPREAD: num("MAX_SPREAD", 0.08),

  // --- PAPER SIM ---
  PAPER_START_CASH: num("PAPER_START_CASH", 2000),
  PAPER_FILL_PROB: num("PAPER_FILL_PROB", 0.18), // 0..1
  MAKER_FEE_BPS: num("MAKER_FEE_BPS", 0),
  MAKER_REBATE_BPS: num("MAKER_REBATE_BPS", 2),
  LOG_DIR: str("LOG_DIR", "logs"),
};

export function isLiveTrading() {
  return CONFIG.MODE === "live";
}

(() => {
  if (CONFIG.PAPER_FILL_PROB < 0 || CONFIG.PAPER_FILL_PROB > 1) {
    throw new Error(`PAPER_FILL_PROB must be in [0,1], got ${CONFIG.PAPER_FILL_PROB}`);
  }
  if (CONFIG.MODE !== "paper" && CONFIG.MODE !== "live") {
    throw new Error(`MODE must be paper|live, got ${CONFIG.MODE}`);
  }
})();
