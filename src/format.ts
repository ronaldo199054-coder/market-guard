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
  }
  L.push("");
  L.push(`data fetched ${m.fetchedAt}`);
  return L.join("\n");
}
