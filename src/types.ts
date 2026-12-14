/** Shared types for Market Guard. */

export type Severity = "info" | "low" | "medium" | "high";

export interface Finding {
  /** Plain-English reason shown to the user. */
  text: string;
  severity: Severity;
}

export interface CheckResult {
  id: "resolution" | "liquidity" | "onchain" | "divergence" | "longtail";
  title: string;
  /** 0 (safe) – 100 (very risky) for this dimension. */
  risk: number;
  /** Relative weight in the overall score. 0 = not scored (e.g. stub / not applicable). */
  weight: number;
  findings: Finding[];
  /** Raw numbers the check used, for transparency. */
  data?: Record<string, unknown>;
}

/** Normalised view of one binary prediction market, venue-agnostic. */
export interface MarketSnapshot {
  venue: string; // e.g. "jupiter-prediction"
  provider: string; // e.g. "bisonfi" (Solana-native) or "polymarket"
  marketId: string;
  eventId?: string;
  eventTitle?: string;
  marketTitle: string;
  category?: string;
  subcategory?: string;
  status: string;
  openTime?: number; // unix seconds
  closeTime?: number; // unix seconds
  rules: string;
  rulesSecondary?: string;
  /** YES mid price 0..1 if known. */
  yesPrice?: number;
  yesBid?: number;
  yesAsk?: number;
  volumeUsd?: number;
  eventVolumeUsd?: number;
  eventVolume24hUsd?: number;
  orderbook?: { yesBids: [number, number][]; noBids: [number, number][] }; // [price 0..1, contracts]
  /** On-chain accounts the venue exposes (Solana-native markets only). */
  onchain?: { marketPda?: string; outcomeMint?: string; tokenProgram?: string };
  url?: string;
  fetchedAt: string;
}

export interface RiskReport {
  market: MarketSnapshot;
  score: number; // 0..100
  grade: "LOW" | "MODERATE" | "ELEVATED" | "HIGH";
  checks: CheckResult[];
  summary: string[];
  generatedAt: string;
}
