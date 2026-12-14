# Long Tail submission: Market Guard × CoinGecko

Draft for the Superteam × CoinGecko "Long Tail" Solana hackathon. Not submitted yet.

- **Deadline:** 2026-12-15 23:59:59 UTC, which is Wed 2026-12-16 07:59 China time (UTC+8). Source: superteam.fun listing API.
- **Recommended track:** Trading & Financial Markets with Coingecko Data
  https://superteam.fun/earn/listing/long-tail-trading-and-financial-markets-with-coingecko-data
- **Rule check:** one project can enter one track only. Every registered builder gets complimentary Analyst API access. That's optional here, because the project runs keyless.

---

## Project name

Market Guard: check the odds against CoinGecko and flag long-tail token risk before you trade a Solana prediction market

## One-line pitch

Paste a prediction market and get a 0–100 risk score. Market Guard checks the odds against CoinGecko's real price and volatility, and checks the long-tail token behind the market on Solana: the pool it settles on, liquidity, FDV, age, same-ticker impostors, and what it would cost to wick the pool to the target.

## Description

Prediction markets on Solana (via Jupiter's Prediction API) now list dozens of crypto price questions, and many of them are about long-tail tokens: "What price will $ANSEM hit in 2026?", CASHCAT, $PONS, Pump.fun, new launches. The rules often say the market settles on **one 1-minute candle of one DEX pool**. Before trading, a user can't easily tell whether the odds make sense, or whether the token and pool behind the market are solid enough for the market to mean anything.

Market Guard is an open-source risk checker (CLI, web page and JSON API) for Solana prediction markets. During Long Tail I added a new, clearly separate CoinGecko feature, built on 2026-12-14:

1. **Price vs market-implied probability.** It parses the question ("BTC above 48,000 on Dec 14", "BTC price in 46–48k", "SOL hits ↑60 in December", "When will BTC hit $100k?") and maps the asset to CoinGecko. It reads spot and 90 days of history from CoinGecko, computes realised volatility, and turns that into a reference probability with a plain lognormal model (terminal, range, and touch probabilities). The market's YES price is compared with that reference, and big gaps are flagged and scored. It also flags touch markets whose target has already been passed, and markets whose resolution pool trades away from CoinGecko's aggregate price.
2. **Long-tail token risk panel.** It pulls the resolution pool out of the rules and resolves it through CoinGecko's on-chain data. It finds the token's SPL mint on Solana and reads FDV, market cap, liquidity, 24h volume, token age and the top Solana pools (PumpSwap, Raydium, Orca, Meteora). It estimates the **cost to wick the resolution pool to the market's target** and compares it with what is traded on the market. It also flags FDV far above liquidity, thin volume, tokens younger than 30 days, and **other Solana tokens using the same ticker**. Every mint links to Solscan and every pool to GeckoTerminal.

Both checks feed into the existing 0–100 score, next to resolution-rule analysis, order-book liquidity and Solana program/mint authority checks. The web page has a new "Crypto & long-tail tokens (CoinGecko)" tab that lists live crypto price markets with long-tail tokens first, plus a "Scan & rank" view.

Real output from live data on 2026-12-14: for "$ANSEM ↑ $0.6", CoinGecko gives ANSEM (The Black Bull, #1205, Solana mint 9cRC…pump) an FDV of $17.6M and $580k of liquidity. The market settles on the ANSEM/SOL PumpSwap pool ($678k liquidity). Wicking that pool to $0.60 would take about $1.64M, far more than the $10.8k traded on the market. Separately, 5 other Solana tokens trade as "ANSEM", 2 of them with more pool liquidity than the real one. For "CASHCAT ↑ 0.30", the market prices YES at 17.0% while the CoinGecko reference gives under 0.1%, which is flagged, and the market settles on a Uniswap v3 pool on Robinhood Chain rather than Solana. For "BTC above $48,000 on Dec 14", the market (32.5%) and the CoinGecko reference (32.1%) agree within half a point, so that check is low risk.

It runs with no API key, using caching, per-host throttling, backoff on HTTP 429 and a stale-cache fallback. A CoinGecko Demo or Pro key can be set in the environment. There are 23 offline tests plus 2 opt-in live tests that make real calls (`MG_LIVE=1 npm test`).

## Role of the CoinGecko API

CoinGecko is the only price and DEX data source for the new feature:

- **Core API:** `/simple/price` (spot, 24h change, market cap), `/coins/{id}/market_chart` (90-day daily closes → realised volatility), `/coins/{id}` (market-cap rank for long-tail classification and `platforms.solana` for the SPL mint), `/search` (maps any asset name or ticker to a coin id).
- **On-chain API (CoinGecko onchain / GeckoTerminal):** `/search/pools` (resolves the exact DEX pool named in a market's rules, and finds same-ticker tokens), `/networks/solana/tokens/{mint}` (FDV, market cap, total liquidity, volume, pump.fun graduation), `/networks/solana/tokens/{mint}/pools` (top pools, token age), `/networks/{net}/pools/{pool}/ohlcv/day` (volatility fallback).
- **Keys:** `COINGECKO_PRO_API_KEY` uses pro-api.coingecko.com with `x-cg-pro-api-key`. `COINGECKO_API_KEY` (Demo) uses `x-cg-demo-api-key`. With no key, the public API and GeckoTerminal are used. Keys are read from the environment only and never committed.

## Use of Solana

- Markets come from Jupiter's Prediction Market API on Solana (Solana-native Jupiter Forecast markets and Polymarket markets routed to Solana wallets).
- Every long-tail asset is resolved to its **SPL token mint on Solana**, and its liquidity is read from Solana DEX pools (PumpSwap, Raydium, Orca, Meteora) through CoinGecko on-chain data. Mints link to Solscan, pools to GeckoTerminal.
- Existing checks read Solana mainnet RPC directly: market PDAs, program upgrade authority, and outcome-token mint/freeze/permanent-delegate authorities (Token-2022).

## Links

- **Repo:** https://github.com/ronaldo199054-coder/market-guard
- **Demo video (YouTube):** `https://youtu.be/PwjL_XF1-5E` (local file: `docs/demo-longtail.mp4`, 2:02)
- **X:** @oniubility

## Built during the hackathon

Market Guard was started on 2026-12-02 for the Solana Perps & Prediction Markets hackathon. The CoinGecko feature described here (the CoinGecko client, the price-vs-probability check, the long-tail token panel, the crypto tab, and the tests) was started and built on 2026-12-14, inside the Long Tail build window (1–15 Dec 2026). The README has a dedicated section, "CoinGecko check (new, Long Tail, Dec 2026)", and the commit history shows the progression.

## Track choice

**Best fit: Trading & Financial Markets.** That track asks for "risk dashboards" and tools that help traders size and manage positions on Solana, and its judging lens is "are the numbers right, and is the risk handled?". Market Guard is a pre-trade risk tool whose new feature checks market odds against CoinGecko prices and quantifies long-tail token and pool risk.

Second choice: Analytics, Data & Media. It's less suitable because its lens is shareable insight and data stories rather than pre-trade risk.

The other three tracks are AI Agents, Consumer Apps, and Seeker Mobile Apps, all "with Coingecko Data". They fit less well.

All five tracks were read from the superteam.fun listing pages and listing API on 2026-12-14. The hackathon landing page renders its track list with JavaScript, so it could not be read directly.
