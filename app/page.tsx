'use client';
import { useState } from 'react';

type Claim = {
  key: string; label: string; value: string | number | boolean | null;
  risk: number; weight: number; detail?: string;
  source: { provider: string; endpoint: string; url: string | null; fetchedAt: string; note?: string };
};
type Report = {
  mint: string; generatedAt: string; engine: string; claims: Claim[]; score: number; hash: string;
  verdict: string; coverage: { cgTier: string; endpointsCalled: number; endpointsFailed: number; proOnlyMissing: string[] };
  attribution: { coingecko: string; docs: string };
};

const dotClass = (r: number) => (r >= 40 ? 'd-red' : r >= 15 ? 'd-amber' : 'd-green');
const vClass = (v: string) => 'v-' + (v === 'verified-clean' ? 'clean' : v === 'high-risk' ? 'risk' : v);
const fmt = (v: Claim['value']) => {
  if (typeof v === 'number') {
    // sub-1 values (micro-cap prices like $0.0000213): significant digits, never a false "0"
    if (v !== 0 && Math.abs(v) < 1) return Number(v.toPrecision(4)).toString();
    return v.toLocaleString('en-US', { maximumFractionDigits: 2 });
  }
  return typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v ?? 'n/a');
};

export default function Home() {
  const [mint, setMint] = useState('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
  const [rep, setRep] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const [anchor, setAnchor] = useState<{ hash: string; txId?: string; explorer?: string; blink?: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function run(e?: React.FormEvent, forced?: string) {
    e?.preventDefault();
    const target = (forced ?? mint).trim();
    if (forced) setMint(forced);
    setBusy(true); setErr(null); setRep(null); setAnchor(null);
    try {
      const r = await fetch(`/api/audit/${encodeURIComponent(target)}`);
      if (!r.ok) throw new Error((await r.json()).error ?? 'audit failed');
      setRep(await r.json());
    } catch (e2) { setErr(String((e2 as any)?.message ?? e2)); }
    finally { setBusy(false); }
  }

  async function anchorChain() {
    if (!rep) return;
    setErr(null);
    const hash = rep.hash;
    try {
      const w = (window as any).solana;
      if (w?.isPhantom) {
        await w.connect();
        const pub: string = w.publicKey.toBase58();
        const res = await fetch(`/api/actions/anchor?hash=${hash}&cluster=devnet&account=${pub}`);
        const data = await res.json();
        if (data.error) throw new Error(data.error);
        const txBuf = Uint8Array.from(atob(data.transaction), c => c.charCodeAt(0));
        const out = await w.signAndSendTransaction(txBuf);
        const txId = out?.signature ?? out;
        setAnchor({ hash, txId, explorer: `https://explorer.solana.com/tx/${txId}?cluster=devnet` });
      } else {
        // no wallet: automated path needs a funded devnet keypair in env, else fall back to a Blink link
        const res = await fetch(`/api/anchor?hash=${hash}`);
        const d = await res.json();
        if (d.txId) setAnchor({ hash, txId: d.txId, explorer: d.explorer });
        else setAnchor({ hash, blink: d.blinkHref ?? null, txId: undefined });
      }
    } catch (e2) { setErr(String((e2 as any)?.message ?? e2)); }
  }

  return (
    <main className="wrap">
      <header className="brand">
        <h1>🧾 Receipts</h1>
        <span className="tag">autonomous token due-diligence · every number cites its source</span>
      </header>
      <p className="lede">
        Paste a Solana token address. The agent reads <b>Coingecko market &amp; onchain data</b> and
        <b> Solana RPC directly</b>, cross-checks the two witnesses, scores rug risk, and anchors the
        report hash on-chain so anyone can verify the audit was real.
      </p>

      <form className="audit" onSubmit={run}>
        <input value={mint} onChange={e => setMint(e.target.value)} placeholder="SPL mint address (base58)" spellCheck={false} />
        <button className="primary" disabled={busy}>{busy ? <><span className="spin" />auditing…</> : 'Audit'}</button>
      </form>

      {err && <p style={{ color: 'var(--red)' }}>⚠ {err}</p>}

      {!rep && !busy && !err && (
        <>
          <div className="samples">
            <span className="hint">try one:</span>
            {([
              ['USDC', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'],
              ['BONK', 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'],
              ['garbage address', '11111111111111111111111111111111'],
            ] as const).map(([n, a]) => (
              <button key={a} type="button" className="chip" onClick={() => run(undefined, a)}>{n}</button>
            ))}
          </div>
          <section className="trio">
            <div><b>Two witnesses</b><span>Solana RPC and Coingecko must agree. Supply or decimals that disagree flip the report red — a signal neither source alone can produce.</span></div>
            <div><b>No unsourced claims</b><span>The engine's type system requires a Source (provider, endpoint, raw URL, timestamp) on every number. Missing data renders as honest <code>n/a</code>, never a fabricated zero.</span></div>
            <div><b>Receipts, not vibes</b><span>Canonical-SHA256 of the report anchors into a Solana memo; one wallet tap attests "I verified this" on-chain, forever timestamped.</span></div>
          </section>
        </>
      )}

      {rep && (
        <>
          <section className={`verdict ${vClass(rep.verdict)}`}>
            <div className="score">{rep.score}</div>
            <div>
              <div className="label">{rep.verdict}</div>
              <div className="sub">risk score 0–100 · engine v{rep.engine} · {new Date(rep.generatedAt).toLocaleString()}</div>
            </div>
          </section>

          <section className="claims">
            {rep.claims.map(c => (
              <article className="claim" key={c.key}>
                <div className="row1">
                  <span className={`dot ${dotClass(c.risk)}`} />
                  <span className="label">{c.label}</span>
                  <span className="value">{fmt(c.value)}</span>
                </div>
                <div className="src">
                  <span className="pill">{c.source.provider}</span>
                  <code>{c.source.endpoint}</code>
                  {c.source.url && <a href={c.source.url} target="_blank" rel="noreferrer">open raw source ↗</a>}
                  <span>@ {c.source.fetchedAt}</span>
                  {c.source.note && <span>· {c.source.note}</span>}
                </div>
              </article>
            ))}
          </section>

          <section className="anchor">
            <span>Anchor this report hash on Solana:</span>
            <button onClick={anchorChain}>⚓ Anchor via Phantom</button>
            {anchor && (
              <div>
                <div><code>{anchor.hash}</code></div>
                {anchor.txId
                  ? <a className="blink" href={anchor.explorer} target="_blank" rel="noreferrer">✓ on-chain: {String(anchor.txId).slice(0, 16)}…</a>
                  : anchor.blink && <a className="blink" href={anchor.blink}>no wallet → open Blink to sign &amp; pay the fee →</a>}
              </div>
            )}
          </section>

          <p className="coverage">
            coverage: <code>{rep.coverage.cgTier}</code> tier · {rep.coverage.endpointsCalled} Coingecko endpoints called,
            {' '}{rep.coverage.endpointsFailed} unavailable
            {rep.coverage.proOnlyMissing.length ? <> · pro-only: <code>{rep.coverage.proOnlyMissing.join(', ')}</code></> : null}
          </p>
        </>
      )}

      <footer>
        {rep?.attribution?.coingecko ?? 'Data provided by CoinGecko API'} — <a href="https://www.coingecko.com/en/api">coingecko.com/en/api</a>
        {' '}· built for the Long Tail hackathon (AI Agents track) · <a href="/api/actions/anchor?mint=DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263&cluster=devnet">Solana Actions endpoint</a>
      </footer>
    </main>
  );
}
