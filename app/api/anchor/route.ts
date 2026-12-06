import { NextResponse } from 'next/server';
import { anchorOnDevnet } from '../../../lib/anchor';

export const runtime = 'nodejs';

/** Server-side automated anchor. Works when DEVNET_ANCHOR_KEYPAIR env holds a
 *  funded devnet keypair (bs58). Otherwise returns a Blink href so a wallet
 *  holder can anchor the report themselves and pay the (tiny) fee. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const hash = url.searchParams.get('hash') ?? '';
  if (!hash.startsWith('sha256:') || hash.length !== 71) {
    return NextResponse.json({ error: 'bad hash' }, { status: 400 });
  }
  const baseUrl = `${url.protocol}//${url.host}`;
  if (!process.env.DEVNET_ANCHOR_KEYPAIR) {
    return NextResponse.json({ blinkHref: `${baseUrl}/api/actions/anchor?hash=${encodeURIComponent(hash)}&cluster=devnet` });
  }
  try {
    const r = await anchorOnDevnet(hash);
    return NextResponse.json(r);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
