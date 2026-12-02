/** Check 1: resolution ambiguity and oracle / resolution source. Pure text + metadata heuristics. */
import type { CheckResult, Finding, MarketSnapshot } from "../types.js";

const AMBIGUOUS = [
  [/consensus of credible reporting/i, "Resolves on a \"consensus of credible reporting\", which leaves room for judgement calls."],
  [/sole discretion|at (the|its) discretion/i, "Gives someone discretion over the outcome."],
  [/may be (resolved|determined|decided) (by|at)|(resolve|decide)[sd]? (it )?as (it|they) see fit/i, "Leaves the outcome to someone's judgement rather than a fixed rule."],
  [/subjective|interpretation/i, "Mentions interpretation or subjectivity."],
  [/including but not limited to/i, "Open-ended \"including but not limited to\" clause."],
  [/clarification/i, "Refers to later clarifications, so the rules can change."],
] as const;

const ORACLES: [RegExp, string, number][] = [
  [/chainlink|pyth|switchboard/i, "an on-chain price oracle", -25],
  [/\.gov\b|federal reserve|bureau of labor|official (calendar|website|results)/i, "an official government / institutional source", -20],
  [/\bUMA\b|optimistic oracle/i, "UMA's optimistic oracle (dispute-based)", 5],
  [/espn|official league|nba\.com|nfl\.com|fifa/i, "an official sports data source", -10],
];

export function checkResolution(m: MarketSnapshot): CheckResult {
  const rules = `${m.rules}\n${m.rulesSecondary || ""}`.trim();
  const findings: Finding[] = [];
  let risk = 30;

  if (!rules) {
    return { id: "resolution", title: "Resolution & oracle", risk: 90, weight: 0.35,
      findings: [{ severity: "high", text: "The venue publishes no resolution rules for this market." }] };
  }

  const hasSourceClause = /resolution source|resolve[sd]? (based on|according to|using)|according to/i.test(rules);
  const urls = (rules.match(/https?:\/\/[^\s)"']+/g) || []).map((u) => u.replace(/[.,;]+$/, ""));
  const oracle = ORACLES.find(([re]) => re.test(rules));
  if (oracle) {
    risk += oracle[2];
    findings.push({ severity: oracle[2] > 0 ? "medium" : "info", text: `Resolution source is ${oracle[1]}.` });
  } else if (hasSourceClause || urls.length) {
    risk -= 5;
    findings.push({ severity: "low", text: "Rules name a resolution source, but not a machine-verifiable oracle." });
  } else {
    risk += 30;
    findings.push({ severity: "high", text: "Rules do not name a resolution source." });
  }
  if (urls.length) findings.push({ severity: "info", text: `Source link(s): ${[...new Set(urls)].slice(0, 3).join(", ")}` });

  for (const [re, why] of AMBIGUOUS) if (re.test(rules)) { risk += 12; findings.push({ severity: "medium", text: why }); }

  const edgeCases = (rules.match(/\bif\b[^.]{0,160}\b(not|no|cancel|postpon|delay|tie|unclear|rounded|50-50)/gi) || []).length;
  if (edgeCases >= 2) { risk -= 10; findings.push({ severity: "info", text: `Rules spell out ${edgeCases} edge cases (cancellation, ties, rounding…).` }); }
  else if (edgeCases === 0) { risk += 10; findings.push({ severity: "low", text: "Rules don't say what happens in edge cases (delay, cancellation, ties)." }); }

  if (rules.length < 200) { risk += 10; findings.push({ severity: "low", text: `Rules are very short (${rules.length} characters).` }); }

  if (m.provider === "polymarket") {
    findings.push({ severity: "low", text: "Settlement happens on Polymarket (off Solana); Solana holders rely on Jupiter's bridge of that outcome." });
    risk += 5;
  }

  return { id: "resolution", title: "Resolution & oracle", risk: clamp(risk), weight: 0.35, findings,
    data: { rulesLength: rules.length, urls, edgeCases } };
}

export const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));
