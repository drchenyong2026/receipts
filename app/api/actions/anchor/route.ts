import { NextResponse } from 'next/server';
import { buildVerifyTxForSigner } from '../../../../lib/anchor';
import { auditToken } from '../../../../lib/engine';
import { reportHash } from '../../../../lib/report';
import { PublicKey } from '@solana/web3.js';

export const runtime = 'nodejs';

/** Solana Actions (Blinks) — GET returns the action spec, POST/GET-with-account
 *  returns a verify transaction for the signer's wallet to sign & send. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  let hash = url.searchParams.get('hash') ?? '';
  const mint = url.searchParams.get('mint');
  const cluster = url.searchParams.get('cluster') === 'mainnet-beta' ? 'mainnet-beta' as const : 'devnet' as const;
  const account = url.searchParams.get('account');
  const baseUrl = `${url.protocol}//${url.host}`;

  // No hash but a mint given → run a fresh audit and attest its latest report.
  // Makes the bare endpoint a working Blink for any token, not just pasted hashes.
  if (!hash && mint) {
    try {
      const rep = await auditToken(mint);
      hash = reportHash(rep);
    } catch (e) {
      return NextResponse.json({ error: `audit failed: ${e instanceof Error ? e.message : String(e)}` }, { status: 500 });
    }
  }

  if (account) {
    if (!hash.startsWith('sha256:') || hash.length !== 71) return NextResponse.json({ error: 'bad hash' }, { status: 400 });
    let pk: PublicKey;
    try { pk = new PublicKey(account); } catch { return NextResponse.json({ error: 'bad account' }, { status: 400 }); }
    try {
      const tx = await buildVerifyTxForSigner(hash, pk, cluster);
      return NextResponse.json({
        transaction: tx,
        message: `You are attesting: "I verified audit ${hash.slice(0, 20)}… on Solana ${cluster}." This writes a public receipt signed by your wallet.`,
      });
    } catch (e) {
      return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
    }
  }

  return NextResponse.json({
    label: 'Verify this audit receipt',
    icon: `${baseUrl}/icon.svg`,
    actions: [{
      label: `Attest: I verified ${hash.slice(7, 15) || 'report'}`,
      type: 'transaction',
      href: `${baseUrl}/api/actions/anchor?hash=${encodeURIComponent(hash)}&cluster=${cluster}`,
    }],
  }, { headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' } });
}
