import { NextResponse } from 'next/server';
import { auditToken } from '../../../../lib/engine';
import { reportHash } from '../../../../lib/report';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ mint: string }> }) {
  const { mint } = await params;
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) {
    return NextResponse.json({ error: 'invalid base58 mint address' }, { status: 400 });
  }
  try {
    const report = await auditToken(mint);
    return NextResponse.json({ ...report, hash: reportHash(report) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
