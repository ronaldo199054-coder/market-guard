/**
 * Works out what a prediction market is *about* in price terms: which asset, which question shape
 * (above K at a date, price in a range, touches K before the close, up/down), and where it resolves
 * (an exchange pair, or a specific DEX pool named in the rules).
 */
import type { MarketSnapshot } from "../types.js";

export type QuestionKind = "above" | "below" | "range" | "touch-up" | "touch-down" | "updown" | "fdv-above" | "unknown";

export interface ResolutionFeed {
  kind: "dex-pool" | "cex-pair" | "unknown";
  /** For dex-pool: network slug as CoinGecko/GeckoTerminal know it (solana, eth, base, ...). */
  network?: string;
  /** Pool address as written in the rules (DexScreener lowercases Solana addresses). */
  pool?: string;
  venue?: string; // "PumpSwap", "Binance", "Uniswap" ...
  pair?: string; // "ANSEM/SOL", "PUMP/USDT"
  candle?: string; // "1m"
}

export interface Underlying {
  /** Free-text asset as named by the market ("Bitcoin", "$ANSEM", "Pump.fun"). */
  assetName: string;
  /** CoinGecko coin id when known from our table (else resolved via /search). */
  coingeckoId?: string;
  symbol?: string;
  kind: QuestionKind;
  /** Strike(s) in USD. For range: [lo, hi]. */
  strikes: number[];
  /** Unix seconds when the question is evaluated (market close). */
  evalTime?: number;
  feed: ResolutionFeed;
}

/** Common assets on Jupiter / Polymarket crypto markets -> CoinGecko ids. Anything else goes through /search. */
export const COINGECKO_IDS: Record<string, { id: string; symbol: string }> = {
  bitcoin: { id: "bitcoin", symbol: "BTC" }, btc: { id: "bitcoin", symbol: "BTC" },
  ethereum: { id: "ethereum", symbol: "ETH" }, eth: { id: "ethereum", symbol: "ETH" },
  solana: { id: "solana", symbol: "SOL" }, sol: { id: "solana", symbol: "SOL" },
  xrp: { id: "ripple", symbol: "XRP" },
  hyperliquid: { id: "hyperliquid", symbol: "HYPE" }, hype: { id: "hyperliquid", symbol: "HYPE" },
  dogecoin: { id: "dogecoin", symbol: "DOGE" }, doge: { id: "dogecoin", symbol: "DOGE" },
  bnb: { id: "binancecoin", symbol: "BNB" },
  "pump.fun": { id: "pump-fun", symbol: "PUMP" }, pump: { id: "pump-fun", symbol: "PUMP" },
  zcash: { id: "zcash", symbol: "ZEC" },
  uniswap: { id: "uniswap", symbol: "UNI" },
  chainlink: { id: "chainlink", symbol: "LINK" },
  sui: { id: "sui", symbol: "SUI" },
  avalanche: { id: "avalanche-2", symbol: "AVAX" },
  "world liberty financial": { id: "world-liberty-financial", symbol: "WLFI" },
};

/** Asset names (as markets write them) that are top-100 coins; everything else is treated as long tail when listing. */
export const MAJORS = new Set(["bitcoin", "btc", "ethereum", "eth", "solana", "sol", "xrp", "hyperliquid", "hype", "dogecoin", "doge", "bnb", "zcash", "uniswap", "chainlink", "sui", "avalanche", "pump.fun", "total crypto market cap"]);

/** DexScreener chain slug -> CoinGecko on-chain network id. */
const NETWORKS: Record<string, string> = { solana: "solana", ethereum: "eth", base: "base", bsc: "bsc", arbitrum: "arbitrum", robinhood: "robinhood" };

/** "50,000" / "$0.4" / "1.5k" / "$100M" -> number */
export function parseAmount(s: string): number | undefined {
  const m = s.replace(/,/g, "").match(/\$?\s*(\d+(?:\.\d+)?)\s*([kmbt])?\b/i);
  if (!m) return undefined;
  const mult = { k: 1e3, m: 1e6, b: 1e9, t: 1e12 }[(m[2] || "").toLowerCase() as "k"] || 1;
  return Number(m[1]) * mult;
}

export function parseFeed(rules: string): ResolutionFeed {
  const ds = rules.match(/dexscreener\.com\/([a-z0-9-]+)\/([A-Za-z0-9]{20,})/i);
  const pair = rules.match(/\(([A-Z0-9$.]+\/[A-Z0-9$.]+)\)/)?.[1] || rules.match(/\b([A-Z0-9]{2,10}\/(?:USDT|USDC|USD|SOL|WETH|USDG))\b/)?.[1];
  const venue = rules.match(/\b(PumpSwap|Raydium|Meteora|Orca|Uniswap(?: v\d)?|Binance|Coinbase|Kraken|Bybit|OKX|Pyth|Chainlink)\b/i)?.[1];
  const candle = rules.match(/\b(\d+)[- ]minute candle/i)?.[1];
  if (ds) return { kind: "dex-pool", network: NETWORKS[ds[1].toLowerCase()] || ds[1].toLowerCase(), pool: ds[2], venue, pair, candle: candle ? candle + "m" : undefined };
  if (venue) return { kind: "cex-pair", venue, pair, candle: candle ? candle + "m" : undefined };
  return { kind: "unknown" };
}

function lookup(name: string) {
  const k = name.toLowerCase().replace(/^\$/, "").trim();
  return COINGECKO_IDS[k];
}

/**
 * Returns undefined when the market is not about an asset price (elections, sports, "will X launch a token").
 */
export function detectUnderlying(m: MarketSnapshot): Underlying | undefined {
  const ev = m.eventTitle || "";
  const mt = m.marketTitle || "";
  const evalTime = m.closeTime;
  const feed = parseFeed(`${m.rules}\n${m.rulesSecondary || ""}`);

  // Solana-native Jupiter Forecast rounds: "Bitcoin Up/Down (15m)"
  let x = ev.match(/^(.+?) Up\/Down/i) || ev.match(/^(.+?) Up or Down\b/i);
  if (x) {
    const a = lookup(x[1]);
    return { assetName: x[1], coingeckoId: a?.id, symbol: a?.symbol, kind: "updown", strikes: [], evalTime, feed };
  }
  // "Bitcoin above ___ on December 14?" + market "38,000"
  x = ev.match(/^(.+?) above _+ on /i);
  if (x) {
    const k = parseAmount(mt);
    if (k === undefined) return undefined;
    const a = lookup(x[1]);
    return { assetName: x[1], coingeckoId: a?.id, symbol: a?.symbol, kind: "above", strikes: [k], evalTime, feed };
  }
  // "Bitcoin price on December 14?" + market "46,000-48,000" / "<40,000" / ">56,000"
  x = ev.match(/^(.+?) price on /i);
  if (x) {
    const a = lookup(x[1]);
    const clean = mt.replace(/,/g, "");
    const rng = clean.match(/(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)/);
    const base = { assetName: x[1], coingeckoId: a?.id, symbol: a?.symbol, evalTime, feed };
    if (rng) return { ...base, kind: "range", strikes: [Number(rng[1]), Number(rng[2])] };
    const k = parseAmount(clean);
    if (k === undefined) return undefined;
    if (/^\s*(<|below|under|less)/i.test(clean)) return { ...base, kind: "below", strikes: [k] };
    if (/^\s*(>|above|over|more)/i.test(clean)) return { ...base, kind: "above", strikes: [k] };
    return undefined;
  }
  // "What price will Solana hit in 2026?" + "↑ 60" / "↓ $0.4";  "When will Bitcoin hit $100k?"
  x = ev.match(/^What price will (.+?) hit\b/i) || ev.match(/^When will (.+?) hit (\$?[\d.,]+[kmb]?)/i);
  if (x) {
    const a = lookup(x[1]);
    const target = x[2] ? parseAmount(x[2]) : parseAmount(mt);
    if (target === undefined) return undefined;
    const down = /↓|below|low/i.test(x[2] ? "" : mt);
    return { assetName: x[1], coingeckoId: a?.id, symbol: a?.symbol || x[1].replace(/^\$/, "").toUpperCase(), kind: down ? "touch-down" : "touch-up", strikes: [target], evalTime, feed };
  }
  // "Variational FDV above ___ one day after launch?" — token not launched yet, nothing to price.
  x = ev.match(/^(.+?) FDV above _+/i);
  if (x) {
    const k = parseAmount(mt);
    return { assetName: x[1], kind: "fdv-above", strikes: k ? [k] : [], evalTime, feed };
  }
  return undefined;
}
