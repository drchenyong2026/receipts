/**
 * lib/report.ts — Receipt report schema.
 * The contract: every claim in a report MUST carry its source. A number without
 * a source cannot enter a report — the type system enforces it.
 */

import { createHash } from 'node:crypto';

export interface Source {
  /** human-readable source name, e.g. "Coingecko /onchain pools" */
  provider: 'coingecko' | 'solana-rpc' | 'derived';
  endpoint: string;
  url: string | null;
  fetchedAt: string;
  note?: string;
}

export interface Claim {
  key: string;
  label: string;
  value: string | number | boolean | null;
  /** 0-100 risk contribution; negative = safety signal */
  risk: number;
  weight: number;
  source: Source;
  detail?: string;
}

export interface AuditReport {
  schema: 'receipts.audit/v1';
  mint: string;
  network: 'solana';
  generatedAt: string;
  /** deterministic engine version — judges can re-run and match the hash */
  engine: string;
  claims: Claim[];
  score: number;          // 0..100 risk score (higher = riskier)
  verdict: 'verified-clean' | 'caution' | 'high-risk' | 'unverifiable';
  coverage: {
    cgTier: 'analyst' | 'pro' | 'public';
    endpointsCalled: number;
    endpointsFailed: number;
    proOnlyMissing: string[];
  };
  attribution: { coingecko: string; docs: string };
}

export function canonicalJson(v: unknown): string {
  return JSON.stringify(sortDeep(v));
}
function sortDeep(v: any): any {
  if (Array.isArray(v)) return v.map(sortDeep);
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.keys(v).sort().map(k => [k, sortDeep(v[k])]));
  }
  return v;
}

export function reportHash(r: AuditReport): string {
  // hash everything except volatile timestamps of generation itself
  const { generatedAt: _g, ...stable } = r;
  return 'sha256:' + createHash('sha256').update(canonicalJson(stable)).digest('hex');
}

/**
 * Content-only fingerprint: verdict, score, and every claim's value/risk —
 * all timestamps (fetchedAt included) deliberately excluded. The anchor hash
 * keeps timestamps (each audit event deserves a unique receipt); a watch diff
 * must ignore them, or every re-run looks like a change.
 */
export function contentHash(r: AuditReport): string {
  const view = {
    mint: r.mint,
    verdict: r.verdict,
    score: r.score,
    claims: [...r.claims]
      .sort((a, b) => a.key.localeCompare(b.key))
      .map(c => ({ k: c.key, v: c.value, risk: c.risk, w: c.weight })),
  };
  return 'sha256:' + createHash('sha256').update(canonicalJson(view)).digest('hex');
}
