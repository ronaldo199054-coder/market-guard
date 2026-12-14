/**
 * Venue adapter: Jupiter Prediction Market API (keyless public read endpoint).
 * Docs: https://developers.jup.ag/docs/prediction
 * Covers Solana-native "Jupiter Forecast" markets (provider=bisonfi, every outcome is an
 * SPL Token-2022 mint with an on-chain market PDA) and Polymarket markets routed via Jupiter.
 */
import { getJson } from "./http.js";
import type { MarketSnapshot } from "../types.js";

export const JUP_BASE = process.env.JUP_PREDICTION_BASE || "https://lite-api.jup.ag/prediction/v1";
const MICRO = 1_000_000;

const num = (v: unknown): number | undefined => {
  if (v === null || v === undefined || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

/** Accepts a market id, an event id, or a URL containing one (jup.ag links, polymarket ids…). */
export function parseMarketInput(input: string): { kind: "market" | "event"; id: string } {
  const s = decodeURIComponent(input.trim());
  const m = s.match(/((?:POLY|BISON|KALSHI)-[A-Za-z0-9_.-]+)/i);
  const id = m ? m[1] : s.split(/[/?#]/).filter(Boolean).pop() || s;
  // Markets: POLY-<digits> with an optional -<n> suffix; BISON-<pda>-UP/DOWN. Events: POLY-<digits> inside /event/ URLs or BISON-<pda>.
  if (/\/event(s)?\//i.test(s)) return { kind: "event", id };
  if (/^BISON-[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(id)) return { kind: "event", id };
  return { kind: "market", id };
}

async function fetchMarketRaw(id: string) {
  return getJson<any>(`${JUP_BASE}/markets/${encodeURIComponent(id)}`);
}
async function fetchEventRaw(id: string) {
  return getJson<any>(`${JUP_BASE}/events/${encodeURIComponent(id)}`);
}
async function fetchOrderbook(id: string) {
  try {
    return await getJson<any>(`${JUP_BASE}/orderbook/${encodeURIComponent(id)}`);
  } catch {
    return undefined; // many markets (e.g. Forecast AMM rounds) have no CLOB book
  }
}

/** List a few live events, used by `--list` and the web page's examples. */
export async function listEvents(provider?: string, limit = 10, category?: string) {
  const q = new URLSearchParams();
  if (provider) q.set("provider", provider);
  if (category) { q.set("category", category); q.set("end", String(Math.max(limit, 10))); }
  const d = await getJson<any>(`${JUP_BASE}/events?${q}`);
  return (d.data || []).slice(0, limit).map((e: any) => ({
    eventId: e.eventId,
    title: e.metadata?.title,
    provider: e.markets?.[0]?.provider,
    category: e.category,
    markets: (e.markets || []).map((m: any) => ({ marketId: m.marketId, title: m.title, status: m.status, closeTime: num(m.closeTime) })),
  }));
}

export async function fetchMarket(input: string): Promise<MarketSnapshot> {
  const parsed = parseMarketInput(input);
  let market: any;
  let event: any;
  if (parsed.kind === "event") {
    event = await fetchEventRaw(parsed.id);
    const ms: any[] = event.markets || [];
    if (!ms.length) throw new Error(`Event ${parsed.id} has no markets`);
    // pick the most-traded market of the event
    market = ms.slice().sort((a, b) => (num(b.pricing?.volume) || 0) - (num(a.pricing?.volume) || 0))[0];
  } else {
    market = await fetchMarketRaw(parsed.id);
    const bisonEvent = market.marketId?.match(/^(BISON-[^-]+)-(UP|DOWN)$/i)?.[1];
    const evId = bisonEvent || market.eventId;
    if (evId) event = await fetchEventRaw(evId).catch(() => undefined);
  }

  const ob = await fetchOrderbook(market.marketId);
  const toBook = (rows?: [string, number][]) =>
    (rows || []).map(([p, q]) => [Number(p), Number(q)] as [number, number]).filter(([p, q]) => p > 0 && q > 0);
  const yesBids = toBook(ob?.yes_dollars);
  const noBids = toBook(ob?.no_dollars);

  const pr = market.pricing || {};
  let yesBid = num(pr.sellYesPriceUsd) !== undefined ? num(pr.sellYesPriceUsd)! / MICRO : undefined;
  let yesAsk = num(pr.buyYesPriceUsd) !== undefined ? num(pr.buyYesPriceUsd)! / MICRO : undefined;
  if (yesBids.length && yesBid === undefined) yesBid = Math.max(...yesBids.map((r) => r[0]));
  if (noBids.length && yesAsk === undefined) yesAsk = 1 - Math.max(...noBids.map((r) => r[0]));
  const yesPrice = yesBid !== undefined && yesAsk !== undefined ? (yesBid + yesAsk) / 2 : yesBid ?? yesAsk;

  return {
    venue: "jupiter-prediction",
    provider: market.provider,
    marketId: market.marketId,
    eventId: event?.eventId,
    eventTitle: event?.metadata?.title,
    marketTitle: market.title,
    category: event?.category,
    subcategory: event?.subcategory || undefined,
    status: market.status,
    openTime: num(market.openTime),
    closeTime: num(market.closeTime),
    rules: market.rulesPrimary || "",
    rulesSecondary: market.rulesSecondary || "",
    yesPrice,
    yesBid,
    yesAsk,
    volumeUsd: num(pr.volume),
    eventVolumeUsd: num(event?.volumeUsd) !== undefined ? num(event.volumeUsd)! / MICRO : undefined,
    eventVolume24hUsd: num(event?.volume24hr) !== undefined ? num(event.volume24hr)! / MICRO : undefined,
    orderbook: ob ? { yesBids, noBids } : undefined,
    onchain: market.marketPda || market.outcomeMint
      ? { marketPda: market.marketPda, outcomeMint: market.outcomeMint, tokenProgram: market.outcomeTokenProgram }
      : undefined,
    url: event?.metadata?.slug && market.provider === "polymarket" ? `https://polymarket.com/event/${event.metadata.slug}` : undefined,
    fetchedAt: new Date().toISOString(),
  };
}

/**
 * Crypto price markets for the CoinGecko view: scans several pages of the crypto category, keeps
 * price questions ("What price will X hit", "X above ___ on", "X price on", "When will X hit"),
 * one event per asset, long-tail assets first.
 */
export async function listCryptoPriceEvents(limit = 16, majors: Set<string> = new Set()) {
  const pages = await Promise.all([0, 50, 100, 150, 200, 250].map((s) =>
    getJson<any>(`${JUP_BASE}/events?category=crypto&start=${s}&end=${s + 50}`).catch(() => ({ data: [] }))));
  const seen = new Set<string>();
  const out: any[] = [];
  for (const e of pages.flatMap((p) => p.data || [])) {
    const t: string = e.metadata?.title || "";
    const a = t.match(/^What price will (.+?) hit\b/i)?.[1] || t.match(/^(.+?) above _+ on /i)?.[1] || t.match(/^(.+?) price on /i)?.[1] || t.match(/^When will (.+?) hit\b/i)?.[1];
    if (!a || seen.has(a.toLowerCase())) continue;
    const open = (e.markets || []).filter((m: any) => m.status === "open");
    if (!open.length) continue;
    seen.add(a.toLowerCase());
    out.push({ eventId: e.eventId, title: t, asset: a, provider: e.markets?.[0]?.provider, category: e.category,
      longTail: !majors.has(a.toLowerCase().replace(/^\$/, "")),
      markets: open.map((m: any) => ({ marketId: m.marketId, title: m.title, status: m.status, closeTime: num(m.closeTime) })) });
  }
  return out.sort((x, y) => Number(y.longTail) - Number(x.longTail)).slice(0, limit);
}
