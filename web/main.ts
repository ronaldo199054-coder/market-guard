const $ = (id: string) => document.getElementById(id)!;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

async function check(market: string) {
  $("out").innerHTML = `<p class="muted">Reading the venue and Solana mainnet…</p>`;
  const r = await fetch(`/api/score?market=${encodeURIComponent(market)}`).then((x) => x.json());
  if (r.error) { $("out").innerHTML = `<p class="card">Error: ${esc(r.error)}</p>`; return; }
  const m = r.market;
  $("out").innerHTML = `
    <div class="score"><div class="dial ${r.grade}">${r.score}</div>
      <div><strong>${esc(m.eventTitle ? m.eventTitle + " — " : "")}${esc(m.marketTitle)}</strong><br>
      <span class="muted">${esc(m.marketId)} · ${esc(m.provider)} · ${esc(m.status)}</span><br>
      <strong class="${r.grade}" style="border:0">${r.grade} RISK</strong></div></div>
    <ul>${r.summary.map((s: string) => `<li>${esc(s)}</li>`).join("")}</ul>
    ${r.checks.map((c: any) => `<div class="card"><h3><span>${esc(c.title)}</span><span>${c.weight ? c.risk + "/100" : "not scored"}</span></h3>
      <ul>${c.findings.map((f: any) => `<li class="${f.severity}">${esc(f.text)}</li>`).join("")}</ul></div>`).join("")}
    <p class="muted">Fetched ${esc(m.fetchedAt)}</p>`;
}

$("f").addEventListener("submit", (e) => { e.preventDefault(); const v = ($("q") as HTMLInputElement).value.trim(); if (v) check(v); });

Promise.all([fetch("/api/list?provider=bisonfi").then((r) => r.json()), fetch("/api/list?provider=polymarket").then((r) => r.json())])
  .then(([a, b]) => {
    const picks = [...a.slice(0, 2), ...b.slice(0, 2)].map((e: any) => e.markets?.[0]).filter(Boolean);
    $("examples").innerHTML = `<span class="muted">Live examples: </span>` + picks.map((m: any) => `<button data-id="${esc(m.marketId)}">${esc(m.title)} · ${esc(m.marketId.slice(0, 18))}…</button>`).join("");
    $("examples").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => { ($("q") as HTMLInputElement).value = b.dataset.id!; check(b.dataset.id!); }));
  }).catch(() => {});
