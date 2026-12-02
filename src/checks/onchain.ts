/**
 * Check 3: creator wallet / program anomalies, read straight from Solana mainnet.
 * For Solana-native markets we inspect: the market account's owning program (upgradeable? who holds
 * the upgrade authority? deployed recently?), the outcome token mint (mint/freeze authority,
 * Token-2022 extensions such as permanentDelegate), and the age / activity of the market account.
 */
import type { CheckResult, Finding, MarketSnapshot } from "../types.js";
import { getAccount, getActivity, getProgramInfo, getSlotTime } from "../sources/solanaRpc.js";
import { clamp } from "./resolution.js";

const SQUADS = new Set(["SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf", "SMPLecH534NA9acpos4G6x7uf3LWbCAwZQE9e8ZekMu"]);
const short = (k?: string | null) => (k ? `${k.slice(0, 4)}…${k.slice(-4)}` : "none");
const days = (sec?: number | null) => (sec ? (Date.now() / 1000 - sec) / 86400 : undefined);

export async function checkOnchain(m: MarketSnapshot): Promise<CheckResult> {
  const findings: Finding[] = [];
  const data: Record<string, unknown> = {};
  if (!m.onchain?.marketPda && !m.onchain?.outcomeMint) {
    return {
      id: "onchain", title: "Program & creator (on-chain)", risk: 50, weight: 0.2, data,
      findings: [{ severity: "medium", text: `This ${m.provider === "polymarket" ? "Polymarket-routed" : m.provider} market has no Solana accounts to verify; positions depend on an off-chain venue and Jupiter's custody of it.` }],
    };
  }
  let risk = 15;
  try {
    if (m.onchain.marketPda) {
      const acc = await getAccount(m.onchain.marketPda);
      if (!acc) { risk += 40; findings.push({ severity: "high", text: `Market account ${short(m.onchain.marketPda)} does not exist on mainnet.` }); }
      else {
        data.marketProgram = acc.owner;
        const prog = await getProgramInfo(acc.owner);
        data.program = prog;
        if (prog?.upgradeAuthority) {
          const auth = await getAccount(prog.upgradeAuthority);
          const multisig = auth && SQUADS.has(auth.owner);
          data.upgradeAuthorityOwner = auth?.owner ?? null;
          if (multisig) { risk += 5; findings.push({ severity: "low", text: `Market program ${short(acc.owner)} is upgradeable, controlled by a Squads multisig.` }); }
          else { risk += 20; findings.push({ severity: "medium", text: `Market program ${short(acc.owner)} is upgradeable by a single key (${short(prog.upgradeAuthority)}); the code can change at any time.` }); }
          if (prog.lastDeploySlot) {
            const t = await getSlotTime(prog.lastDeploySlot);
            const d = days(t);
            data.lastDeployDaysAgo = d !== undefined ? +d.toFixed(1) : null;
            if (d !== undefined && d < 7) { risk += 15; findings.push({ severity: "medium", text: `Program code was upgraded ${d.toFixed(1)} days ago.` }); }
            else if (d !== undefined) findings.push({ severity: "info", text: `Program last upgraded ${d.toFixed(0)} days ago.` });
          }
        } else if (prog) findings.push({ severity: "info", text: `Market program ${short(acc.owner)} is immutable (no upgrade authority).` });

        const act = await getActivity(m.onchain.marketPda, 1);
        const age = days(act.oldest);
        Object.assign(data, { marketTxSample: act.count, marketAgeDays: age !== undefined ? +age.toFixed(2) : null });
        if (act.count <= 2) { risk += 10; findings.push({ severity: "low", text: `Market account has only ${act.count} transaction(s) on-chain.` }); }
        else findings.push({ severity: "info", text: `Market account: ${act.count}${act.complete ? "" : "+"} transactions, first seen ${age !== undefined ? age.toFixed(1) + " days ago" : "unknown"}.` });
      }
    }
    if (m.onchain.outcomeMint) {
      const mint = await getAccount(m.onchain.outcomeMint);
      const info = mint?.data?.parsed?.info;
      if (!info) { risk += 30; findings.push({ severity: "high", text: `Outcome token ${short(m.onchain.outcomeMint)} could not be read on-chain.` }); }
      else {
        const ext: any[] = info.extensions || [];
        const pd = ext.find((e) => e.extension === "permanentDelegate")?.state?.delegate;
        Object.assign(data, { mintAuthority: info.mintAuthority, freezeAuthority: info.freezeAuthority, permanentDelegate: pd ?? null, supply: info.supply, decimals: info.decimals, tokenName: ext.find((e) => e.extension === "tokenMetadata")?.state?.name });
        if (pd) { risk += 15; findings.push({ severity: "medium", text: `Outcome token has a permanent delegate (${short(pd)}) that can move or burn anyone's tokens. Normal for auto-settling markets, but it is full issuer control.` }); }
        if (info.freezeAuthority) { risk += 10; findings.push({ severity: "medium", text: `Outcome token can be frozen by ${short(info.freezeAuthority)}.` }); }
        else findings.push({ severity: "info", text: "Outcome token has no freeze authority." });
        if (info.mintAuthority) findings.push({ severity: "info", text: `Mint authority ${short(info.mintAuthority)} (expected: the market program issues shares).` });
        const supply = Number(info.supply) / 10 ** (info.decimals || 0);
        findings.push({ severity: supply === 0 ? "low" : "info", text: `${supply.toLocaleString("en-US")} outcome tokens outstanding.` });
      }
    }
  } catch (e: any) {
    findings.push({ severity: "low", text: `Some on-chain reads failed (${e.message.slice(0, 80)}); result is partial.` });
    risk += 10;
  }
  return { id: "onchain", title: "Program & creator (on-chain)", risk: clamp(risk), weight: 0.2, findings, data };
}
