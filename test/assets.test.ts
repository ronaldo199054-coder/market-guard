import { test } from "node:test";
import assert from "node:assert/strict";
import { detectUnderlying, parseAmount, parseFeed } from "../src/sources/assets.js";
import type { MarketSnapshot } from "../src/types.js";

const snap = (eventTitle: string, marketTitle: string, rules = ""): MarketSnapshot => ({
  venue: "test", provider: "polymarket", marketId: "X", eventTitle, marketTitle, status: "open", rules, closeTime: 1798779600, fetchedAt: "",
});

test("parseAmount handles commas, $ and suffixes", () => {
  assert.equal(parseAmount("48,000"), 48000);
  assert.equal(parseAmount("↑ $0.6"), 0.6);
  assert.equal(parseAmount("$100M"), 100e6);
  assert.equal(parseAmount("1.5k"), 1500);
  assert.equal(parseAmount("no number"), undefined);
});

test("above / range / touch / when-hit / up-down shapes", () => {
  assert.deepEqual(
    (({ kind, strikes, coingeckoId }) => ({ kind, strikes, coingeckoId }))(detectUnderlying(snap("Bitcoin above ___ on December 14?", "48,000"))!),
    { kind: "above", strikes: [48000], coingeckoId: "bitcoin" });
  const r = detectUnderlying(snap("Bitcoin price on December 14?", "46,000-48,000"))!;
  assert.equal(r.kind, "range"); assert.deepEqual(r.strikes, [46000, 48000]);
  const up = detectUnderlying(snap("What price will Solana hit in December?", "↑ 60"))!;
  assert.equal(up.kind, "touch-up"); assert.equal(up.coingeckoId, "solana"); assert.deepEqual(up.strikes, [60]);
  const down = detectUnderlying(snap("What price will XRP hit in 2026?", "↓ 0.70"))!;
  assert.equal(down.kind, "touch-down"); assert.equal(down.coingeckoId, "ripple");
  const when = detectUnderlying(snap("When will Bitcoin hit $100k?", "by December 31, 2027"))!;
  assert.equal(when.kind, "touch-up"); assert.deepEqual(when.strikes, [100000]);
  assert.equal(detectUnderlying(snap("Bitcoin Up/Down (15m)", "Up"))!.kind, "updown");
  const pump = detectUnderlying(snap("What price will Pump.fun hit in 2026?", "↑ 0.0070"))!;
  assert.equal(pump.coingeckoId, "pump-fun");
  const ansem = detectUnderlying(snap("What price will $ANSEM hit in 2026?", "↑ $0.8"))!;
  assert.equal(ansem.coingeckoId, undefined); assert.equal(ansem.symbol, "ANSEM");
  assert.equal(detectUnderlying(snap("Variational FDV above ___ one day after launch?", "$100M"))!.kind, "fdv-above");
});

test("non-price markets are ignored", () => {
  assert.equal(detectUnderlying(snap("Clippers vs. Spurs", "Clippers")), undefined);
  assert.equal(detectUnderlying(snap("Fed Decision in January?", "No change")), undefined);
});

test("parseFeed finds the DexScreener resolution pool and the candle size", () => {
  const f = parseFeed('resolve to "Yes" if any PumpSwap 1-minute candle for $ANSEM (ANSEM/SOL) ... https://dexscreener.com/solana/fnzky6x7entq1er3d225dqyt7ybfka4pskbmqhb8l3cc with the chart');
  assert.equal(f.kind, "dex-pool"); assert.equal(f.network, "solana"); assert.equal(f.pool, "fnzky6x7entq1er3d225dqyt7ybfka4pskbmqhb8l3cc");
  assert.equal(f.pair, "ANSEM/SOL"); assert.equal(f.candle, "1m"); assert.equal(f.venue, "PumpSwap");
  const c = parseFeed("if the Binance 1 minute candle for BTC/USDT closing at 12:00 ...");
  assert.equal(c.kind, "cex-pair"); assert.equal(c.pair, "BTC/USDT"); assert.equal(c.venue, "Binance");
});
