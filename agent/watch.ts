/**
 * agent/watch.ts — the autonomous head of Receipts.
 * A cron-runnable watch loop: re-audits a watchlist, diffs against the last
 * persisted snapshot, and emits a grounded brief only when something CHANGED.
 * Deterministic: no LLM in the loop. Same inputs → same digest → same hashes.
 *
 *   npm run watch:once            single pass (cron-friendly)
 *   npm run watch:loop -- 1800    keep running, 30-min interval
 *
 * Watchlist: WATCHLIST env (comma-separated mints) or ./watchlist.json
 * State:     .state/watch.json    (last report hash + risk per mint)
 * Digest:    prints to stdout; optional WATCH_HOOK url receives JSON POST.
 */
import { auditToken } from '../lib/engine';
import { reportHash, contentHash } from '../lib/report';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

interface Snap { hash: string; chash: string; risk: number; verdict: string; ts: string; price: number | null; drawdown: number | null; vals?: Record<string, string | number | boolean | null> }
type State = Record<string, Snap>;

const STATE_DIR = `${process.cwd()}/.state`;
const STATE_FILE = `${STATE_DIR}/watch.json`;

function loadState(): State {
  try { return existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, 'utf8')) : {}; } catch { return {}; }
}
function saveState(s: State) {
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify(s, null, 2));
}

function loadMints(): string[] {
  if (process.env.WATCHLIST) return process.env.WATCHLIST.split(',').map(s => s.trim()).filter(Boolean);
  const p = `${process.cwd()}/watchlist.json`;
  if (existsSync(p)) { try { const j = JSON.parse(readFileSync(p, 'utf8')); return Array.isArray(j) ? j : j.mints ?? []; } catch { /* fallthrough */ } }
  return [
    'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
    'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', // BONK
  ];
}

async function pass(): Promise<number> {
  const mints = loadMints();
  const state = loadState();
  const lines: string[] = [];
  let flagged = 0;

  for (const mint of mints) {
    const rep = await auditToken(mint);
    const hash = reportHash(rep);
    const price = rep.claims.find(c => c.key === 'cg.price')?.value ?? null;
    const dd = rep.claims.find(c => c.key === 'cg.max_drawdown_30d')?.value ?? null;
    const prev = state[mint];
    const cur: Snap = { hash, chash: contentHash(rep), risk: rep.score, verdict: rep.verdict, ts: rep.generatedAt, price: typeof price === 'number' ? price : null, drawdown: typeof dd === 'number' ? dd : null, vals: Object.fromEntries(rep.claims.map(c => [c.key, c.value])) };

    const deltaRisk = prev ? cur.risk - prev.risk : null;
    // Compare CONTENT hashes — report hashes embed fetch timestamps and differ on every run.
    const hashChanged = prev ? prev.chash !== cur.chash : true;
    const changed = !prev || hashChanged;
    const escalated = deltaRisk !== null && deltaRisk >= 10;
    const verdictWorse = prev && prev.verdict !== cur.verdict &&
      (cur.verdict === 'high-risk' || (cur.verdict === 'caution' && prev.verdict === 'verified-clean'));

    if (!prev) {
      lines.push(`NEW  ${mint.slice(0, 10)}… → ${cur.verdict} (risk ${cur.risk}) hash ${cur.hash.slice(7, 19)}`);
    } else if (!hashChanged) {
      lines.push(`OK   ${mint.slice(0, 10)}… unchanged (risk ${cur.risk}, ${cur.verdict})`);
    } else {
      flagged++;
      const why: string[] = [];
      if (escalated || verdictWorse) why.push(`risk ${prev.risk}→${cur.risk}${verdictWorse ? ` verdict ${prev.verdict}→${cur.verdict}` : ''}`);
      else {
        const diffs: string[] = [];
        for (const [k, v] of Object.entries(cur.vals ?? {})) {
          const p = prev.vals?.[k];
          if (p !== undefined && p !== v) diffs.push(`${k} ${p}→${v}`);
        }
        for (const k of Object.keys(prev.vals ?? {})) if (!(k in (cur.vals ?? {}))) diffs.push(`${k} removed`);
        why.push(diffs.length ? `data moved: ${diffs.slice(0, 4).join(', ')}${diffs.length > 4 ? ` +${diffs.length - 4} more` : ''}` : `structure changed (risk ${prev.risk}→${cur.risk})`);
      }
      const bad = rep.claims.filter(c => c.risk >= 25).map(c => `${c.key}: ${c.value}`).join(' | ');
      lines.push(`⚠️ ${mint.slice(0, 10)}… ${why.join('; ')}${bad ? `\n     flagged: ${bad}` : ''}\n     re-audit: /api/audit/${mint} · hash ${cur.hash.slice(7, 19)}`);
    }
    state[mint] = cur;
  }

  const digest = { ranAt: new Date().toISOString(), engine: 'receipts-watch/0.1.0', flagged, mints: state, log: lines };
  saveState(state);
  console.log(`\n🧾 Receipts watch — ${mints.length} mints, ${flagged} flagged\n` + lines.join('\n'));
  if (process.env.WATCH_HOOK && flagged > 0) {
    try {
      await fetch(process.env.WATCH_HOOK, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(digest), signal: AbortSignal.timeout(8000) });
      console.log(`\n(digest POSTed to WATCH_HOOK)`);
    } catch (e) { console.log(`\n(WATCH_HOOK post failed: ${(e as Error).message})`); }
  }
  return flagged;
}

async function main() {
  const mode = process.argv[2] ?? 'once';
  if (mode === 'loop') {
    const sec = Math.max(300, Number(process.argv[3] ?? 1800));
    const run = async () => { try { await pass(); } catch (e) { console.error('watch pass failed:', (e as Error).message); } };
    await run();
    console.log(`\n[watch loop] next pass in ${sec}s (Ctrl-C to stop)`);
    setInterval(run, sec * 1000);
  } else {
    await pass();
  }
}
main();
