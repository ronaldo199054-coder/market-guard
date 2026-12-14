/** Combines the individual checks into one 0–100 risk score. Shared by the CLI and the web server. */
import type { CheckResult, RiskReport } from "./types.js";
import { fetchMarket } from "./sources/jupiter.js";
import { checkResolution } from "./checks/resolution.js";
import { checkLiquidity } from "./checks/liquidity.js";
import { checkOnchain } from "./checks/onchain.js";
import { checkDivergence } from "./checks/divergence.js";
import { checkLongTail } from "./checks/longtail.js";
import { gatherCoinGecko, type CgContext } from "./sources/cgContext.js";
import type { MarketSnapshot } from "./types.js";

export function combine(checks: CheckResult[]): number {
  const scored = checks.filter((c) => c.weight > 0);
  const w = scored.reduce((s, c) => s + c.weight, 0) || 1;
  const avg = scored.reduce((s, c) => s + c.risk * c.weight, 0) / w;
  // One very bad dimension should not be averaged away.
  const worst = Math.max(0, ...scored.map((c) => c.risk));
  return Math.round(Math.max(avg, worst * 0.7));
}

export const grade = (s: number): RiskReport["grade"] => (s >= 70 ? "HIGH" : s >= 50 ? "ELEVATED" : s >= 25 ? "MODERATE" : "LOW");

export async function scoreSnapshot(market: MarketSnapshot): Promise<RiskReport> {
  const [onchain, cg] = await Promise.all([
    checkOnchain(market),
    gatherCoinGecko(market).catch((e): CgContext | undefined => { console.error("coingecko:", e?.message || e); return undefined; }),
  ]);
  const checks = [checkResolution(market), checkLiquidity(market), onchain, checkDivergence(market, cg), checkLongTail(market, cg)];
  const score = combine(checks);
  const rank = { high: 3, medium: 2, low: 1, info: 0 } as const;
  const summary = checks
    .flatMap((c) => c.findings.map((f) => ({ ...f, c: c.title })))
    .filter((f) => f.severity !== "info")
    .sort((a, b) => rank[b.severity] - rank[a.severity])
    .slice(0, 4)
    .map((f) => f.text);
  return { market, score, grade: grade(score), checks, summary, generatedAt: new Date().toISOString() };
}

export async function scoreMarket(input: string): Promise<RiskReport> {
  return scoreSnapshot(await fetchMarket(input));
}
