# Market Guard

**A risk checker for Solana prediction markets.** Paste a market, get a 0–100 risk score with plain-English reasons before you put money in.

> Built for the [Solana Perps & Prediction Markets hackathon](https://hackathons.solana.com/hackathons/perps-and-prediction-markets).
>
> **New for the Superteam × CoinGecko "Long Tail" hackathon (Dec 2026):** a CoinGecko-powered check that compares each market's odds with the underlying asset's real price, and a long-tail token risk panel built on CoinGecko's Solana on-chain data. See [CoinGecko check](#coingecko-check-new-long-tail-dec-2026).
>
> **Long Tail demo video (2 min 2 s, narrated, English subtitles):** [docs/demo-longtail.mp4](docs/demo-longtail.mp4), recorded on live data 2026-12-14 · YouTube: _link to be added_

**Demo video (98 s, narrated):** [YouTube](https://youtu.be/srQHwR7Xs_4) · [docs/demo.mp4](docs/demo.mp4), recorded on live mainnet data, 2026-12-02.

![Market Guard web page: live check of a Jupiter Forecast round](docs/screenshot.png)

The web page lists live Solana-native (Jupiter Forecast) and Polymarket-via-Jupiter markets, scores any one in a few seconds, and can scan and rank several live markets at once (`/api/scan`). Each check links every on-chain account it read to Solscan.

## The problem

Prediction markets on Solana are multiplying: Solana-native rounds (Jupiter Forecast), Polymarket and Kalshi markets routed to Solana wallets, and long-tail markets anyone can create. Before trading, a user has no quick way to answer:

1. **Will this resolve fairly?** Is there a clear resolution source and oracle, or vague wording like "consensus of credible reporting"?
2. **Is the price real?** Is the book deep enough that the odds mean something, or could a few thousand dollars move it?
3. **Who controls the contract?** Can the market program be upgraded by one key? Can the outcome token be frozen, minted, or moved by the issuer?
4. **Does the price match reality?** Do the odds agree with the underlying asset's price and volatility on CoinGecko?
5. **Is the token behind it long-tail?** If the market settles on a memecoin's DEX pool, how deep is that pool, how old is the token, and could one wick decide the outcome?

Market Guard answers these in one call and explains each point in plain English.

## How it works

```
input (market id / event id / URL)
  └─ sources/jupiter.ts     venue adapter: market, event, rules, pricing, order book (public, keyless)
  └─ sources/solanaRpc.ts   Solana mainnet reads: accounts, program data, mint extensions, signatures
       ├─ checks/resolution.ts   rules text + oracle source heuristics
       ├─ checks/liquidity.ts    spread, depth within 5¢, cost to move price 10¢, 24h volume
       ├─ checks/onchain.ts      program upgrade authority (single key vs Squads multisig), last upgrade,
       │                         outcome mint authority / freeze authority / Token-2022 permanentDelegate,
       │                         market account age and activity
  └─ sources/coingecko.ts   CoinGecko API client: cache (memory + disk), per-host throttle, 429 backoff, stale fallback
  └─ sources/cgContext.ts   maps the market to a CoinGecko coin + its Solana SPL mint, pools and resolution pool
       ├─ checks/divergence.ts   price vs market-implied probability (CoinGecko spot + 90-day volatility)
       └─ checks/longtail.ts     long-tail token risk (CoinGecko on-chain: liquidity, volume, FDV, age, pools, wick cost)
  └─ score.ts               weighted average (resolution 0.35, liquidity 0.35, on-chain 0.2, long-tail 0.25,
                            price-vs-CoinGecko 0.15; checks that don't apply carry weight 0),
                            floored at 70% of the worst dimension so one red flag isn't averaged away
  └─ cli.ts / server.ts     same scoring module behind a CLI and a small web page (web/, Vite)
```

Grades: 0–24 LOW, 25–49 MODERATE, 50–69 ELEVATED, 70–100 HIGH.

**Data source:** [Jupiter Prediction Market API](https://developers.jup.ag/docs/prediction) via its public keyless endpoint `https://lite-api.jup.ag/prediction/v1` (`/events`, `/markets/{id}`, `/orderbook/{id}`). It covers Solana-native Jupiter Forecast markets (`provider=bisonfi`, where each outcome is an SPL Token-2022 mint with an on-chain market PDA) and Polymarket markets that Solana users trade through Jupiter. On-chain reads use public Solana mainnet RPC (`https://api.mainnet-beta.solana.com`, override with `SOLANA_RPC_URL`).

## CoinGecko check (new, Long Tail, Dec 2026)

Built 2026-12-14 for the Superteam × CoinGecko **Long Tail** hackathon (build window 1–15 Dec 2026). It replaces the old "price vs reality" stub with two real, scored checks and a CoinGecko panel in the web page and CLI.

![CoinGecko panel: $ANSEM market with price-vs-probability bars and the long-tail token panel](docs/longtail-screenshot.png)

**1. Price vs market-implied probability.** Market Guard reads the market's question ("Bitcoin above 48,000 on December 14?", "Bitcoin price on December 14? 46,000–48,000", "What price will Solana hit in December? ↑ 60", "When will Bitcoin hit $100k?") and maps the asset to a CoinGecko coin id (built-in table, else CoinGecko `/search`, else the CoinGecko id that CoinGecko's on-chain data attaches to the token in the resolution pool). It then takes:

- spot price and 24h change from `/simple/price`,
- 90 days of daily closes from `/coins/{id}/market_chart`, giving annualised realised volatility,

and computes a reference probability with a plain driftless lognormal model: `P(S_T > K)` for "above", the difference of two tails for a range, and the reflection-principle touch probability for "hit ↑/↓" markets. A big gap between the market's YES price and that reference is flagged (gap under 7 pts: fine; 7–15: low; 15–30: medium; over 30: high). It also catches touch markets whose target CoinGecko's price has already passed while YES is still cheap, and markets that settle on a single DEX pool trading more than 5% away from CoinGecko's aggregate price. It is a sanity reference, not a forecast; the page and CLI say so, and note that 1-minute-wick markets touch more often than a daily-close model predicts.

**2. Long-tail token risk panel (Solana-first).** Many crypto markets on Jupiter are about long-tail tokens ($ANSEM, CASHCAT, $PONS, Pump.fun, new launches), and their rules often say they settle on **one 1-minute candle of one DEX pool** (e.g. the ANSEM/SOL PumpSwap pool on Solana). Market Guard:

- pulls the pool address out of the rules (DexScreener link) and resolves it through CoinGecko's on-chain API: DEX, liquidity, 24h volume, price;
- finds the asset's SPL mint on Solana (`/coins/{id}` → `platforms.solana`, or the resolution pool's base token) and reads the token (`/onchain/networks/solana/tokens/{mint}`: FDV, market cap, total liquidity, 24h volume, pump.fun graduation) and its top pools (`.../tokens/{mint}/pools`, which also give token age);
- estimates the **cost to wick the resolution pool to the market's target** with constant-product math, `(L/2)·(√(K/S) − 1)`, and compares it with what is traded on the market: if one wick costs less than the market's volume, it is flagged high;
- flags FDV far above on-chain liquidity, thin 24h volume, tokens younger than 30 days, and **other Solana tokens trading under the same ticker** (impostor risk);
- tokens ranked inside CoinGecko's top 100 (BTC, SOL, PUMP…) are shown with their deepest Solana pools but not scored as long-tail.

**Role of the CoinGecko API.** It is the only price and DEX data source for both checks: aggregated spot, 24h change, history and volatility, coin search, market-cap rank and Solana contract address (core API), and pool and token liquidity, volume, FDV, age and OHLCV (on-chain API). Endpoints used: `/simple/price`, `/coins/{id}/market_chart`, `/coins/{id}`, `/search`, and on-chain `/search/pools`, `/networks/{net}/tokens/{addr}`, `/networks/{net}/tokens/{addr}/pools`, `/networks/{net}/pools/{addr}/ohlcv/day` (the last one is also a volatility fallback when history is rate-limited).

**Keys and rate limits.** No key is needed. Set one in the environment to raise limits (never committed; `.env` and `.cache/` are git-ignored):

| env variable | base URL | header | on-chain data via |
|---|---|---|---|
| `COINGECKO_PRO_API_KEY` | `https://pro-api.coingecko.com/api/v3` | `x-cg-pro-api-key` | `/onchain/...` on the same base |
| `COINGECKO_API_KEY` (Demo) | `https://api.coingecko.com/api/v3` | `x-cg-demo-api-key` | `/onchain/...` on the same base |
| none | `https://api.coingecko.com/api/v3` (keyless) | none | GeckoTerminal public API (`api.geckoterminal.com/api/v2`), CoinGecko's own on-chain API, same payloads |

Every response is cached in memory and on disk (`.cache/coingecko`; TTL 2 min for prices, 10 min for pools, 6 h for history, 24 h for coin metadata). Requests are spaced per host, HTTP 429/5xx are retried with exponential backoff that honours `Retry-After`, and if CoinGecko keeps refusing, the last cached copy is served and marked stale (set `COINGECKO_CACHE_TTL_SCALE=10` to stretch every TTL when limits are very tight). If nothing is available, the check says so and is not scored, so a rate limit never breaks a report.

**Use of Solana.** Markets come from Jupiter's Prediction API (Solana); program and mint checks read Solana mainnet RPC; the long-tail panel resolves each asset to its **SPL mint on Solana** and reads Solana DEX pools (PumpSwap, Raydium, Orca, Meteora) through CoinGecko's on-chain data, with Solscan links for every mint and GeckoTerminal links for every pool. When a market settles on a pool on another chain (e.g. CASHCAT on Robinhood Chain), the panel says so.

Live samples (2026-12-14, UTC+8): [`samples/longtail-ansem-pumpswap.txt`](samples/longtail-ansem-pumpswap.txt), [`samples/longtail-cashcat-robinhood.txt`](samples/longtail-cashcat-robinhood.txt), [`samples/coingecko-btc-above-48k.txt`](samples/coingecko-btc-above-48k.txt), [`samples/coingecko-sol-touch-60.txt`](samples/coingecko-sol-touch-60.txt).

```
Price vs probability (CoinGecko) — risk 10/100 (weight 0.15)
     CoinGecko spot BTC $47,468 (24h -0.7%), realised volatility 59%/yr.
     Market implies 32.5% that BTC is above $48,000 at 2026-12-14 17:00 UTC; a CoinGecko-based reference model gives 32.1% (gap 0 pts).

Long-tail token risk (CoinGecko on-chain) — risk 25/100 (weight 0.25)      [What price will $ANSEM hit in 2026? ↑ $0.6]
     The Black Bull (ANSEM) on Solana, #1205 by market cap on CoinGecko: FDV $17.61M, liquidity $580.1k across its pools, 24h volume $200.8k.
  !  5 other Solana tokens also trade as "ANSEM", 2 with more pool liquidity than the real one. Check the mint (9cRC…pump) before trading the token.
     Resolves on one pool: ANSEM / SOL on pumpswap, $677.5k liquidity, $140.1k 24h volume, 1m candles.
     Reaching $0.6000 (+3298%) in the resolution pool would take roughly $1.64M of buying, far more than the $10.8k traded here.
```


## Why Solana

- **The risk is readable on-chain.** For Solana-native markets the market account, its program, the program's upgrade authority, and the outcome token's mint, freeze, and permanent-delegate authorities are all public accounts. Market Guard reads them directly instead of trusting a venue's UI.
- **Token-2022 makes issuer powers explicit.** Extensions like `permanentDelegate` say exactly what the issuer can do to holders' tokens; we surface that in plain English.
- **Speed and cost.** A full check is a handful of RPC reads, fast and free enough to run on every market before every trade, or inside a wallet / Blink / trading bot.
- **Where the markets are going.** Jupiter, DFlow and others are bringing prediction markets to Solana wallets; a neutral risk layer is shared infrastructure for all of them.

## Run it

Requires Node 20+.

```bash
npm install

# list live markets
npx tsx src/cli.ts --list bisonfi
npx tsx src/cli.ts --list polymarket
npx tsx src/cli.ts --list crypto          # crypto price markets, long-tail tokens first (CoinGecko view)

# score a market (market id, event id, or a URL containing one)
npx tsx src/cli.ts POLY-3215008
npx tsx src/cli.ts BISON-<marketPda>-UP
npx tsx src/cli.ts POLY-3215008 --json
npx tsx src/cli.ts POLY-2732603           # "$ANSEM ↑ $0.6": CoinGecko price check + long-tail panel

# optional: export a CoinGecko Demo or Pro key (see the table above) for higher limits; keyless works

# tests (offline); MG_LIVE=1 also runs real CoinGecko calls
npm test
MG_LIVE=1 npm test
npm run typecheck

# offline: score a saved venue snapshot (on-chain checks still read mainnet)
npx tsx src/cli.ts --fixture fixtures/bisonfi-btc-5m-snapshot.json

# web page
npm run web:build && npm start        # http://localhost:8787
# or, for development: `npm start` in one terminal, `npm run web:dev` in another
```

No API keys, no accounts, no secrets required. A CoinGecko key is optional (see above).

## Sample output

Captured from live data on 2026-12-02 (UTC+8). Full outputs in [`samples/`](samples/).

### Solana-native: Jupiter Forecast "Bitcoin Up/Down (5m)" round

```
MARKET GUARD  Bitcoin Up/Down (5m) / Up
  BISON-ztENdQoYbwiE17kQipCykQWdRG8NiSP3rWKULz4uzjd-UP  (jupiter-prediction, provider bisonfi, status open)
  closes 2026-12-02T21:30:00.000Z

RISK SCORE: 42/100  [MODERATE]
  • No public order book for this market, so depth can't be verified (pool / round-based market).
  • Venue reports only $0 traded on this event in the last 24h.
  • Market program 2sVc…8nY3 is upgradeable by a single key (2SoQ…myt1); the code can change at any time.
  • Outcome token has a permanent delegate (bdGd…qPfj) that can move or burn anyone's tokens. Normal for auto-settling markets, but it is full issuer control.

Resolution & oracle — risk 15/100 (weight 0.35)
     Resolution source is an on-chain price oracle.
     Source link(s): https://data.chain.link/streams/btc-usd
  -  Rules don't say what happens in edge cases (delay, cancellation, ties).

Liquidity & manipulation — risk 50/100 (weight 0.35)
  !  No public order book for this market, so depth can't be verified (pool / round-based market).
  !  Venue reports only $0 traded on this event in the last 24h.

Program & creator (on-chain) — risk 60/100 (weight 0.2)
  !  Market program 2sVc…8nY3 is upgradeable by a single key (2SoQ…myt1); the code can change at any time.
     Program last upgraded 132 days ago.
  -  Market account has only 2 transaction(s) on-chain.
  !  Outcome token has a permanent delegate (bdGd…qPfj) that can move or burn anyone's tokens. Normal for auto-settling markets, but it is full issuer control.
     Outcome token has no freeze authority.
     Mint authority bdGd…qPfj (expected: the market program issues shares).
  -  0 outcome tokens outstanding.

Price vs reality (stub) — risk 0/100 (not scored)
     No live price available.
     Independent reference comparison not implemented yet; not counted in the score.

data fetched 2026-12-02T02:43:11.850Z
```

### Deep, well-specified market: "Fed Decision in December? — 25 bps increase" (Polymarket via Jupiter)

```
MARKET GUARD  25 bps increase
  POLY-3215008  (jupiter-prediction, provider polymarket, status open)
  closes 2026-12-09T23:59:00.000Z

RISK SCORE: 35/100  [MODERATE]
  • This Polymarket-routed market has no Solana accounts to verify; positions depend on an off-chain venue and Jupiter's custody of it.
  • Settlement happens on Polymarket (off Solana); Solana holders rely on Jupiter's bridge of that outcome.

Resolution & oracle — risk 5/100 (weight 0.35)
     Resolution source is an official government / institutional source.
     Source link(s): https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm, https://www.federalreserve.gov/monetarypolicy/openmarket.htm
     Rules spell out 2 edge cases (cancellation, ties, rounding…).
  -  Settlement happens on Polymarket (off Solana); Solana holders rely on Jupiter's bridge of that outcome.

Liquidity & manipulation — risk 10/100 (weight 0.35)
     Tight spread (0.1¢).
     Deep book: $1.81M within 5¢ of the price.
     Moving the price 10¢ would cost roughly $59.3k.

Program & creator (on-chain) — risk 50/100 (weight 0.2)
  !  This Polymarket-routed market has no Solana accounts to verify; positions depend on an off-chain venue and Jupiter's custody of it.

Price vs reality (stub) — risk 0/100 (not scored)
     Market implies 93.3% for "25 bps increase".
     Independent reference comparison not implemented yet; not counted in the score.

data fetched 2026-12-02T02:43:20.525Z
```

### Thin market: Newcastle vs. Manchester United (Polymarket via Jupiter)

```
MARKET GUARD  Newcastle United FC
  POLY-7328039-1  (jupiter-prediction, provider polymarket, status open)
  closes 2026-12-02T20:15:00.000Z

RISK SCORE: 63/100  [ELEVATED]
  • Wide spread: 95.0¢ between best bid and ask.
  • Only $0 of orders within 5¢ of the price; easy to move.
  • Resolves on a "consensus of credible reporting", which leaves room for judgement calls.
  • This Polymarket-routed market has no Solana accounts to verify; positions depend on an off-chain venue and Jupiter's custody of it.

Resolution & oracle — risk 32/100 (weight 0.35)
  -  Rules name a resolution source, but not a machine-verifiable oracle.
     Source link(s): https://www.premierleague.com/
  !  Resolves on a "consensus of credible reporting", which leaves room for judgement calls.
     Rules spell out 6 edge cases (cancellation, ties, rounding…).
  -  Settlement happens on Polymarket (off Solana); Solana holders rely on Jupiter's bridge of that outcome.

Liquidity & manipulation — risk 90/100 (weight 0.35)
  !! Wide spread: 95.0¢ between best bid and ask.
  !! Only $0 of orders within 5¢ of the price; easy to move.

Program & creator (on-chain) — risk 50/100 (weight 0.2)
  !  This Polymarket-routed market has no Solana accounts to verify; positions depend on an off-chain venue and Jupiter's custody of it.

Price vs reality (stub) — risk 0/100 (not scored)
     Market implies 52.5% for "Newcastle United FC".
     Independent reference comparison not implemented yet; not counted in the score.

data fetched 2026-12-02T02:43:21.371Z
```

Notes on these samples: the Forecast round shown was scheduled but not yet trading when captured, so it had no price or volume; its on-chain findings (single-key upgradeable program, permanent delegate on the outcome mint) are real mainnet reads. `fixtures/bisonfi-btc-5m-snapshot.json` is a saved copy of that venue snapshot, clearly labeled `FIXTURE` when used.

## Built during the hackathons

The CoinGecko price check, the long-tail token panel, the crypto tab in the web page, the CoinGecko client and the test suite were started and built on 2026-12-14, during the Superteam × CoinGecko Long Tail hackathon (build window 1–15 Dec 2026). See the commit history.

### Original build (started 2026-12-02)

All code in this repository was written during the hackathon, starting 2026-12-02. Nothing was carried over from earlier projects. Commit history shows the progression.

## Roadmap

- **Price vs reality, beyond crypto:** bookmaker odds for sports, polling for elections; per-round opening price for Up/Down rounds; intraday (wick-aware) volatility from CoinGecko OHLCV.
- **Concentrated-liquidity aware wick cost:** use tick data for Raydium CLMM / Orca Whirlpool / Meteora DLMM instead of the constant-product approximation.
- **Holder & trader concentration:** outcome-token holder distribution (`getTokenLargestAccounts`) and wallet clustering of recent trades.
- **More venues:** DFlow (tokenized Kalshi), Hedgehog, and long-tail creator markets; creator-wallet age and funding-source checks for permissionless markets.
- **Watch mode:** alerts when a market's score jumps (rule change, liquidity pulled, program upgraded).
- **Distribution:** Solana Action / Blink and a browser extension that shows the score next to the trade button; an API for wallets and bots.
- **Calibration:** back-test scores against resolved and disputed markets.

## Disclaimer

Heuristic risk signals, not financial advice. A low score does not mean a market is safe.

## License

[MIT](LICENSE)
