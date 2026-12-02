/**
 * Check 4 (STUB): price vs reality divergence.
 * Roadmap: compare the market's implied probability with an independent reference (spot price feed for
 * crypto rounds, polling / bookmaker odds, news). For now it only reports the implied probability and is
 * not counted in the score (weight 0).
 */
import type { CheckResult, MarketSnapshot } from "../types.js";

export function checkDivergence(m: MarketSnapshot): CheckResult {
  const p = m.yesPrice;
  return {
    id: "divergence", title: "Price vs reality (stub)", risk: 0, weight: 0,
    findings: [
      { severity: "info", text: p !== undefined ? `Market implies ${(p * 100).toFixed(1)}% for "${m.marketTitle}".` : "No live price available." },
      { severity: "info", text: "Independent reference comparison not implemented yet; not counted in the score." },
    ],
    data: { impliedProbability: p },
  };
}
