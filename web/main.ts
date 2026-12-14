const $ = (id: string) => document.getElementById(id)!;
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const short = (a: string) => (a && a.length > 12 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a);
const solscan = (a: string, kind = "account") => `<a href="https://solscan.io/${kind}/${esc(a)}" target="_blank" rel="noopener">${esc(short(a))}</a>`;
const usd = (n?: number) => (n == null ? "—" : "$" + Math.round(n).toLocaleString("en-US"));
const pct = (n?: number) => (n == null ? "—" : Math.round(n * 100) + "¢");
const DIM: Record<string, string> = { resolution: "Resolution", liquidity: "Liquidity", onchain: "On-chain control", divergence: "Price vs CoinGecko", longtail: "Long-tail token" };
const money = (n?: number) => (n == null ? "—" : n >= 1e9 ? `$${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(1)}k` : n >= 1 ? `$${n.toFixed(2)}` : `$${n.toPrecision(3)}`);
const prob = (p?: number) => (p == null ? "—" : p < 0.001 ? "<0.1%" : p > 0.999 ? ">99.9%" : (p * 100).toFixed(1) + "%");
const gt = (network: string, pool: string, label: string) => `<a href="https://www.geckoterminal.com/${esc(network)}/pools/${esc(pool)}" target="_blank" rel="noopener">${esc(label)}</a>`;

function coingeckoBlock(r: any) {
  const dv = r.checks.find((c: any) => c.id === "divergence")?.data || {};
  const lt = r.checks.find((c: any) => c.id === "longtail")?.data || {};
  if (!dv.coingeckoId && !lt.coingeckoId && !lt.resolutionPool) return "";
  const parts: string[] = [];
  if (dv.spotUsd != null) {
    const bars = dv.modelProbability != null ? `<div class="vs">
        <div class="vsrow"><span>Market (YES price)</span><div class="bar"><i style="width:${Math.max(1, dv.impliedProbability * 100)}%" class="mk"></i></div><b>${prob(dv.impliedProbability)}</b></div>
        <div class="vsrow"><span>CoinGecko reference</span><div class="bar"><i style="width:${Math.max(1, dv.modelProbability * 100)}%" class="cg"></i></div><b>${prob(dv.modelProbability)}</b></div>
        <div class="muted">Gap ${dv.gapPts} pts · reference = driftless lognormal from spot and ${dv.sigmaSource || "90-day"} volatility, ${(dv.yearsToClose * 365).toFixed(1)} days to close</div></div>` : "";
    parts.push(`<div class="cgspot"><div><span>${esc(dv.symbol || dv.coingeckoId)} spot (CoinGecko)</span><b>${money(dv.spotUsd)}</b></div>
      <div><span>24h</span><b class="${dv.change24hPct >= 0 ? "up" : "down"}">${dv.change24hPct != null ? (dv.change24hPct >= 0 ? "+" : "") + dv.change24hPct.toFixed(1) + "%" : "—"}</b></div>
      <div><span>Volatility</span><b>${dv.sigma ? Math.round(dv.sigma * 100) + "%/yr" : "—"}</b></div>
      <div><span>Target</span><b>${dv.strikes?.length ? dv.strikes.map((s: number) => money(s)).join("–") : "—"}</b></div>
      <div><span>Rank</span><b>${lt.rank ? "#" + lt.rank : "unranked"}</b></div></div>${bars}`);
  }
  const rows: string[] = [];
  if (lt.solanaMint) rows.push(`<tr><td>Solana token</td><td>${solscan(lt.solanaMint, "token")} ${esc(lt.tokenName || "")} ${lt.longTail ? '<span class="tag bad">long tail</span>' : '<span class="tag good">top 100</span>'}</td></tr>`);
  if (lt.fdvUsd != null) rows.push(`<tr><td>FDV · liquidity · 24h vol</td><td>${money(lt.fdvUsd)} · ${money(lt.totalLiquidityUsd)} · ${money(lt.volume24hUsd)}${lt.fdvToLiquidity > 100 ? ` <span class="tag bad">FDV ${lt.fdvToLiquidity}× liquidity</span>` : ""}</td></tr>`);
  if (lt.tokenAgeDays != null) rows.push(`<tr><td>On-chain age</td><td>${lt.tokenAgeDays} days${lt.tokenAgeDays < 30 ? ' <span class="tag bad">new</span>' : ""}</td></tr>`);
  const rp = lt.resolutionPool;
  if (rp) rows.push(`<tr><td>Resolves on</td><td>${gt(rp.network, rp.address, rp.name)} · ${esc(rp.dex || "")} · ${money(rp.liquidityUsd)} liquidity${rp.network !== "solana" ? ` <span class="tag">${esc(rp.network)} chain</span>` : ' <span class="tag good">Solana</span>'}</td></tr>`);
  if (lt.costToReachTargetUsd != null) rows.push(`<tr><td>Cost to wick pool to target</td><td><b>${money(lt.costToReachTargetUsd)}</b> vs ${money(lt.marketVolumeUsd)} traded on this market ${lt.costToReachTargetUsd < lt.marketVolumeUsd ? '<span class="tag bad">cheaper than the market</span>' : '<span class="tag good">costly</span>'}</td></tr>`);
  if (lt.lookalikes?.length) rows.push(`<tr><td>Same-ticker tokens</td><td>${lt.lookalikes.slice(0, 3).map((l: any) => `${solscan(l.address, "token")} ${money(l.liquidityUsd)}`).join(" · ")} <span class="tag bad">impostor risk</span></td></tr>`);
  if (rows.length) parts.push(`<table class="kv">${rows.join("")}</table>`);
  if (lt.topPools?.length) parts.push(`<table class="pools"><tr><th>Top Solana pools</th><th>DEX</th><th>Liquidity</th><th>24h volume</th></tr>${lt.topPools.slice(0, 4).map((p: any) => `<tr><td>${gt("solana", p.address, p.name)}</td><td>${esc(p.dex || "")}</td><td>${money(p.liquidityUsd)}</td><td>${money(p.volume24hUsd)}</td></tr>`).join("")}</table>`);
  return `<div class="card cgcard"><h3><span>CoinGecko check: price vs probability${lt.solanaMint || rp ? " · long-tail token" : ""}</span><span class="muted">read live from CoinGecko API</span></h3>${parts.join("")}</div>`;
}
let provider = "bisonfi";

function when(sec?: number) {
  if (!sec) return "—";
  const d = sec * 1000 - Date.now();
  const abs = Math.abs(d), m = Math.round(abs / 60000);
  const t = m < 90 ? `${m} min` : m < 2880 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} days`;
  return d >= 0 ? `in ${t}` : `${t} ago`;
}

function gauge(score: number, grade: string) {
  const r = 52, c = 2 * Math.PI * r, f = (score / 100) * c;
  return `<svg class="gauge ${grade}" viewBox="0 0 120 120"><circle cx="60" cy="60" r="${r}" class="track"/>
    <circle cx="60" cy="60" r="${r}" class="arc" stroke-dasharray="${f} ${c}" transform="rotate(-90 60 60)"/>
    <text x="60" y="58" class="num">${score}</text><text x="60" y="80" class="lbl">${grade}</text></svg>`;
}

function onchainBlock(r: any) {
  const oc = r.checks.find((c: any) => c.id === "onchain")?.data || {};
  const m = r.market.onchain;
  if (!m?.marketPda && !oc.program) return "";
  const p = oc.program || {};
  const rows = [
    ["Market account", m?.marketPda && solscan(m.marketPda)],
    ["Program", p.programId && solscan(p.programId)],
    ["Upgrade authority", p.upgradeAuthority ? solscan(p.upgradeAuthority) + (oc.upgradeAuthorityOwner === "11111111111111111111111111111111" ? ' <span class="tag bad">single key</span>' : ' <span class="tag">program-owned</span>') : '<span class="tag good">immutable</span>'],
    ["Last upgrade", oc.lastDeployDaysAgo != null ? `${oc.lastDeployDaysAgo} days ago` : ""],
    ["Outcome token", m?.outcomeMint && `${solscan(m.outcomeMint, "token")} ${oc.tokenName ? esc(oc.tokenName) : ""}`],
    ["Mint authority", oc.mintAuthority ? solscan(oc.mintAuthority) : '<span class="tag good">none</span>'],
    ["Freeze authority", oc.freezeAuthority ? solscan(oc.freezeAuthority) + ' <span class="tag bad">can freeze</span>' : '<span class="tag good">none</span>'],
    ["Permanent delegate", oc.permanentDelegate ? solscan(oc.permanentDelegate) + ' <span class="tag bad">can move holders’ tokens</span>' : '<span class="tag good">none</span>'],
  ].filter(([, v]) => v);
  return `<div class="card"><h3><span>What the chain says</span><span class="muted">read live from mainnet</span></h3>
    <table class="kv">${rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join("")}</table></div>`;
}

function render(r: any) {
  const m = r.market;
  const dims = r.checks.filter((c: any) => c.weight > 0);
  const facts = [
    ["YES price", pct(m.yesPrice)],
    ["Spread", m.yesBid != null && m.yesAsk != null ? pct(m.yesAsk - m.yesBid) : "—"],
    ["Volume", usd(m.volumeUsd ?? m.eventVolumeUsd)],
    ["24h volume", usd(m.eventVolume24hUsd)],
    ["Closes", when(m.closeTime)],
  ];
  $("out").innerHTML = `
    <div class="hero card">
      ${gauge(r.score, r.grade)}
      <div class="hero-text">
        <div class="muted">${esc(m.provider === "bisonfi" ? "Solana-native · Jupiter Forecast" : m.provider + " via Jupiter")} · ${esc(m.status)}</div>
        <h2>${esc(m.eventTitle ? m.eventTitle + " — " : "")}${esc(m.marketTitle)}</h2>
        <div class="dims">${dims.map((c: any) => `<div class="dim"><span>${DIM[c.id] || c.title}</span><div class="bar"><i style="width:${c.risk}%" class="${c.risk >= 70 ? "HIGH" : c.risk >= 50 ? "ELEVATED" : c.risk >= 25 ? "MODERATE" : "LOW"}"></i></div><b>${c.risk}</b></div>`).join("")}</div>
      </div>
    </div>
    <div class="facts">${facts.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join("")}</div>
    ${r.summary.length ? `<div class="card why"><h3><span>Why this score</span></h3><ul>${r.summary.map((s: string) => `<li>${esc(s)}</li>`).join("")}</ul></div>` : ""}
    ${coingeckoBlock(r)}
    ${onchainBlock(r)}
    ${r.checks.map((c: any) => `<details class="card"><summary><span>${esc(c.title)}</span><span>${c.weight ? c.risk + "/100" : "not scored"}</span></summary>
      <ul>${c.findings.map((f: any) => `<li class="${f.severity}">${esc(f.text)}</li>`).join("")}</ul></details>`).join("")}
    <details class="card"><summary><span>Resolution rules (as published)</span><span></span></summary><p class="rules">${esc(m.rules)}</p></details>
    <p class="muted">${esc(m.marketId)} · fetched ${esc(m.fetchedAt)} · <a href="?m=${encodeURIComponent(m.marketId)}">link to this check</a></p>`;
}

async function check(market: string) {
  ($("q") as HTMLInputElement).value = market;
  history.replaceState(null, "", `?m=${encodeURIComponent(market)}`);
  $("out").innerHTML = `<div class="card loading">Reading the venue, Solana mainnet and CoinGecko…</div>`;
  $("out").scrollIntoView({ behavior: "smooth" });
  try {
    const r = await fetch(`/api/score?market=${encodeURIComponent(market)}`).then((x) => x.json());
    if (r.error) throw new Error(r.error);
    render(r);
  } catch (e: any) {
    $("out").innerHTML = `<div class="card">Couldn't check that market: ${esc(e.message)}</div>`;
  }
}

async function loadList() {
  $("list").innerHTML = `<p class="muted">Loading live markets…</p>`;
  try {
    const evs = await fetch(`/api/list?provider=${provider}`).then((r) => r.json());
    const seen = new Set<string>();
    const chips = evs.flatMap((e: any) => {
      const open = (e.markets || []).filter((m: any) => m.status === "open");
      const m = open.find((x: any) => /^up$/i.test(x.title)) || open[0];
      if (!m) return [];
      const key = provider === "bisonfi" ? e.title : e.eventId;
      if (seen.has(key)) return [];
      seen.add(key);
      const label = provider === "crypto" ? `${e.longTail ? '<span class="tag bad">long tail</span> ' : ""}${esc(e.title)} · <b>${esc(m.title)}</b>` : provider === "bisonfi" ? `${esc(e.title)} · <b>${esc(m.title)}</b> <span class="muted">closes ${when(m.closeTime)}</span>` : `${esc(e.title)}${m.title && m.title !== e.title ? ` · <b>${esc(m.title)}</b>` : ""}`;
      return [`<button data-id="${esc(m.marketId)}">${label}</button>`];
    });
    $("list").innerHTML = `<div class="chips"><span class="muted">Live now: </span>${chips.join("") || '<span class="muted">No open markets right now.</span>'}</div>`;
    $("list").querySelectorAll("button[data-id]").forEach((b) => b.addEventListener("click", () => check((b as HTMLElement).dataset.id!)));
  } catch { $("list").innerHTML = `<p class="muted">Couldn't load live markets.</p>`; }
}

async function scan() {
  $("out").innerHTML = `<div class="card loading">Scoring live ${provider === "bisonfi" ? "Solana-native" : provider === "crypto" ? "crypto & long-tail token" : "Polymarket"} markets…</div>`;
  const rows = await fetch(`/api/scan?provider=${provider}&n=6`).then((r) => r.json()).catch(() => []);
  $("out").innerHTML = `<div class="card"><h3><span>Live markets, riskiest first</span><span class="muted">${rows.length} checked</span></h3>
    <table class="rank">${rows.map((r: any) => r.error ? "" : `<tr data-id="${esc(r.marketId)}"><td><span class="pill ${r.grade}">${r.score}</span></td>
      <td><b>${esc(r.eventTitle)}</b>${r.marketTitle && r.marketTitle !== r.eventTitle ? ` · ${esc(r.marketTitle)}` : ""}<div class="muted">${esc(r.top)}</div></td></tr>`).join("")}</table></div>`;
  $("out").querySelectorAll("tr[data-id]").forEach((t) => t.addEventListener("click", () => check((t as HTMLElement).dataset.id!)));
}

$("f").addEventListener("submit", (e) => { e.preventDefault(); const v = ($("q") as HTMLInputElement).value.trim(); if (v) check(v); });
document.querySelectorAll(".tabs button[data-p]").forEach((b) => b.addEventListener("click", () => {
  document.querySelectorAll(".tabs button[data-p]").forEach((x) => x.classList.remove("on"));
  b.classList.add("on"); provider = (b as HTMLElement).dataset.p!; loadList();
}));
$("scan").addEventListener("click", scan);
loadList();
const start = new URLSearchParams(location.search).get("m");
if (start) check(start);
