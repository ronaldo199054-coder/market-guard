/**
 * Check 5: long-tail token risk (CoinGecko on-chain data, Solana-first).
 *
 * When a market's outcome depends on a long-tail token (a memecoin, a fresh launch, a token ranked
 * outside CoinGecko's top 100), the market is only as sound as that token's on-chain liquidity: a
 * market that settles on a 1-minute candle of one thin DEX pool can be "resolved" by whoever is willing
 * to pay for one wick. This check reads the token's pools from CoinGecko's on-chain API (GeckoTerminal)
 * and scores liquidity, volume, FDV vs liquidity, token age, and the cost to push the resolution pool to
 * the market's target price.
 */
import type { CheckResult, Finding, MarketSnapshot } from "../types.js";
import { LONG_TAIL_RANK, type CgContext } from "../sources/cgContext.js";
import { costToMovePool } from "./probability.js";
import { clamp } from "./resolution.js";

const usd = (n: number) => `$${n >= 1e9 ? (n / 1e9).toFixed(2) + "B" : n >= 1e6 ? (n / 1e6).toFixed(2) + "M" : n >= 1e3 ? (n / 1e3).toFixed(1) + "k" : n >= 10 ? n.toFixed(0) : n >= 0.01 ? n.toFixed(n >= 1 ? 2 : 4) : n.toPrecision(3)}`;

export function checkLongTail(m: MarketSnapshot, ctx?: CgContext): CheckResult {
  const base = { id: "longtail" as const, title: "Long-tail token risk (CoinGecko on-chain)" };
  if (!ctx) return { ...base, risk: 0, weight: 0, findings: [{ severity: "info", text: "No token behind this market; not applicable." }] };
  const u = ctx.underlying;
  const tok = ctx.solanaToken;
  const rp = ctx.resolutionPool;
  const pools = (ctx.solanaPools || []).slice().sort((a, b) => (b.liquidityUsd || 0) - (a.liquidityUsd || 0));
  const data: Record<string, unknown> = {
    coingeckoErrors: ctx.errors.length ? ctx.errors : undefined, sigmaSource: ctx.sigmaSource,
    coingeckoId: ctx.coin?.id, rank: ctx.coin?.rank, longTail: ctx.longTail,
    solanaMint: tok?.address, tokenName: tok?.name, tokenSymbol: tok?.symbol,
    fdvUsd: tok?.fdvUsd, marketCapUsd: tok?.marketCapUsd, totalLiquidityUsd: tok?.totalReserveUsd, volume24hUsd: tok?.volume24hUsd,
    tokenAgeDays: ctx.tokenAgeDays !== undefined ? Math.round(ctx.tokenAgeDays) : undefined,
    topPools: pools.map((p) => ({ address: p.address, name: p.name, dex: p.dex, liquidityUsd: p.liquidityUsd, volume24hUsd: p.volume24hUsd, createdAt: p.createdAt })),
    resolutionPool: rp ? { address: rp.address, network: rp.network, name: rp.name, dex: rp.dex, liquidityUsd: rp.liquidityUsd, volume24hUsd: rp.volume24hUsd, priceUsd: rp.priceUsd, createdAt: rp.createdAt } : undefined,
  };
  const findings: Finding[] = [];

  if (u.kind === "fdv-above") {
    findings.push({ severity: "info", text: `${u.assetName} has not launched a token, so there are no pools to check yet. Watch for lookalike tickers at launch.` });
    return { ...base, risk: 0, weight: 0, data, findings };
  }

  const rankTxt = ctx.coin?.rank ? `#${ctx.coin.rank} by market cap on CoinGecko` : "unranked on CoinGecko";
  if (!ctx.longTail && !rp) {
    const deep = pools[0];
    if (tok && deep) findings.push({ severity: "info", text: `${tok.symbol || ctx.coin?.symbol} is a top-${LONG_TAIL_RANK} asset (${rankTxt}); its deepest Solana pool is ${deep.name} on ${deep.dex} with ${usd(deep.liquidityUsd || 0)} liquidity. Not a long-tail token; not scored.` });
    else findings.push({ severity: "info", text: `${ctx.coin?.symbol || u.assetName} is a top-${LONG_TAIL_RANK} asset (${rankTxt}); long-tail checks don't apply.` });
    return { ...base, risk: 0, weight: 0, data, findings };
  }

  let risk = 15;
  if (tok) {
    findings.push({ severity: "info", text: `${tok.name} (${tok.symbol}) on Solana, ${rankTxt}: FDV ${tok.fdvUsd ? usd(tok.fdvUsd) : "n/a"}, liquidity ${usd(tok.totalReserveUsd || 0)} across its pools, 24h volume ${usd(tok.volume24hUsd || 0)}.` });
    if (tok.fdvUsd && tok.totalReserveUsd) {
      const ratio = tok.fdvUsd / tok.totalReserveUsd;
      data.fdvToLiquidity = Math.round(ratio);
      if (ratio > 100) { risk += 10; findings.push({ severity: "medium", text: `FDV is ${Math.round(ratio)}× its on-chain liquidity: the headline valuation can't be exited.` }); }
    }
    if ((tok.volume24hUsd || 0) < 50_000) { risk += 10; findings.push({ severity: "medium", text: `Only ${usd(tok.volume24hUsd || 0)} traded on-chain in 24h.` }); }
  } else if (ctx.longTail) {
    risk += 15;
    findings.push({ severity: "medium", text: `${ctx.coin?.symbol || u.assetName} is a long-tail asset (${rankTxt}) but CoinGecko lists no Solana token for it, so its on-chain liquidity can't be checked here.` });
  }
  if (ctx.lookalikes?.length) {
    const big = ctx.lookalikes.filter((l) => (l.liquidityUsd || 0) > (tok?.totalReserveUsd || 0));
    data.lookalikes = ctx.lookalikes;
    if (big.length) risk += 10;
    findings.push({ severity: big.length ? "medium" : "low", text: `${ctx.lookalikes.length} other Solana token${ctx.lookalikes.length > 1 ? "s" : ""} also trade${ctx.lookalikes.length > 1 ? "" : "s"} as "${tok?.symbol || ctx.coin?.symbol}"${big.length ? `, ${big.length} with more pool liquidity than the real one` : ""}. Check the mint (${tok?.address ? tok.address.slice(0, 4) + "…" + tok.address.slice(-4) : "see below"}) before trading the token.` });
  }
  if (ctx.tokenAgeDays !== undefined) {
    const d = Math.round(ctx.tokenAgeDays);
    if (d < 30) { risk += 20; findings.push({ severity: "high", text: `Token is only ${d} days old on-chain.` }); }
    else if (d < 180) { risk += 8; findings.push({ severity: "low", text: `Token has traded on-chain for ${d} days.` }); }
    else findings.push({ severity: "info", text: `Oldest pool is ${d} days old.` });
  }

  // The pool the market actually settles on.
  if (rp) {
    const liq = rp.liquidityUsd || 0;
    findings.push({ severity: liq < 250_000 ? "medium" : "info", text: `Resolves on one pool: ${rp.name} on ${rp.dex || rp.network}${rp.network !== "solana" ? ` (${rp.network} chain, not Solana)` : ""}, ${usd(liq)} liquidity, ${usd(rp.volume24hUsd || 0)} 24h volume${u.feed.candle ? `, ${u.feed.candle} candles` : ""}.` });
    if (liq < 50_000) risk += 30; else if (liq < 250_000) risk += 15;
    const target = u.strikes[0];
    if (rp.priceUsd && target && (u.kind === "touch-up" || u.kind === "touch-down" || u.kind === "above" || u.kind === "below")) {
      const cost = costToMovePool(liq, rp.priceUsd, target);
      const stake = m.volumeUsd ?? m.eventVolumeUsd ?? 0;
      data.costToReachTargetUsd = Math.round(cost);
      data.marketVolumeUsd = stake;
      const mult = target / rp.priceUsd;
      const move = mult >= 1 ? `+${((mult - 1) * 100).toFixed(0)}%` : `−${((1 - mult) * 100).toFixed(0)}%`;
      if (stake > 0 && cost < stake) {
        risk += 30;
        findings.push({ severity: "high", text: `Pushing the pool to the ${usd(target)} target (${move}) would cost roughly ${usd(cost)} of buying, less than the ${usd(stake)} traded on this market: a one-candle wick could settle it.` });
      } else if (stake > 0 && cost < stake * 10) {
        risk += 15;
        findings.push({ severity: "medium", text: `Pushing the pool to ${usd(target)} (${move}) would cost roughly ${usd(cost)}, within 10× of the ${usd(stake)} traded here.` });
      } else {
        findings.push({ severity: "info", text: `Reaching ${usd(target)} (${move}) in the resolution pool would take roughly ${usd(cost)} of buying${stake ? `, far more than the ${usd(stake)} traded here` : ""}.` });
      }
    }
  } else if (pools[0]) {
    const top = pools[0];
    findings.push({ severity: (top.liquidityUsd || 0) < 250_000 ? "medium" : "info", text: `Deepest Solana pool: ${top.name} on ${top.dex}, ${usd(top.liquidityUsd || 0)} liquidity.` });
    if ((top.liquidityUsd || 0) < 250_000) risk += 15;
  }
  if (ctx.stale) findings.push({ severity: "info", text: "Some CoinGecko data is a cached copy (rate limit)." });
  return { ...base, risk: clamp(risk), weight: 0.25, data, findings };
}
