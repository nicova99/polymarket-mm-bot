import axios from "axios";

const GAMMA = "https://gamma-api.polymarket.com";

type GammaEvent = {
  slug: string;
  markets?: Array<{
    clobTokenIds?: string[] | string; // a veces viene stringificado
  }>;
};

export type ActiveMarket = {
  slug: string;
  tokenIds: [string, string];
  bucket: number;
};

function bucket15m(nowSec: number): number {
  return Math.floor(nowSec / 900) * 900; // 15m
}

function normalizeTokenIds(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map(String);
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map(String);
    } catch {}
  }
  return [];
}

async function fetchEventBySlug(slug: string): Promise<GammaEvent | null> {
  // Endpoint oficial: GET /events/slug/{slug} :contentReference[oaicite:2]{index=2}
  const url = `${GAMMA}/events/slug/${encodeURIComponent(slug)}`;
  try {
    const { data } = await axios.get(url);
    return data as GammaEvent;
  } catch {
    return null;
  }
}

export async function findActiveBtc15mEvent(): Promise<ActiveMarket> {
  const now = Math.floor(Date.now() / 1000);
  const base = bucket15m(now);

  // probamos alrededor por si el evento aparece con unos segundos/minutos de desfase
  const candidates = [base, base - 900, base + 900, base - 1800, base + 1800];

  for (const b of candidates) {
    const slug = `btc-updown-15m-${b}`;
    const ev = await fetchEventBySlug(slug);
    const market0 = ev?.markets?.[0];
    const ids = normalizeTokenIds(market0?.clobTokenIds);

    if (ids.length >= 2) {
      return { slug, tokenIds: [ids[0], ids[1]], bucket: b };
    }
  }

  throw new Error("BTC 15m event not found for current/nearby buckets.");
}
