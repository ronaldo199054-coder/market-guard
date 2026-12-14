/** Real network calls to CoinGecko / GeckoTerminal. Opt-in: MG_LIVE=1 npm test */
import { test } from "node:test";
import assert from "node:assert/strict";
import { searchPools, simplePrice } from "../src/sources/coingecko.js";

const live = process.env.MG_LIVE === "1";

test("live: CoinGecko simple/price for bitcoin", { skip: !live, timeout: 90_000 }, async () => {
  const q = await simplePrice(["bitcoin"]);
  assert.ok(q.bitcoin.usd > 1000);
});

test("live: CoinGecko on-chain pool search resolves the ANSEM/SOL PumpSwap pool", { skip: !live, timeout: 90_000 }, async () => {
  const pools = await searchPools("fnzky6x7entq1er3d225dqyt7ybfka4pskbmqhb8l3cc", "solana");
  const p = pools.find((x) => x.address.toLowerCase() === "fnzky6x7entq1er3d225dqyt7ybfka4pskbmqhb8l3cc");
  assert.ok(p, "pool found"); assert.equal(p!.dex, "pumpswap"); assert.ok((p!.liquidityUsd || 0) > 0);
});
