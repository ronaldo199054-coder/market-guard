/** Minimal Solana JSON-RPC client (public mainnet by default; override with SOLANA_RPC_URL). */
import { getJson } from "./http.js";

export const RPC_URL = process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";

let rpcId = 0;
export async function rpc<T = any>(method: string, params: unknown[]): Promise<T> {
  const r = await getJson<any>(RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  });
  if (r.error) throw new Error(`RPC ${method}: ${r.error.message}`);
  return r.result as T;
}

export async function getAccount(pubkey: string) {
  const r = await rpc<any>("getAccountInfo", [pubkey, { encoding: "jsonParsed" }]);
  return r?.value ?? null;
}

/** For a program id: is it upgradeable, and who holds the upgrade authority? */
export async function getProgramInfo(programId: string) {
  const acc = await getAccount(programId);
  if (!acc) return null;
  const info: any = { programId, executable: acc.executable, loader: acc.owner };
  if (acc.owner === "BPFLoaderUpgradeab1e11111111111111111111111" && acc.data?.parsed?.info?.programData) {
    const pdParsed = await getAccount(acc.data.parsed.info.programData);
    const pinfo = pdParsed?.data?.parsed?.info;
    info.programData = acc.data.parsed.info.programData;
    info.upgradeAuthority = pinfo?.authority ?? null;
    info.lastDeploySlot = pinfo?.slot;
  }
  return info;
}

/**
 * Activity / age of an address from its signature history. Public RPC returns at most 1000 per page;
 * we page a few times, so "oldest" is a lower bound for very active addresses.
 */
export async function getActivity(address: string, maxPages = 3) {
  let before: string | undefined;
  let count = 0;
  let newest: number | undefined;
  let oldest: number | undefined;
  let exhausted = false;
  for (let i = 0; i < maxPages; i++) {
    const sigs = await rpc<any[]>("getSignaturesForAddress", [address, { limit: 1000, ...(before ? { before } : {}) }]);
    if (!sigs.length) { exhausted = true; break; }
    count += sigs.length;
    newest ??= sigs[0].blockTime;
    oldest = sigs[sigs.length - 1].blockTime ?? oldest;
    before = sigs[sigs.length - 1].signature;
    if (sigs.length < 1000) { exhausted = true; break; }
  }
  return { count, newest, oldest, complete: exhausted };
}

export async function getSlotTime(slot: number) {
  return rpc<number | null>("getBlockTime", [slot]).catch(() => null);
}
