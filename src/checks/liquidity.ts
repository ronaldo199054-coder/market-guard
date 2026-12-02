/** Check 2: thin liquidity / manipulation risk, from the venue's order book and volume. */
import type { CheckResult, Finding, MarketSnapshot } from "../types.js";
import { clamp } from "./resolution.js";

const usd = (n: number) => `$${n >= 1e6 ? (n / 1e6).toFixed(2) + "M" : n >= 1e3 ? (n / 1e3).toFixed(1) + "k" : n.toFixed(0)}`;

export function checkLiquidity(m: MarketSnapshot): CheckResult {
  const findings: Finding[] = [];
  let risk = 20;
  const data: Record<string, unknown> = {};

  if (m.yesBid !== undefined && m.yesAsk !== undefined) {
    const spread = m.yesAsk - m.yesBid;
    data.spread = +spread.toFixed(4);
    if (spread > 0.1) { risk += 35; findings.push({ severity: "high", text: `Wide spread: ${(spread * 100).toFixed(1)}¢ between best bid and ask.` }); }
    else if (spread > 0.03) { risk += 15; findings.push({ severity: "medium", text: `Spread of ${(spread * 100).toFixed(1)}¢ is wider than a healthy market.` }); }
    else findings.push({ severity: "info", text: `Tight spread (${(spread * 100).toFixed(1)}¢).` });
  }

  const ob = m.orderbook;
  const mid = m.yesPrice;
  if (ob && mid !== undefined && (ob.yesBids.length || ob.noBids.length)) {
    // A NO bid at price p is a YES ask at 1-p.
    const yesAsks = ob.noBids.map(([p, q]) => [1 - p, q] as [number, number]);
    const within = (rows: [number, number][], lo: number, hi: number) =>
      rows.filter(([p]) => p >= lo && p <= hi).reduce((s, [p, q]) => s + p * q, 0);
    const depth5 = within(ob.yesBids, mid - 0.05, mid) + within(yesAsks, mid, mid + 0.05);
    // cost to push YES up by 10¢ = all YES asks between mid and mid+10¢
    const pushUp = within(yesAsks, mid, mid + 0.1);
    const pushDown = ob.yesBids.filter(([p]) => p >= mid - 0.1 && p <= mid).reduce((s, [p, q]) => s + (1 - p) * q, 0);
    const cheapest = Math.min(pushUp || Infinity, pushDown || Infinity);
    Object.assign(data, { depthWithin5c: Math.round(depth5), costToMoveUp10c: Math.round(pushUp), costToMoveDown10c: Math.round(pushDown) });
    if (depth5 < 1_000) { risk += 35; findings.push({ severity: "high", text: `Only ${usd(depth5)} of orders within 5¢ of the price; easy to move.` }); }
    else if (depth5 < 20_000) { risk += 15; findings.push({ severity: "medium", text: `${usd(depth5)} of orders within 5¢ of the price.` }); }
    else { risk -= 10; findings.push({ severity: "info", text: `Deep book: ${usd(depth5)} within 5¢ of the price.` }); }
    if (Number.isFinite(cheapest)) {
      const sev = cheapest < 2_000 ? "high" : cheapest < 25_000 ? "medium" : "info";
      if (sev === "high") risk += 15;
      findings.push({ severity: sev, text: `Moving the price 10¢ would cost roughly ${usd(cheapest)}.` });
    }
  } else {
    risk += 15;
    findings.push({ severity: "medium", text: "No public order book for this market, so depth can't be verified (pool / round-based market)." });
  }

  if (m.eventVolume24hUsd !== undefined) {
    data.eventVolume24hUsd = Math.round(m.eventVolume24hUsd);
    if (m.eventVolume24hUsd < 1_000) { risk += 15; findings.push({ severity: "medium", text: `Venue reports only ${usd(m.eventVolume24hUsd)} traded on this event in the last 24h.` }); }
    else findings.push({ severity: "info", text: `Event traded ${usd(m.eventVolume24hUsd)} in the last 24h.` });
  }

  if (mid !== undefined && (mid < 0.03 || mid > 0.97)) {
    findings.push({ severity: "low", text: `Price is at an extreme (${(mid * 100).toFixed(1)}%); small trades can still flip the displayed odds of the other side.` });
    risk += 5;
  }
  if (m.closeTime && m.closeTime * 1000 - Date.now() < 3600_000 && m.closeTime * 1000 > Date.now()) {
    findings.push({ severity: "low", text: "Closes within the hour: late-round price moves are common and hard to exit." });
  }

  return { id: "liquidity", title: "Liquidity & manipulation", risk: clamp(risk), weight: 0.35, findings, data };
}
