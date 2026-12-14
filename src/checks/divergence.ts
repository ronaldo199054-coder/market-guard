/**
 * Check 4: price vs market-implied probability (CoinGecko).
 *
 * Maps the market to its underlying asset, reads the aggregated spot price and 90 days of daily closes
 * from CoinGecko, and computes what a plain driftless lognormal model says the probability should be
 * ("closes above K", "lands in a range", "touches K before the close"). A large gap between that
 * reference and the market's YES price is flagged: either the market knows something, or it is stale,
 * thin, or mispriced. Markets resolved on a specific DEX pool are also compared pool-vs-aggregate.
 */
import type { CheckResult, Finding, MarketSnapshot } from "../types.js";
import type { CgContext } from "../sources/cgContext.js";
import { divergenceRisk, modelProbability } from "./probability.js";

const YEAR = 365 * 86400;
export const fmtUsd = (x: number) => {
  if (x >= 1000) return "$" + Math.round(x).toLocaleString("en-US");
  if (x >= 1) return "$" + x.toFixed(2);
  if (x >= 0.01) return "$" + x.toFixed(4);
  return "$" + x.toPrecision(3);
};
const pctS = (p: number) => (p < 0.001 ? "<0.1%" : p > 0.999 ? ">99.9%" : (p * 100).toFixed(1) + "%");

function describe(kind: string, strikes: number[], sym: string, when: string) {
  switch (kind) {
    case "above": return `${sym} is above ${fmtUsd(strikes[0])} ${when}`;
    case "below": return `${sym} is below ${fmtUsd(strikes[0])} ${when}`;
    case "range": return `${sym} lands between ${fmtUsd(strikes[0])} and ${fmtUsd(strikes[1])} ${when}`;
    case "touch-up": return `${sym} trades at or above ${fmtUsd(strikes[0])} before ${when.replace(/^at /, "")}`;
    case "touch-down": return `${sym} trades at or below ${fmtUsd(strikes[0])} before ${when.replace(/^at /, "")}`;
    default: return sym;
  }
}

export function checkDivergence(m: MarketSnapshot, ctx?: CgContext): CheckResult {
  const base = { id: "divergence" as const, title: "Price vs probability (CoinGecko)" };
  const p = m.yesPrice;
  if (!ctx) {
    return { ...base, risk: 0, weight: 0, data: { impliedProbability: p },
      findings: [{ severity: "info", text: "Not an asset-price market, so there is no CoinGecko price reference to compare against; not scored." }] };
  }
  const u = ctx.underlying;
  const sym = ctx.coin?.symbol || u.symbol || u.assetName;
  const findings: Finding[] = [];
  const data: Record<string, unknown> = { impliedProbability: p, kind: u.kind, strikes: u.strikes, symbol: sym, coingeckoId: ctx.coin?.id, plan: ctx.plan };

  if (u.kind === "fdv-above") {
    return { ...base, risk: 0, weight: 0, data, findings: [{ severity: "info", text: `${u.assetName} has no token yet, so CoinGecko has no price to compare with; not scored.` }] };
  }
  if (ctx.spot) {
    Object.assign(data, { spotUsd: ctx.spot.usd, spotAsOf: new Date(ctx.spot.asOf).toISOString(), change24hPct: ctx.spot.change24h, sigma: ctx.sigma, sigmaSource: ctx.sigmaSource });
    findings.push({ severity: "info", text: `CoinGecko spot ${sym} ${fmtUsd(ctx.spot.usd)}${ctx.spot.change24h !== undefined ? ` (24h ${ctx.spot.change24h >= 0 ? "+" : ""}${ctx.spot.change24h.toFixed(1)}%)` : ""}${ctx.sigma ? `, realised volatility ${(ctx.sigma * 100).toFixed(0)}%/yr` : ""}${ctx.spot.stale ? " — cached copy, CoinGecko rate-limited" : ""}.` });
  }

  // Resolution pool vs aggregated price: the market settles on that one pool, not on CoinGecko's average.
  const rp = ctx.resolutionPool;
  let poolGap: number | undefined;
  if (rp?.priceUsd && ctx.spot?.usd) {
    poolGap = rp.priceUsd / ctx.spot.usd - 1;
    data.resolutionPoolPriceUsd = rp.priceUsd;
    data.poolVsAggregatePct = +(poolGap * 100).toFixed(2);
    if (Math.abs(poolGap) > 0.05) findings.push({ severity: "medium", text: `The resolution pool (${rp.name}) trades ${(poolGap * 100).toFixed(1)}% away from CoinGecko's aggregated price; the market settles on that one pool.` });
  }

  if (u.kind === "updown") {
    findings.push({ severity: "info", text: "Up/Down round: the reference is the round's opening price, which CoinGecko does not publish per round; shown for context, not scored." });
    return { ...base, risk: 0, weight: 0, data, findings };
  }
  const spot = rp?.priceUsd && u.feed.kind === "dex-pool" ? rp.priceUsd : ctx.spot?.usd;
  const sigma = ctx.sigma;
  const years = u.evalTime ? (u.evalTime - Date.now() / 1000) / YEAR : undefined;
  if (spot === undefined || sigma === undefined || years === undefined || years <= 0 || p === undefined) {
    const why = spot === undefined ? `CoinGecko price unavailable (${ctx.errors[0] || "no data"})` : sigma === undefined ? "not enough price history" : p === undefined ? "the market has no live price" : "the market has already closed";
    findings.push({ severity: "info", text: `No reference probability: ${why}. Not scored.` });
    return { ...base, risk: 0, weight: 0, data, findings };
  }

  const model = modelProbability({ kind: u.kind, strikes: u.strikes, spot, sigma, years })!;
  const when = `at ${new Date(u.evalTime! * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC`;
  const q = describe(u.kind, u.strikes, sym, when);
  const dr = divergenceRisk(p, model);
  Object.assign(data, { modelProbability: +model.toFixed(4), gapPts: +dr.gapPts.toFixed(1), yearsToClose: +years.toFixed(4), spotUsed: spot });

  const already = (u.kind === "touch-up" && spot >= u.strikes[0]) || (u.kind === "touch-down" && spot <= u.strikes[0]);
  if (already) {
    const sev = p < 0.9 ? "high" : "info";
    findings.push({ severity: sev, text: `${sym} is already at ${fmtUsd(spot)}, beyond the ${fmtUsd(u.strikes[0])} target, yet the market still prices YES at ${pctS(p)}. Check whether it has resolved or the feed differs.` });
    return { ...base, risk: sev === "high" ? 75 : 10, weight: 0.15, data, findings };
  }

  findings.push({
    severity: dr.severity,
    text: `Market implies ${pctS(p)} that ${q}; a CoinGecko-based reference model gives ${pctS(model)} (gap ${dr.gapPts.toFixed(0)} pts).`,
  });
  if (dr.severity === "medium" || dr.severity === "high") {
    findings.push({ severity: "low", text: p > model
      ? "The market is pricier than spot and volatility justify: thin books, stale quotes or a crowd betting on a move. Ask what it knows before buying YES."
      : "The market is cheaper than spot and volatility justify: either the crowd expects mean-reversion, or YES is underpriced." });
  }
  if (u.kind.startsWith("touch") && u.feed.candle === "1m") {
    findings.push({ severity: "info", text: "Settles on any 1-minute high/low, so brief wicks count: the true chance of a touch is somewhat above a daily-close model." });
  }
  return { ...base, risk: dr.risk, weight: 0.15, data, findings };
}
