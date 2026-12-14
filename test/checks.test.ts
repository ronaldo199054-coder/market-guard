import { test } from "node:test";
import assert from "node:assert/strict";
import { checkDivergence } from "../src/checks/divergence.js";
import { checkLongTail } from "../src/checks/longtail.js";
import { combine } from "../src/score.js";
import { detectUnderlying } from "../src/sources/assets.js";
import type { CgContext } from "../src/sources/cgContext.js";
import type { MarketSnapshot } from "../src/types.js";

const in10d = Math.round(Date.now() / 1000 + 10 * 86400);
const market = (eventTitle: string, marketTitle: string, yesPrice: number, rules = "", volumeUsd = 0): MarketSnapshot => ({
  venue: "test", provider: "polymarket", marketId: "T", eventTitle, marketTitle, status: "open", rules, closeTime: in10d, yesPrice, volumeUsd, fetchedAt: "",
});
const ctxFor = (m: MarketSnapshot, extra: Partial<CgContext> = {}): CgContext => ({
  plan: "public", underlying: detectUnderlying(m)!, longTail: false, errors: [], stale: false,
  coin: { id: "bitcoin", symbol: "BTC", rank: 1 }, spot: { id: "bitcoin", usd: 47000, asOf: Date.now(), stale: false }, sigma: 0.6, ...extra,
});

test("divergence: no CoinGecko context => not scored", () => {
  const r = checkDivergence(market("Clippers vs. Spurs", "Clippers", 0.6));
  assert.equal(r.weight, 0);
});

test("divergence: agreeing market is low risk, mispriced market is flagged", () => {
  const fair = market("Bitcoin above ___ on December 24?", "48,000", 0.4);
  const ok = checkDivergence(fair, ctxFor(fair));
  assert.ok(ok.weight > 0); assert.ok(ok.risk <= 30, JSON.stringify(ok.data));
  const bad = market("Bitcoin above ___ on December 24?", "60,000", 0.6);
  const r = checkDivergence(bad, ctxFor(bad));
  assert.ok(r.risk >= 55); assert.ok(r.findings.some((f) => f.severity === "high" || f.severity === "medium"));
});

test("divergence: touch target already passed but YES still cheap", () => {
  const m = market("What price will Bitcoin hit in 2026?", "↑ 45,000", 0.3);
  const r = checkDivergence(m, ctxFor(m));
  assert.equal(r.risk, 75);
});

test("long-tail: thin resolution pool cheaper to wick than the market's volume is high risk", () => {
  const rules = "any PumpSwap 1-minute candle for $FOO (FOO/SOL) https://dexscreener.com/solana/abcdefghijklmnopqrstuvwxyz123456";
  const m = market("What price will $FOO hit in 2026?", "↑ $0.02", 0.2, rules, 50_000);
  const r = checkLongTail(m, ctxFor(m, {
    longTail: true, coin: { id: "foo", symbol: "FOO" }, tokenAgeDays: 12,
    resolutionPool: { network: "solana", address: "ABCdef", name: "FOO / SOL", dex: "pumpswap", priceUsd: 0.01, liquidityUsd: 40_000 },
    solanaToken: { network: "solana", address: "FooMint", name: "Foo", symbol: "FOO", fdvUsd: 8e6, totalReserveUsd: 40_000, volume24hUsd: 9_000, topPoolAddresses: [] },
  }));
  assert.ok(r.weight > 0); assert.ok(r.risk >= 90, String(r.risk));
  assert.ok(r.findings.some((f) => /wick could settle it/.test(f.text)));
  assert.equal(r.data!.costToReachTargetUsd, Math.round(20_000 * (Math.SQRT2 - 1)));
});

test("long-tail: blue chips are shown but not scored", () => {
  const m = market("Bitcoin above ___ on December 24?", "48,000", 0.4);
  assert.equal(checkLongTail(m, ctxFor(m)).weight, 0);
});

test("combine ignores unscored checks and floors at 70% of the worst", () => {
  const s = combine([
    { id: "resolution", title: "", risk: 20, weight: 0.35, findings: [] },
    { id: "longtail", title: "", risk: 100, weight: 0.25, findings: [] },
    { id: "divergence", title: "", risk: 0, weight: 0, findings: [] },
  ]);
  assert.equal(s, 70);
});
