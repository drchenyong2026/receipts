/**
 * agent/demo.ts — headless CLI demo (the "no-UI agent" submission path).
 *   npm run audit:demo -- <MINT_ADDRESS>
 * Prints a grounded receipt report: every line cites its source, and the
 * report is anchored on devnet Solana.
 */

import { auditToken } from '../lib/engine';
import { reportHash } from '../lib/report';
import { anchorOnDevnet } from '../lib/anchor';

const mint = process.argv[2] ?? 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'; // USDC as sane default

async function main() {
  console.log(`\nReceipts — autonomous token audit\nmint: ${mint}\n`);
  const report = await auditToken(mint);
  const hash = reportHash(report);

  const icon = (r: number) => (r >= 40 ? '🔴' : r >= 15 ? '🟡' : '🟢');
  for (const c of report.claims) {
    const v = typeof c.value === 'number'
      ? (c.value !== 0 && Math.abs(c.value) < 1 ? Number(c.value.toPrecision(4)).toString() : c.value.toLocaleString('en-US', { maximumFractionDigits: 2 }))
      : String(c.value);
    console.log(`${icon(c.risk)} ${c.label}: ${v}`);
    console.log(`   └ ${c.source.provider} ${c.source.endpoint}${c.source.note ? ' · ' + c.source.note : ''}`);
    console.log(`   └ ${c.source.url ?? 'derived'} @ ${c.source.fetchedAt}`);
  }
  console.log(`\nCOVERAGE: ${report.coverage.cgTier} tier · ${report.coverage.endpointsCalled} endpoints (${report.coverage.endpointsFailed} failed)` +
    (report.coverage.proOnlyMissing.length ? ` · pro-only missing: ${report.coverage.proOnlyMissing.join(', ')}` : ''));
  console.log(`VERDICT: ${report.verdict.toUpperCase()} (risk ${report.score}/100)`);
  console.log(`REPORT HASH: ${hash}`);

  if (process.env.ANCHOR !== '0') {
    try {
      const a = await anchorOnDevnet(hash);
      console.log(`ANCHORED ON-CHAIN (${a.cluster}): ${a.explorer}`);
    } catch (e) {
      console.log(`ANCHOR SKIPPED (rpc/airdrop unavailable): ${e instanceof Error ? e.message : e}`);
    }
  }
  console.log(`\n${report.attribution.coingecko} — ${report.attribution.docs}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
