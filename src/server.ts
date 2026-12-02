/** Tiny HTTP server: JSON API + the built web page (web/dist). Usage: npx tsx src/server.ts */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { scoreMarket } from "./score.js";
import { listEvents } from "./sources/jupiter.js";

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
    if (url.pathname === "/api/list") return send(res, 200, await listEvents(url.searchParams.get("provider") || undefined, 8));
    const path = normalize(url.pathname === "/" ? "/index.html" : url.pathname).replace(/^(\.\.[/\\])+/, "");
    const file = await readFile(join(DIST, path)).catch(() => null);
    if (!file) { res.writeHead(404); return res.end("Not found. Build the page first: npm run web:build"); }
    res.writeHead(200, { "content-type": TYPES[extname(path)] || "application/octet-stream" });
    res.end(file);
  } catch (e: any) {
    send(res, 502, { error: e.message });
  }
}).listen(PORT, () => console.log(`Market Guard on http://localhost:${PORT}`));
