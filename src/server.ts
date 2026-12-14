/** Tiny HTTP server: JSON API + the built web page (web/dist). Usage: npx tsx src/server.ts */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { scoreMarket } from "./score.js";
import { listCryptoPriceEvents, listEvents } from "./sources/jupiter.js";
import { MAJORS } from "./sources/assets.js";

const PORT = Number(process.env.PORT || 8787);
const DIST = fileURLToPath(new URL("../web/dist/", import.meta.url));
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };

const send = (res: any, code: number, body: unknown) => {
  res.writeHead(code, { "content-type": "application/json", "access-control-allow-origin": "*" });
  res.end(JSON.stringify(body));
};

createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://localhost:${PORT}`);
  try {
    if (url.pathname === "/api/score") {
      const market = url.searchParams.get("market");
      if (!market) return send(res, 400, { error: "missing ?market=" });
      return send(res, 200, await scoreMarket(market));
    }
    if (url.pathname === "/api/scan") {
      // Score the first market of several live events, a few at a time (public RPC is rate-limited).
      const provider = url.searchParams.get("provider") || undefined;
      const n = Math.min(Number(url.searchParams.get("n") || 6), 10);
      const crypto = provider === "crypto";
      const events = crypto ? await listCryptoPriceEvents(n, MAJORS) : await listEvents(provider, n);
      const ids: string[] = events.map((e: any) => e.markets?.find((m: any) => m.status === "open")?.marketId || e.markets?.[0]?.marketId).filter(Boolean);
      const out: any[] = [];
      for (let i = 0; i < ids.length; i += 3) {
        const batch = await Promise.all(ids.slice(i, i + 3).map((id) => scoreMarket(id).then(
          (r) => ({ marketId: id, eventTitle: r.market.eventTitle, marketTitle: r.market.marketTitle, provider: r.market.provider,
            score: r.score, grade: r.grade, top: r.summary[0] || "", dims: r.checks.filter((c) => c.weight > 0).map((c) => ({ id: c.id, risk: c.risk })) }),
          (e) => ({ marketId: id, error: String(e.message || e) }))));
        out.push(...batch);
      }
      out.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
      return send(res, 200, out);
    }
    if (url.pathname === "/api/list") {
      const p = url.searchParams.get("provider") || undefined;
      return send(res, 200, p === "crypto" ? await listCryptoPriceEvents(16, MAJORS) : await listEvents(p, 12));
    }
    const path = normalize(url.pathname === "/" ? "/index.html" : url.pathname).replace(/^(\.\.[/\\])+/, "");
    const file = await readFile(join(DIST, path)).catch(() => null);
    if (!file) { res.writeHead(404); return res.end("Not found. Build the page first: npm run web:build"); }
    res.writeHead(200, { "content-type": TYPES[extname(path)] || "application/octet-stream" });
    res.end(file);
  } catch (e: any) {
    send(res, 502, { error: e.message });
  }
}).listen(PORT, () => console.log(`Market Guard on http://localhost:${PORT}`));
