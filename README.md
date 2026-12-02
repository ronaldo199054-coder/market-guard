# Market Guard

**A risk checker for Solana prediction markets.** Paste a market, get a 0–100 risk score with plain-English reasons before you put money in.

> Built for the [Solana Perps & Prediction Markets hackathon](https://hackathons.solana.com/hackathons/perps-and-prediction-markets).

**Demo video (98 s, narrated):** [YouTube](https://youtu.be/srQHwR7Xs_4) · [docs/demo.mp4](docs/demo.mp4), recorded on live mainnet data, 2026-12-02.

![Market Guard web page: live check of a Jupiter Forecast round](docs/screenshot.png)

The web page lists live Solana-native (Jupiter Forecast) and Polymarket-via-Jupiter markets, scores any one in a few seconds, and can scan and rank several live markets at once (`/api/scan`). Each check links every on-chain account it read to Solscan.

## The problem

Prediction markets on Solana are multiplying: Solana-native rounds (Jupiter Forecast), Polymarket and Kalshi markets routed to Solana wallets, and long-tail markets anyone can create. Before trading, a user has no quick way to answer:

1. **Will this resolve fairly?** Is there a clear resolution source and oracle, or vague wording like "consensus of credible reporting"?
2. **Is the price real?** Is the book deep enough that the odds mean something, or could a few thousand dollars move it?
3. **Who controls the contract?** Can the market program be upgraded by one key? Can the outcome token be frozen, minted, or moved by the issuer?
4. **Does the price match reality?** *(roadmap)*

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
       └─ checks/divergence.ts   price vs reality (stub, not scored yet)
  └─ score.ts               weighted average (resolution 0.35, liquidity 0.35, on-chain 0.2),
                            floored at 70% of the worst dimension so one red flag isn't averaged away
  └─ cli.ts / server.ts     same scoring module behind a CLI and a small web page (web/, Vite)
```

Grades: 0–24 LOW, 25–49 MODERATE, 50–69 ELEVATED, 70–100 HIGH.

**Data source:** [Jupiter Prediction Market API](https://developers.jup.ag/docs/prediction) via its public keyless endpoint `https://lite-api.jup.ag/prediction/v1` (`/events`, `/markets/{id}`, `/orderbook/{id}`). It covers Solana-native Jupiter Forecast markets (`provider=bisonfi`, where each outcome is an SPL Token-2022 mint with an on-chain market PDA) and Polymarket markets that Solana users trade through Jupiter. On-chain reads use public Solana mainnet RPC (`https://api.mainnet-beta.solana.com`, override with `SOLANA_RPC_URL`).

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

# score a market (market id, event id, or a URL containing one)
npx tsx src/cli.ts POLY-3215008
npx tsx src/cli.ts BISON-<marketPda>-UP
npx tsx src/cli.ts POLY-3215008 --json

# offline: score a saved venue snapshot (on-chain checks still read mainnet)
npx tsx src/cli.ts --fixture fixtures/bisonfi-btc-5m-snapshot.json

# web page
npm run web:build && npm start        # http://localhost:8787
# or, for development: `npm start` in one terminal, `npm run web:dev` in another
```

No API keys, no accounts, no secrets.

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

## Built during the hackathon (started 2026-12-02)

All code in this repository was written during the hackathon, starting 2026-12-02. Nothing was carried over from earlier projects. Commit history shows the progression.

## Roadmap

- **Price vs reality:** compare implied probability with independent references (Pyth / Chainlink spot for crypto rounds, bookmaker odds for sports, news signals).
- **Holder & trader concentration:** outcome-token holder distribution (`getTokenLargestAccounts`) and wallet clustering of recent trades.
- **More venues:** DFlow (tokenized Kalshi), Hedgehog, and long-tail creator markets; creator-wallet age and funding-source checks for permissionless markets.
- **Watch mode:** alerts when a market's score jumps (rule change, liquidity pulled, program upgraded).
- **Distribution:** Solana Action / Blink and a browser extension that shows the score next to the trade button; an API for wallets and bots.
- **Calibration:** back-test scores against resolved and disputed markets.

## Disclaimer

Heuristic risk signals, not financial advice. A low score does not mean a market is safe.

## License

[MIT](LICENSE)
