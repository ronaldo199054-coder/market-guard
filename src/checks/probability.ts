/**
 * Reference probabilities from a spot price and realised volatility (driftless lognormal model).
 * This is a sanity reference, not a forecast: it tells you what "the price today and how much it
 * usually moves" imply, so a market quoting something wildly different stands out.
 */
import type { QuestionKind } from "../sources/assets.js";

/** Standard normal CDF (Abramowitz–Stegun 7.1.26, |err| < 7.5e-8). */
export function normCdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804014327 * Math.exp((-x * x) / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - p : p;
}

/** Annualised volatility from daily closes (log returns, 365-day year: crypto trades every day). */
export function annualisedVol(closes: number[]): number | undefined {
  const r: number[] = [];
  for (let i = 1; i < closes.length; i++) if (closes[i] > 0 && closes[i - 1] > 0) r.push(Math.log(closes[i] / closes[i - 1]));
  if (r.length < 7) return undefined;
  const mean = r.reduce((s, x) => s + x, 0) / r.length;
  const v = r.reduce((s, x) => s + (x - mean) ** 2, 0) / (r.length - 1);
  return Math.sqrt(v * 365);
}

/** P(S_T > K) under driftless GBM. */
export function probAbove(S: number, K: number, sigma: number, T: number): number {
  if (T <= 0 || sigma <= 0) return S > K ? 1 : 0;
  const sT = sigma * Math.sqrt(T);
  return normCdf((Math.log(S / K) - (sT * sT) / 2) / sT);
}

/** P(price touches K at any time before T), reflection principle on log price (zero drift). */
export function probTouch(S: number, K: number, sigma: number, T: number): number {
  if (S === K) return 1;
  if (T <= 0 || sigma <= 0) return 0;
  const dist = Math.abs(Math.log(K / S));
  return Math.min(1, 2 * (1 - normCdf(dist / (sigma * Math.sqrt(T)))));
}

export interface ModelInput { kind: QuestionKind; strikes: number[]; spot: number; sigma: number; years: number }

/** Returns the model probability of YES, or undefined when the question shape is not priceable. */
export function modelProbability(q: ModelInput): number | undefined {
  const { kind, strikes, spot: S, sigma, years: T } = q;
  switch (kind) {
    case "above": return probAbove(S, strikes[0], sigma, T);
    case "below": return 1 - probAbove(S, strikes[0], sigma, T);
    case "range": return Math.max(0, probAbove(S, strikes[0], sigma, T) - probAbove(S, strikes[1], sigma, T));
    case "touch-up": return S >= strikes[0] ? 1 : probTouch(S, strikes[0], sigma, T);
    case "touch-down": return S <= strikes[0] ? 1 : probTouch(S, strikes[0], sigma, T);
    default: return undefined;
  }
}

/** How far apart are market and reference, in probability points, and how worrying is that. */
export function divergenceRisk(implied: number, model: number): { gapPts: number; risk: number; severity: "info" | "low" | "medium" | "high" } {
  const gap = Math.abs(implied - model) * 100;
  if (gap < 7) return { gapPts: gap, risk: 10, severity: "info" };
  if (gap < 15) return { gapPts: gap, risk: 30, severity: "low" };
  if (gap < 30) return { gapPts: gap, risk: 55, severity: "medium" };
  return { gapPts: gap, risk: 80, severity: "high" };
}

/**
 * Approximate USD of the quote token needed to push a constant-product (x·y=k) pool's price from S to K.
 * With pool liquidity L (both sides, USD), the quote reserve is L/2 and moving price by factor k=K/S
 * requires buying (L/2)·(√k − 1). For a drop, selling base worth (L/2)·(1 − √k)/√k.
 * Concentrated-liquidity pools can be cheaper or dearer; this is an order-of-magnitude figure.
 */
export function costToMovePool(liquidityUsd: number, S: number, K: number): number {
  const k = K / S;
  if (k >= 1) return (liquidityUsd / 2) * (Math.sqrt(k) - 1);
  return (liquidityUsd / 2) * ((1 - Math.sqrt(k)) / Math.sqrt(k));
}
