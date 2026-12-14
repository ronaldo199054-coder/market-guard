import type { RiskReport } from "./types.js";
const icon = { high: "!!", medium: "! ", low: "- ", info: "  " } as const;

export function formatReport(r: RiskReport): string {
  const m = r.market;
  const L: string[] = [];
  L.push(`MARKET GUARD  ${m.eventTitle ? m.eventTitle + " / " : ""}${m.marketTitle}`);
  L.push(`  ${m.marketId}  (${m.venue}, provider ${m.provider}, status ${m.status})`);
  if (m.closeTime) L.push(`  closes ${new Date(m.closeTime * 1000).toISOString()}`);
  L.push("");
  L.push(`RISK SCORE: ${r.score}/100  [${r.grade}]`);
  for (const s of r.summary) L.push(`  • ${s}`);
  for (const c of r.checks) {
    L.push("");
    L.push(`${c.title} — risk ${c.risk}/100${c.weight ? ` (weight ${c.weight})` : " (not scored)"}`);
    for (const f of c.findings) L.push(`  ${icon[f.severity]} ${f.text}`);
    const d: any = c.data || {};
    if (c.id === "divergence" && d.modelProbability !== undefined)
      L.push(`     [CoinGecko] spot ${d.spotUsed} · vol ${(d.sigma * 100).toFixed(0)}%/yr · model ${(d.modelProbability * 100).toFixed(1)}% vs market ${(d.impliedProbability * 100).toFixed(1)}%`);
    if (c.id === "longtail" && d.topPools?.length) {
      L.push(`     [CoinGecko on-chain] Solana mint ${d.solanaMint}`);
      for (const p of d.topPools.slice(0, 3)) L.push(`       ${String(p.name).padEnd(22)} ${String(p.dex || "").padEnd(16)} liq $${Math.round(p.liquidityUsd || 0).toLocaleString("en-US")}  vol24h $${Math.round(p.volume24hUsd || 0).toLocaleString("en-US")}`);
    }
  }
  L.push("");
  L.push(`data fetched ${m.fetchedAt}`);
  return L.join("\n");
}
