#!/usr/bin/env node
/** Usage: npx tsx src/cli.ts <market id | event id | URL> [--json]
 *         npx tsx src/cli.ts --list [provider]
 *         npx tsx src/cli.ts --fixture fixtures/<file>.json */
import { readFileSync } from "node:fs";
import { scoreMarket, scoreSnapshot } from "./score.js";
import { listEvents } from "./sources/jupiter.js";
import { formatReport } from "./format.js";

async function main() {
  const args = process.argv.slice(2);
  const json = args.includes("--json");
  const rest = args.filter((a) => a !== "--json");
  if (!rest.length || rest[0] === "-h" || rest[0] === "--help") {
    console.log("usage: market-guard <marketId|eventId|url> [--json]\n       market-guard --list [bisonfi|polymarket]\n       market-guard --fixture <file.json>");
    process.exit(rest.length ? 0 : 1);
  }
  if (rest[0] === "--list") {
    for (const e of await listEvents(rest[1])) {
      console.log(`${e.eventId}  ${e.title}`);
      for (const m of e.markets.slice(0, 4)) console.log(`    ${m.marketId}  ${m.title}  [${m.status}]`);
    }
    return;
  }
  const report = rest[0] === "--fixture"
    ? await scoreSnapshot({ ...JSON.parse(readFileSync(rest[1], "utf8")), venue: "FIXTURE (offline sample data)" })
    : await scoreMarket(rest[0]);
  console.log(json ? JSON.stringify(report, null, 2) : formatReport(report));
}

main().catch((e) => { console.error("market-guard:", e.message); process.exit(1); });
