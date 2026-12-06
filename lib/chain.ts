/**
 * lib/chain.ts — direct Solana RPC verification (independent of Coingecko).
 * The audit engine cross-checks CG-reported metadata against the chain itself,
 * which is the core of "grounded": we never take one source's word for it.
 */

import { Connection, PublicKey } from '@solana/web3.js';

const RPC = process.env.SOLANA_RPC_URL ?? 'https://api.mainnet-beta.solana.com';

export interface MintFacts {
  ok: boolean;
  error?: string;
  address: string;
  supplyRaw: string | null;
  decimals: number | null;
  mintAuthority: string | null;      // null = renounced (good)
  freezeAuthority: string | null;    // null = no freeze rug vector (good)
  tokenProgram: string | null;
  fetchedAt: string;
}

/** SPL Token mint account layout: 4 disc + 8 supply + 1 decimals + COption mint + COption freeze (32 each + 4) */
export async function fetchMintFacts(mint: string): Promise<MintFacts> {
  const base: MintFacts = {
    ok: false, error: undefined, address: mint, supplyRaw: null, decimals: null,
    mintAuthority: null, freezeAuthority: null, tokenProgram: null,
    fetchedAt: new Date().toISOString(),
  };
  try {
    const pk = new PublicKey(mint);
    const conn = new Connection(RPC, 'confirmed');
    const info = await conn.getParsedAccountInfo(pk);
    if (!info.value) return { ...base, error: 'mint account not found on mainnet' };
    base.ok = true;
    base.tokenProgram = info.value.owner.toBase58();
    const parsed: any = (info.value.data as any)?.parsed?.info;
    if (parsed) {
      base.supplyRaw = String(parsed.supply ?? '');
      base.decimals = typeof parsed.decimals === 'number' ? parsed.decimals : null;
      base.mintAuthority = parsed.mintAuthority ?? null;
      base.freezeAuthority = parsed.freezeAuthority ?? null;
    }
    return base;
  } catch (e) {
    return { ...base, error: e instanceof Error ? e.message : String(e) };
  }
}

export function isKnownTokenProgram(owner: string | null): boolean {
  const known = new Set([
    'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',  // SPL Token
    'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',  // Token-2022
  ]);
  return owner !== null && known.has(owner);
}
