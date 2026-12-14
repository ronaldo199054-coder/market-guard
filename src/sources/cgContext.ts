/**
 * Gathers everything Market Guard needs from CoinGecko for one market, once, so the
 * "price vs probability" check and the "long-tail token" check share the same calls (and cache).
 */
import type { MarketSnapshot } from "../types.js";
import { detectUnderlying, type Underlying } from "./assets.js";
import {
  cgConfig, coinDetail, dailyCloses, poolDailyCloses, searchCoin, searchPools, simplePrice, tokenInfo, tokenPools,
  type CgPlan, type CoinDetail, type PoolInfo, type SpotQuote, type TokenInfo,
} from "./coingecko.js";
import { annualisedVol } from "../checks/probability.js";

export const WSOL = "So11111111111111111111111111111111111111112";
/** Used only when /coins/{id} is unavailable (rate limit): coins we know are top-50 blue chips. */
const BLUE_CHIPS = new Set(["bitcoin", "ethereum", "ripple", "binancecoin", "solana", "dogecoin", "hyperliquid", "chainlink", "sui", "avalanche-2", "zcash", "uniswap"]);
/** Market-cap rank above which we treat an asset as "long tail" and run the full token-risk panel. */
export const LONG_TAIL_RANK = 100;

export interface CgContext {
  plan: CgPlan;
  underlying: Underlying;
  coin?: { id: string; symbol?: string; name?: string; rank?: number };
  longTail: boolean;
  spot?: SpotQuote;
  sigma?: number; // annualised
  sigmaSource?: string;
  /** DEX pool named in the market's resolution rules, resolved through CoinGecko on-chain data. */
  resolutionPool?: PoolInfo;
  resolutionPoolSigma?: number;
  /** The asset's SPL token on Solana, and its top pools, from CoinGecko on-chain data. */
  solanaToken?: TokenInfo;
  solanaPools?: PoolInfo[];
  /** Other Solana tokens trading under the same ticker (long-tail coins only). */
  lookalikes?: { address: string; name?: string; liquidityUsd?: number }[];
  /** Age of the oldest pool / launchpad graduation, days. */
  tokenAgeDays?: number;
  errors: string[];
  stale: boolean;
}

const daysSince = (iso?: string) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? (Date.now() - t) / 86400_000 : undefined;
};

async function soft<T>(errors: string[], what: string, f: () => Promise<T>): Promise<T | undefined> {
  try { return await f(); } catch (e: any) { errors.push(`${what}: ${String(e?.message || e).slice(0, 140)}`); return undefined; }
}

export async function gatherCoinGecko(m: MarketSnapshot): Promise<CgContext | undefined> {
  const underlying = detectUnderlying(m);
  if (!underlying) return undefined;
  const errors: string[] = [];
  const ctx: CgContext = { plan: cgConfig().plan, underlying, longTail: false, errors, stale: false };

  // 1. Resolution pool named in the rules (e.g. a PumpSwap pool on Solana): CoinGecko on-chain data.
  const feed = underlying.feed;
  if (feed.kind === "dex-pool" && feed.pool) {
    const pools = await soft(errors, "resolution pool lookup", () => searchPools(feed.pool!, feed.network));
    ctx.resolutionPool = pools?.find((p) => p.address.toLowerCase() === feed.pool!.toLowerCase());
    if (ctx.resolutionPool) {
      const closes = await soft(errors, "pool OHLCV", () => poolDailyCloses(ctx.resolutionPool!.network, ctx.resolutionPool!.address, 90));
      ctx.resolutionPoolSigma = closes ? annualisedVol(closes) : undefined;
    }
  }

  if (underlying.kind === "fdv-above") {
    // Pre-launch token: nothing to price. Only flag lookalike tokens already trading under that name.
    ctx.longTail = true;
    return ctx;
  }

  // 2. Map the asset to a CoinGecko coin.
  let id = underlying.coingeckoId;
  if (!id && ctx.resolutionPool?.baseTokenAddress && ctx.resolutionPool.network) {
    const t = await soft(errors, "token info", () => tokenInfo(ctx.resolutionPool!.network, ctx.resolutionPool!.baseTokenAddress!));
    if (t) { id = t.coingeckoId; if (ctx.resolutionPool.network === "solana") ctx.solanaToken = t; }
  }
  if (!id) {
    const hit = await soft(errors, "coin search", () => searchCoin(underlying.symbol || underlying.assetName));
    if (hit) { id = hit.id; ctx.coin = { id: hit.id, symbol: hit.symbol?.toUpperCase(), name: hit.name, rank: hit.rank }; }
  }
  if (!id) return ctx;
  ctx.coin = { ...(ctx.coin || {}), id, symbol: ctx.coin?.symbol || underlying.symbol };

  // 3. Aggregated spot + realised volatility (CoinGecko core API).
  const [quotes, hist, detail] = await Promise.all([
    soft(errors, "spot price", () => simplePrice([id!])),
    soft(errors, "price history", () => dailyCloses(id!, 90)),
    soft(errors, "coin detail", () => coinDetail(id!)),
  ]);
  ctx.spot = quotes?.[id];
  if (ctx.spot?.stale || hist?.stale) ctx.stale = true;
  const sig = hist ? annualisedVol(hist.closes) : undefined;
  if (sig) { ctx.sigma = sig; ctx.sigmaSource = `CoinGecko ${hist!.closes.length}-day closes`; }
  else if (ctx.resolutionPoolSigma) { ctx.sigma = ctx.resolutionPoolSigma; ctx.sigmaSource = "CoinGecko on-chain pool OHLCV"; }

  const d: CoinDetail | undefined = detail;
  if (d) ctx.coin = { id, symbol: d.symbol || ctx.coin.symbol, name: d.name, rank: d.rank };
  const rank = ctx.coin.rank;
  ctx.longTail = rank !== undefined ? rank > LONG_TAIL_RANK : !BLUE_CHIPS.has(id);

  // 4. The asset on Solana: its SPL mint and top pools (CoinGecko on-chain / GeckoTerminal).
  let mint = id === "solana" ? WSOL : d?.solanaMint || (ctx.resolutionPool?.network === "solana" ? ctx.resolutionPool.baseTokenAddress : undefined);
  if (!mint && !d && !BLUE_CHIPS.has(id)) {
    // coin detail unavailable: find the token by symbol on Solana, accept only if CoinGecko links it to this coin id.
    const pools = await soft(errors, "solana pool search", () => searchPools(ctx.coin!.symbol || underlying.assetName, "solana"));
    for (const p of (pools || []).slice(0, 3)) {
      const t = p.baseTokenAddress ? await soft(errors, "token info", () => tokenInfo("solana", p.baseTokenAddress!)) : undefined;
      if (t?.coingeckoId === id) { mint = t.address; ctx.solanaToken = t; break; }
    }
  }
  if (mint) {
    if (!ctx.solanaToken || ctx.solanaToken.address !== mint) ctx.solanaToken = await soft(errors, "solana token", () => tokenInfo("solana", mint!));
    const all = (await soft(errors, "solana pools", () => tokenPools("solana", mint!))) || [];
    // Keep pools where this token is the base asset: pools that merely quote in it (e.g. "XYZ / SOL") say nothing about its liquidity.
    ctx.solanaPools = all.filter((p) => p.baseTokenAddress === mint).slice(0, 5);
    const ages = [daysSince(ctx.solanaToken?.launchpadCompletedAt), ...(ctx.solanaPools || []).map((p) => daysSince(p.createdAt))].filter((x): x is number => x !== undefined);
    if (ages.length) ctx.tokenAgeDays = Math.max(...ages);
    if (!ctx.sigma && ctx.solanaPools[0]) {
      // CoinGecko history unavailable (e.g. rate-limited): fall back to the deepest Solana pool's daily OHLCV.
      const deepest = ctx.solanaPools.slice().sort((a, b) => (b.liquidityUsd || 0) - (a.liquidityUsd || 0))[0];
      const closes = await soft(errors, "pool OHLCV", () => poolDailyCloses("solana", deepest.address, 90));
      const s = closes ? annualisedVol(closes) : undefined;
      if (s) { ctx.sigma = s; ctx.sigmaSource = `CoinGecko on-chain OHLCV of ${deepest.name}`; }
    }
    const sym = ctx.solanaToken?.symbol || ctx.coin?.symbol;
    if (ctx.longTail && sym) {
      const same = await soft(errors, "ticker search", () => searchPools(sym, "solana"));
      const byMint = new Map<string, { address: string; name?: string; liquidityUsd?: number }>();
      for (const p of same || []) {
        const [baseSym] = (p.name || "").split(" / ");
        if (!p.baseTokenAddress || p.baseTokenAddress === mint || baseSym?.toUpperCase() !== sym.toUpperCase()) continue;
        const cur = byMint.get(p.baseTokenAddress);
        byMint.set(p.baseTokenAddress, { address: p.baseTokenAddress, name: p.name, liquidityUsd: (cur?.liquidityUsd || 0) + (p.liquidityUsd || 0) });
      }
      ctx.lookalikes = [...byMint.values()].sort((a, b) => (b.liquidityUsd || 0) - (a.liquidityUsd || 0)).slice(0, 5);
    }
  }
  return ctx;
}
