/**
 * CoinGecko API client (aggregated prices + on-chain DEX data).
 *
 * Key handling (never commit keys; read from env only):
 *   COINGECKO_PRO_API_KEY  -> https://pro-api.coingecko.com/api/v3, header x-cg-pro-api-key
 *   COINGECKO_API_KEY      -> https://api.coingecko.com/api/v3,     header x-cg-demo-api-key (Demo plan)
 *   neither                -> https://api.coingecko.com/api/v3 keyless (public, heavily rate-limited)
 *
 * On-chain DEX data (pools, liquidity, FDV, token age, OHLCV) uses CoinGecko's `/onchain/...` endpoints
 * when a key is set. Keyless, it uses GeckoTerminal's public API (https://api.geckoterminal.com/api/v2),
 * CoinGecko's own on-chain product, which serves the same JSON:API payloads.
 *
 * Rate limits: every response is cached in memory and on disk (.cache/coingecko, git-ignored) with a TTL;
 * requests to one host are spaced out; HTTP 429 is retried with exponential backoff (honouring
 * Retry-After); if the API still refuses, a stale cached copy is served and marked as stale.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type CgPlan = "pro" | "demo" | "public";

export interface CgConfig {
  plan: CgPlan;
  base: string;
  onchainBase: string;
  headers: Record<string, string>;
  minIntervalMs: number;
}

export function cgConfig(env: Record<string, string | undefined> = process.env): CgConfig {
  if (env.COINGECKO_PRO_API_KEY)
    return { plan: "pro", base: "https://pro-api.coingecko.com/api/v3", onchainBase: "https://pro-api.coingecko.com/api/v3/onchain",
      headers: { "x-cg-pro-api-key": env.COINGECKO_PRO_API_KEY }, minIntervalMs: 150 };
  if (env.COINGECKO_API_KEY)
    return { plan: "demo", base: "https://api.coingecko.com/api/v3", onchainBase: "https://api.coingecko.com/api/v3/onchain",
      headers: { "x-cg-demo-api-key": env.COINGECKO_API_KEY }, minIntervalMs: 2100 };
  return { plan: "public", base: env.COINGECKO_BASE || "https://api.coingecko.com/api/v3", onchainBase: env.GECKOTERMINAL_BASE || "https://api.geckoterminal.com/api/v2",
    headers: {}, minIntervalMs: 2500 };
}

export interface Fetched<T> { data: T; cachedAt: number; stale: boolean; source: string }

const CACHE_DIR = process.env.MG_CACHE_DIR || join(process.cwd(), ".cache", "coingecko");
const mem = new Map<string, { at: number; data: unknown }>();
const lastHit = new Map<string, number>();
const inflight = new Map<string, Promise<Fetched<any>>>();
let diskCache = process.env.MG_NO_DISK_CACHE ? false : true;

export const _test = {
  reset() { mem.clear(); lastHit.clear(); inflight.clear(); },
  disableDisk() { diskCache = false; },
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const keyOf = (url: string) => createHash("sha1").update(url).digest("hex");

function readDisk(k: string): { at: number; data: unknown } | undefined {
  if (!diskCache) return undefined;
  try { return JSON.parse(readFileSync(join(CACHE_DIR, k + ".json"), "utf8")); } catch { return undefined; }
}
function writeDisk(k: string, v: { at: number; data: unknown; url: string }) {
  if (!diskCache) return;
  try { mkdirSync(CACHE_DIR, { recursive: true }); writeFileSync(join(CACHE_DIR, k + ".json"), JSON.stringify(v)); } catch { /* cache is best effort */ }
}

/** Serialise requests per host so we stay under the plan's rate limit. */
const queues = new Map<string, Promise<void>>();
async function throttle(host: string, minIntervalMs: number) {
  const prev = queues.get(host) || Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((r) => (release = r));
  queues.set(host, prev.then(() => mine));
  await prev;
  const wait = (lastHit.get(host) || 0) + minIntervalMs - Date.now();
  if (wait > 0) await sleep(wait);
  lastHit.set(host, Date.now());
  setTimeout(release, 0);
}

export interface CgGetOptions { ttlMs: number; retries?: number; fetchImpl?: typeof fetch; config?: CgConfig; maxBackoffMs?: number }

/** GET a CoinGecko / GeckoTerminal URL with caching, throttling and 429 backoff. */
export async function cgGet<T = any>(url: string, opts: CgGetOptions): Promise<Fetched<T>> {
  const cfg = opts.config || cgConfig();
  const k = keyOf(url);
  const now = Date.now();
  const hit = mem.get(k) || readDisk(k);
  // COINGECKO_CACHE_TTL_SCALE stretches every TTL (e.g. 10 for demos or very tight keyless limits).
  const ttl = opts.ttlMs * (Number(process.env.COINGECKO_CACHE_TTL_SCALE) || 1);
  if (hit && now - hit.at < ttl) { mem.set(k, hit); return { data: hit.data as T, cachedAt: hit.at, stale: false, source: url }; }
  if (inflight.has(k)) return inflight.get(k)!;

  const p = (async () => {
    const host = new URL(url).host;
    const f = opts.fetchImpl || fetch;
    const retries = opts.retries ?? 3;
    let lastErr = "";
    for (let attempt = 0; attempt <= retries; attempt++) {
      await throttle(host, cfg.minIntervalMs);
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 15000);
        const res = await f(url, { headers: { accept: "application/json", ...cfg.headers }, signal: ctrl.signal }).finally(() => clearTimeout(t));
        if (res.status === 429 || res.status >= 500) {
          lastErr = `HTTP ${res.status}`;
          const ra = Number(res.headers.get("retry-after"));
          const backoff = Math.min(opts.maxBackoffMs ?? 20000, Number.isFinite(ra) && ra > 0 ? ra * 1000 : 2500 * 2 ** attempt);
          if (attempt < retries) await sleep(backoff + Math.random() * 400);
          continue;
        }
        const body = await res.text();
        if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}: ${body.slice(0, 160)}`);
        const data = JSON.parse(body) as T;
        const entry = { at: Date.now(), data };
        mem.set(k, entry);
        writeDisk(k, { ...entry, url: url.replace(/(api_key|key)=[^&]+/gi, "$1=***") });
        return { data, cachedAt: entry.at, stale: false, source: url };
      } catch (e: any) {
        lastErr = e?.name === "AbortError" ? "timeout" : String(e?.message || e);
        if (/^HTTP 4\d\d/.test(lastErr)) break; // 404 etc: do not retry
      }
    }
    if (hit) return { data: hit.data as T, cachedAt: hit.at, stale: true, source: url };
    throw new Error(`CoinGecko request failed (${lastErr}): ${url.replace(/^https?:\/\//, "").slice(0, 120)}`);
  })();
  inflight.set(k, p);
  try { return await p; } finally { inflight.delete(k); }
}

const MIN = 60_000, HOUR = 60 * MIN;

/* ---------------- Aggregated market data (CoinGecko core API) ---------------- */

export interface SpotQuote { id: string; usd: number; change24h?: number; marketCap?: number; volume24h?: number; asOf: number; stale: boolean }

export async function simplePrice(ids: string[], opts: Partial<CgGetOptions> = {}): Promise<Record<string, SpotQuote>> {
  const cfg = opts.config || cgConfig();
  const uniq = [...new Set(ids)].sort();
  if (!uniq.length) return {};
  const url = `${cfg.base}/simple/price?ids=${uniq.join(",")}&vs_currencies=usd&include_24hr_change=true&include_market_cap=true&include_24hr_vol=true&include_last_updated_at=true`;
  const r = await cgGet<Record<string, any>>(url, { ttlMs: 2 * MIN, ...opts, config: cfg });
  const out: Record<string, SpotQuote> = {};
  for (const id of uniq) {
    const q = r.data[id];
    if (!q || typeof q.usd !== "number") continue;
    out[id] = { id, usd: q.usd, change24h: q.usd_24h_change, marketCap: q.usd_market_cap, volume24h: q.usd_24h_vol,
      asOf: q.last_updated_at ? q.last_updated_at * 1000 : r.cachedAt, stale: r.stale };
  }
  return out;
}

/** Daily closes for the last `days` days (CoinGecko /coins/{id}/market_chart). */
export async function dailyCloses(id: string, days = 90, opts: Partial<CgGetOptions> = {}): Promise<{ closes: number[]; stale: boolean }> {
  const cfg = opts.config || cgConfig();
  const url = `${cfg.base}/coins/${encodeURIComponent(id)}/market_chart?vs_currency=usd&days=${days}&interval=daily`;
  const r = await cgGet<{ prices: [number, number][] }>(url, { ttlMs: 6 * HOUR, ...opts, config: cfg });
  return { closes: (r.data.prices || []).map((p) => p[1]).filter((x) => x > 0), stale: r.stale };
}

export interface CoinHit { id: string; symbol: string; name: string; rank?: number }
/** CoinGecko /search, used to map an asset name or ticker that is not in our table to a coin id. */
export async function searchCoin(query: string, opts: Partial<CgGetOptions> = {}): Promise<CoinHit | undefined> {
  const cfg = opts.config || cgConfig();
  const r = await cgGet<{ coins: any[] }>(`${cfg.base}/search?query=${encodeURIComponent(query)}`, { ttlMs: 24 * HOUR, ...opts, config: cfg });
  const q = query.toLowerCase().replace(/^\$/, "");
  const coins = r.data.coins || [];
  const exact = coins.filter((c) => c.symbol?.toLowerCase() === q || c.name?.toLowerCase() === q);
  const c = (exact.length ? exact : coins).slice().sort((a, b) => (a.market_cap_rank ?? 1e9) - (b.market_cap_rank ?? 1e9))[0];
  return c ? { id: c.id, symbol: c.symbol, name: c.name, rank: c.market_cap_rank ?? undefined } : undefined;
}

/* ---------------- On-chain DEX data (CoinGecko onchain / GeckoTerminal) ---------------- */

export interface PoolInfo {
  network: string;
  address: string;
  name: string;
  dex?: string;
  baseTokenAddress?: string;
  quoteTokenAddress?: string;
  priceUsd?: number;
  liquidityUsd?: number;
  volume24hUsd?: number;
  fdvUsd?: number;
  marketCapUsd?: number;
  createdAt?: string;
  txns24h?: number;
  priceChange24hPct?: number;
}

const n = (v: unknown) => (v === null || v === undefined || v === "" ? undefined : Number.isFinite(Number(v)) ? Number(v) : undefined);
const tail = (id?: string) => (id ? id.slice(id.indexOf("_") + 1) : undefined);

export function parsePool(p: any): PoolInfo {
  const a = p.attributes || {};
  const tx = a.transactions?.h24;
  return {
    network: String(p.id || "").split("_")[0] || p.relationships?.network?.data?.id,
    address: a.address || tail(p.id) || "",
    name: a.name,
    dex: p.relationships?.dex?.data?.id,
    baseTokenAddress: tail(p.relationships?.base_token?.data?.id),
    quoteTokenAddress: tail(p.relationships?.quote_token?.data?.id),
    priceUsd: n(a.base_token_price_usd),
    liquidityUsd: n(a.reserve_in_usd),
    volume24hUsd: n(a.volume_usd?.h24),
    fdvUsd: n(a.fdv_usd),
    marketCapUsd: n(a.market_cap_usd),
    createdAt: a.pool_created_at || undefined,
    txns24h: tx ? (n(tx.buys) || 0) + (n(tx.sells) || 0) : undefined,
    priceChange24hPct: n(a.price_change_percentage?.h24),
  };
}

export async function searchPools(query: string, network?: string, opts: Partial<CgGetOptions> = {}): Promise<PoolInfo[]> {
  const cfg = opts.config || cgConfig();
  const q = new URLSearchParams({ query });
  if (network) q.set("network", network);
  const r = await cgGet<{ data: any[] }>(`${cfg.onchainBase}/search/pools?${q}`, { ttlMs: 10 * MIN, ...opts, config: cfg });
  return (r.data.data || []).map(parsePool);
}

export interface TokenInfo {
  network: string; address: string; name: string; symbol: string; coingeckoId?: string;
  priceUsd?: number; fdvUsd?: number; marketCapUsd?: number; totalReserveUsd?: number; volume24hUsd?: number;
  launchpadCompletedAt?: string; launchpadMigratedPool?: string; topPoolAddresses: string[];
}

export async function tokenInfo(network: string, address: string, opts: Partial<CgGetOptions> = {}): Promise<TokenInfo> {
  const cfg = opts.config || cgConfig();
  const r = await cgGet<{ data: any }>(`${cfg.onchainBase}/networks/${network}/tokens/${address}`, { ttlMs: 10 * MIN, ...opts, config: cfg });
  const a = r.data.data?.attributes || {};
  return {
    network, address: a.address || address, name: a.name, symbol: a.symbol, coingeckoId: a.coingecko_coin_id || undefined,
    priceUsd: n(a.price_usd), fdvUsd: n(a.fdv_usd), marketCapUsd: n(a.market_cap_usd), totalReserveUsd: n(a.total_reserve_in_usd),
    volume24hUsd: n(a.volume_usd?.h24),
    launchpadCompletedAt: a.launchpad_details?.completed_at || undefined,
    launchpadMigratedPool: a.launchpad_details?.migrated_destination_pool_address || undefined,
    topPoolAddresses: (r.data.data?.relationships?.top_pools?.data || []).map((p: any) => tail(p.id)!),
  };
}

export async function tokenPools(network: string, address: string, opts: Partial<CgGetOptions> = {}): Promise<PoolInfo[]> {
  const cfg = opts.config || cgConfig();
  const r = await cgGet<{ data: any[] }>(`${cfg.onchainBase}/networks/${network}/tokens/${address}/pools?page=1`, { ttlMs: 10 * MIN, ...opts, config: cfg });
  return (r.data.data || []).map(parsePool);
}

/** Daily closes of a DEX pool (USD), oldest first. */
export async function poolDailyCloses(network: string, pool: string, limit = 60, opts: Partial<CgGetOptions> = {}): Promise<number[]> {
  const cfg = opts.config || cgConfig();
  const r = await cgGet<any>(`${cfg.onchainBase}/networks/${network}/pools/${pool}/ohlcv/day?limit=${limit}&currency=usd`, { ttlMs: 6 * HOUR, ...opts, config: cfg });
  const rows: number[][] = r.data?.data?.attributes?.ohlcv_list || [];
  return rows.slice().sort((a, b) => a[0] - b[0]).map((x) => x[4]).filter((x) => x > 0);
}

export interface CoinDetail { id: string; symbol: string; name: string; rank?: number; solanaMint?: string; platforms: Record<string, string> }
/** CoinGecko /coins/{id}: market-cap rank and contract addresses per chain (we want `platforms.solana`). */
export async function coinDetail(id: string, opts: Partial<CgGetOptions> = {}): Promise<CoinDetail> {
  const cfg = opts.config || cgConfig();
  const url = `${cfg.base}/coins/${encodeURIComponent(id)}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false&sparkline=false`;
  const r = await cgGet<any>(url, { ttlMs: 24 * HOUR, ...opts, config: cfg });
  const d = r.data || {};
  const platforms: Record<string, string> = {};
  for (const [k, v] of Object.entries(d.platforms || {})) if (k && v) platforms[k] = String(v);
  return { id: d.id || id, symbol: String(d.symbol || "").toUpperCase(), name: d.name, rank: d.market_cap_rank ?? undefined, solanaMint: platforms.solana, platforms };
}
