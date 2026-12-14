import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
process.env.MG_NO_DISK_CACHE = "1";
const { cgConfig, cgGet, parsePool, simplePrice, _test } = await import("../src/sources/coingecko.js");

beforeEach(() => { _test.reset(); _test.disableDisk(); });

const res = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers });
const fast = { ...cgConfig({}), minIntervalMs: 0 };

test("plan selection from env: pro > demo > public; keys only in headers", () => {
  const pro = cgConfig({ COINGECKO_PRO_API_KEY: "p", COINGECKO_API_KEY: "d" });
  assert.equal(pro.plan, "pro"); assert.match(pro.base, /pro-api\.coingecko\.com/); assert.equal(pro.headers["x-cg-pro-api-key"], "p");
  const demo = cgConfig({ COINGECKO_API_KEY: "d" });
  assert.equal(demo.plan, "demo"); assert.equal(demo.headers["x-cg-demo-api-key"], "d"); assert.match(demo.onchainBase, /api\.coingecko\.com\/api\/v3\/onchain/);
  const pub = cgConfig({});
  assert.equal(pub.plan, "public"); assert.deepEqual(pub.headers, {}); assert.match(pub.onchainBase, /geckoterminal/);
  for (const c of [pro, demo, pub]) assert.ok(!c.base.includes("key") && !c.onchainBase.includes("key"));
});

test("responses are cached within TTL", async () => {
  let calls = 0;
  const f = (async () => { calls++; return res(200, { bitcoin: { usd: 47000 } }); }) as typeof fetch;
  const a = await cgGet("https://api.coingecko.com/api/v3/x?1", { ttlMs: 60_000, fetchImpl: f, config: fast });
  const b = await cgGet("https://api.coingecko.com/api/v3/x?1", { ttlMs: 60_000, fetchImpl: f, config: fast });
  assert.equal(calls, 1); assert.deepEqual(a.data, b.data);
});

test("HTTP 429 is retried with backoff (Retry-After honoured)", async () => {
  let calls = 0;
  const f = (async () => (++calls < 3 ? res(429, "Throttled", { "retry-after": "0.01" }) : res(200, { ok: 1 }))) as typeof fetch;
  const r = await cgGet("https://api.coingecko.com/api/v3/y", { ttlMs: 1, fetchImpl: f, config: fast, maxBackoffMs: 20 });
  assert.equal(calls, 3); assert.deepEqual(r.data, { ok: 1 }); assert.equal(r.stale, false);
});

test("stale cache is served when the API keeps refusing", async () => {
  const ok = (async () => res(200, { v: 1 })) as typeof fetch;
  await cgGet("https://api.coingecko.com/api/v3/z", { ttlMs: 1, fetchImpl: ok, config: fast });
  await new Promise((r) => setTimeout(r, 5));
  const no = (async () => res(429, "Throttled", { "retry-after": "0.01" })) as typeof fetch;
  const r = await cgGet("https://api.coingecko.com/api/v3/z", { ttlMs: 1, fetchImpl: no, config: fast, retries: 1, maxBackoffMs: 10 });
  assert.equal(r.stale, true); assert.deepEqual(r.data, { v: 1 });
  await assert.rejects(cgGet("https://api.coingecko.com/api/v3/never", { ttlMs: 1, fetchImpl: no, config: fast, retries: 0 }), /429/);
});

test("simplePrice parses quotes", async () => {
  const f = (async (url: string) => {
    assert.match(String(url), /simple\/price\?ids=bitcoin,solana&vs_currencies=usd/);
    return res(200, { bitcoin: { usd: 47477, usd_24h_change: -0.7, last_updated_at: 1797240000 }, solana: { usd: 57.4 } });
  }) as typeof fetch;
  const q = await simplePrice(["solana", "bitcoin"], { fetchImpl: f, config: fast });
  assert.equal(q.bitcoin.usd, 47477); assert.equal(q.bitcoin.change24h, -0.7); assert.equal(q.solana.usd, 57.4);
});

test("parsePool reads GeckoTerminal / CoinGecko on-chain pool payloads", () => {
  const p = parsePool({
    id: "solana_FnzKY6x7entQ1eR3D225dQyT7ybfka4PskBMQhb8L3CC",
    attributes: { address: "FnzKY6x7entQ1eR3D225dQyT7ybfka4PskBMQhb8L3CC", name: "ANSEM / SOL", base_token_price_usd: "0.0174", reserve_in_usd: "673320.9", volume_usd: { h24: "140000" }, fdv_usd: "17374439", pool_created_at: "2026-06-16T21:05:00Z", transactions: { h24: { buys: 10, sells: 5 } } },
    relationships: { dex: { data: { id: "pumpswap" } }, base_token: { data: { id: "solana_9cRCn9rGT8V2imeM2BaKs13yhMEais3ruM3rPvTGpump" } }, quote_token: { data: { id: "solana_So11111111111111111111111111111111111111112" } } },
  });
  assert.equal(p.network, "solana"); assert.equal(p.dex, "pumpswap"); assert.equal(p.baseTokenAddress, "9cRCn9rGT8V2imeM2BaKs13yhMEais3ruM3rPvTGpump");
  assert.equal(p.liquidityUsd, 673320.9); assert.equal(p.txns24h, 15);
});
