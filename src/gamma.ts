import axios from "axios";
import { CONFIG } from "./config";

export type GammaMarket = {
  id: string;
  slug: string;
  question?: string;
  clobTokenIds?: any; // puede ser string JSON o array
  active?: boolean;
  closed?: boolean;
};

const BTC15_PREFIX = "btc-updown-15m-";

function bucket15mUnix(nowSec = Math.floor(Date.now() / 1000)): number {
  return Math.floor(nowSec / 900) * 900; // 900s = 15m
}

async function getMarketsBySlug(slug: string): Promise<GammaMarket[]> {
  const url = `${CONFIG.GAMMA_HOST}/markets`;
  const { data } = await axios.get(url, {
    params: {
      slug: [slug],          // Gamma acepta array de slugs :contentReference[oaicite:1]{index=1}
      closed: false,
      limit: 10,
      offset: 0,
    },
  });
  return Array.isArray(data) ? data : (data?.markets ?? []);
}

export function normalizeClobTokenIds(raw: any): string[] {
  if (Array.isArray(raw)) return raw.map(String);
  if (typeof raw === "string") {
    // a veces viene como '["id1","id2"]'
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.map(String);
  }
  throw new Error(`Invalid clobTokenIds shape: ${typeof raw}`);
}

export async function fetchCurrentBtc15mMarket(lookbackBuckets = 6): Promise<GammaMarket> {
  const base = bucket15mUnix();

  // prueba bucket actual y anteriores (hasta 90 min si lookbackBuckets=6)
  for (let i = 0; i <= lookbackBuckets; i++) {
    const ts = base - i * 900;
    const slug = `${BTC15_PREFIX}${ts}`;
    const ms = await getMarketsBySlug(slug);
    const m = ms?.[0];
    if (m?.slug && m.slug.startsWith(BTC15_PREFIX) && m.clobTokenIds) {
      return m;
    }
  }

  throw new Error(`BTC 15m market not found for current/previous buckets (prefix=${BTC15_PREFIX}).`);
}
