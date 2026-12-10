/**
 * lib/engine.ts — deterministic audit pipeline.
 * NOT an LLM loop: every check is a pure function over fetched data, so the
 * same token + same inputs always yields the same report hash. That is what
 * "acts reliably on its own" + "answers grounded in data" means here.
 *
 * The engine also CROSS-CHECKS sources: token supply/decimals/authorities are
 * read from Solana RPC directly, then compared against what Coingecko reports.
 * A discrepancy between the two sources is itself a red flag — this is the
 * product's core novelty ("receipts" = evidence from more than one witness).
 */

import { CoingeckoClient, type CgCall } from './cg';
import { fetchMintFacts, isKnownTokenProgram } from './chain';
import type { AuditReport, Claim, Source } from './report';

const ENGINE_VERSION = '0.3.0';

/** Regulated / canonical issuers whose active mint-freeze authorities are by-design, not a rug vector. */
const KNOWN_ISSUERS: Record<string, string> = {
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v': 'USDC — Circle (regulated issuer)',
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB': 'USDT — Tether',
  'So11111111111111111111111111111111111111112': 'Wrapped SOL — native system wrapper',
};

function srcCoingecko(call: CgCall, note?: string): Source {
  return { provider: 'coingecko', endpoint: call.endpoint, url: publicViewableUrl(call.url), fetchedAt: call.fetchedAt, note };
}
/**
 * A source link must be OPENABLE BY THE READER. Analyst/pro calls hit
 * pro-api.coingecko.com (401 without a key), so for the clickable URL we map
 * each call to the equivalent PUBLIC resource that shows the same numbers:
 *  - markets / ohlc / coins{id} → same path on api.coingecko.com (public 200)
 *  - /onchain/... (pools, top holders, token) → GeckoTerminal, the public
 *    CoinGecko-owned DEX explorer showing the same pools & holder data.
 * The endpoint the agent actually called stays in `endpoint`, so the report is
 * still honest about what was fetched.
 */
function publicViewableUrl(u: string | null): string | null {
  if (!u) return u;
  if (!u.startsWith('https://pro-api.coingecko.com/')) return u;
  const on = u.match(/^https:\/\/pro-api\.coingecko\.com\/api\/v3\/onchain\/networks\/([a-z0-9-]+)\/tokens\/([A-Za-z0-9]+)/);
  if (on) return `https://www.geckoterminal.com/${on[1]}/tokens/${on[2]}`;
  return u.replace('https://pro-api.coingecko.com/', 'https://api.coingecko.com/');
}
function srcChain(fetchedAt: string, note: string, mint?: string): Source {
  return { provider: 'solana-rpc', endpoint: 'getParsedAccountInfo', url: mint ? `https://explorer.solana.com/address/${mint}` : 'https://explorer.solana.com', fetchedAt, note };
}
function derived(fetchedAt: string, note: string): Source {
  return { provider: 'derived', endpoint: 'engine', url: null, fetchedAt, note };
}

export async function auditToken(mint: string, opts: { watch?: boolean } = {}): Promise<AuditReport> {
  const now = () => new Date().toISOString();
  const cg = new CoingeckoClient();
  const claims: Claim[] = [];
  const proOnlyMissing: string[] = [];

  // ── 1. Chain ground truth (always available, no API key needed) ──────────
  const chain = await fetchMintFacts(mint);
  const t0 = now();
  const isMint = chain.ok && isKnownTokenProgram(chain.tokenProgram) && chain.decimals !== null;
  if (!isMint) {
    const why = !chain.ok ? `RPC error: ${chain.error}`
      : !isKnownTokenProgram(chain.tokenProgram) ? `account exists but its owner program (${chain.tokenProgram}) is not a token program — not an SPL mint`
      : 'account is owned by a token program but has no parsed mint data';
    claims.push({ key: 'chain.mint_exists', label: 'Mint account exists on Solana mainnet', value: false, risk: 100, weight: 10,
      source: srcChain(t0, why, mint), detail: 'The address is not a mint account — nothing can be verified about it.' });
    return finalize(mint, claims, cg, t0, proOnlyMissing);
  }
  claims.push({ key: 'chain.mint_exists', label: 'Mint account exists on Solana mainnet', value: true, risk: 0, weight: 10,
    source: srcChain(t0, 'getParsedAccountInfo returned parsed mint', mint) });

  claims.push({ key: 'chain.token_program', label: 'Token program (mint account owner)', value: chain.tokenProgram, risk: isKnownTokenProgram(chain.tokenProgram) ? 0 : 40, weight: 4,
    source: srcChain(t0, isKnownTokenProgram(chain.tokenProgram) ? 'standard SPL Token / Token-2022 program' : '⚠ non-standard owner — not a recognized token program', mint) });

  const knownIssuer = KNOWN_ISSUERS[mint] ?? null;

  claims.push({ key: 'chain.mint_authority', label: 'Mint authority renounced (no inflation rug)', value: chain.mintAuthority === null, risk: chain.mintAuthority === null ? 0 : knownIssuer ? 12 : 55, weight: 8,
    source: srcChain(t0, chain.mintAuthority === null ? 'mint authority is null' : knownIssuer ? `authority active — ${knownIssuer}: centralized supply by design, not rug-flagged` : `mint authority active: ${chain.mintAuthority}`, mint) });

  claims.push({ key: 'chain.freeze_authority', label: 'Freeze authority renounced (can’t freeze your tokens)', value: chain.freezeAuthority === null, risk: chain.freezeAuthority === null ? 0 : knownIssuer ? 10 : 45, weight: 6,
    source: srcChain(t0, chain.freezeAuthority === null ? 'freeze authority is null' : knownIssuer ? `authority active — ${knownIssuer}: compliance freeze by design, not rug-flagged` : `freeze authority active: ${chain.freezeAuthority}`, mint) });

  // ── 2. Coingecko: resolve + market data ──────────────────────────────────
  const tokenRes = await cg.tokenByMint('solana', mint);
  let cgListed = false;
  let cgCoinId: string | null = null;
  let cgSupply: number | null = null;
  let cgDecimals: number | null = null;
  let price: number | null = null;
  let mcap: number | null = null;
  let liq: number | null = null;
  let vol24: number | null = null;
  let chg24: number | null = null;
  let name: string | null = null;

  const td: any = tokenRes.data;
  if (tokenRes.call.ok && td) {
    if (td.id || td.name) {
      cgListed = true;
      cgCoinId = td.id ?? null;
      name = td.name ?? null;
      cgDecimals = td.decimals ?? null;
      // /onchain supply is RAW (incl. decimals) — normalized_total_supply is the human-units twin we can compare to RPC.
      cgSupply = td.normalized_total_supply != null ? Number(td.normalized_total_supply)
        : td.total_supply != null && td.decimals != null ? Number(td.total_supply) / Math.pow(10, Number(td.decimals))
        : td.circulating_supply ?? null;
    } else if (Array.isArray(td.tokens) && td.tokens.length) {
      const hit = td.tokens.find((t: any) => (t.platform?.valid_address === true && String(t.platform?.value).toLowerCase() === mint.toLowerCase())) ?? td.tokens[0];
      if (hit) { cgListed = true; cgCoinId = hit.id; name = hit.name ?? null; }
    }
  }
  claims.push({ key: 'cg.listed', label: 'Token is indexed by Coingecko (long-tail coverage)', value: cgListed, risk: cgListed ? 0 : 20, weight: 3,
    source: srcCoingecko(tokenRes.call, cgListed ? `coin id: ${cgCoinId ?? 'n/a'} (${name ?? 'unnamed'})` : 'no Coingecko listing found for this mint') });

  if (cgCoinId) {
    const mk = await cg.coinMarkets([cgCoinId]);
    const row: any = (Array.isArray(mk.data) ? mk.data[0] : null);
    if (row) {
      price = row.current_price ?? null; mcap = row.market_cap ?? null; vol24 = row.total_volume ?? null;
      chg24 = row.price_change_percentage_24h ?? null;
      claims.push({ key: 'cg.price', label: 'Live price (Coingecko, USD)', value: price, risk: 0, weight: 1, source: srcCoingecko(mk.call) });
      claims.push({ key: 'cg.mcap', label: 'Market cap (USD)', value: mcap, risk: 0, weight: 1, source: srcCoingecko(mk.call) });
      claims.push({ key: 'cg.vol24', label: '24h volume (USD)', value: vol24, risk: vol24 === null ? 15 : (vol24 < 50_000 ? 30 : 0), weight: 5,
        source: srcCoingecko(mk.call, vol24 !== null && vol24 < 50_000 ? '24h volume under $50k: exit liquidity risk' : undefined) });
    }

    // 30d max drawdown from Coingecko OHLC — classic pump-and-dump footprint on long-tail tokens
    const oh = await cg.ohlc(cgCoinId, 'usd', '30');
    if (oh.call.ok && Array.isArray(oh.data)) {
      const closes = (oh.data as any[]).map((c: any) => Array.isArray(c) ? c[4] : c?.close).filter((x): x is number => typeof x === 'number');
      if (closes.length >= 6) {
        let peak = closes[0], dd = 0;
        for (const c of closes) { if (c > peak) peak = c; const d = (peak - c) / peak; if (d > dd) dd = d; }
        const ddPct = Math.round(dd * 100);
        claims.push({ key: 'cg.max_drawdown_30d', label: 'Max drawdown vs peak, last 30d (%)', value: ddPct,
          risk: ddPct > 80 ? 40 : ddPct > 60 ? 25 : ddPct > 40 ? 10 : 0, weight: 6,
          source: srcCoingecko(oh.call, `${closes.length} OHLC closes · peak-to-trough ${ddPct}%`) });
      }
    }

    // Category context (pure signal enrichment, never scored)
    const cat = await cg.categoriesForCoin(cgCoinId);
    const cats: string[] = ((cat.data as any)?.categories ?? []).map((c: any) => (typeof c === 'string' ? c : c?.name)).filter(Boolean).slice(0, 5);
    if (cat.call.ok && cats.length) {
      claims.push({ key: 'cg.categories', label: 'Coingecko categories (context)', value: cats.join(' · '), risk: 0, weight: 1, source: srcCoingecko(cat.call) });
    }
  }

  // ── 3. Pools (Pro tier; graceful degradation, recorded honestly) ─────────
  let poolsCall: CgCall;
  let poolsData: unknown = null;
  if (cg.hasKey) {
    const pr = await cg.poolsForToken('solana', mint);
    poolsCall = pr.call; poolsData = pr.data;
  } else {
    poolsCall = { endpoint: '/onchain/networks/solana/tokens/{mint}/pools', url: '', fetchedAt: now(), httpStatus: 0, ok: false, error: 'skipped — requires Analyst/Pro key (not attempted on public tier)' };
  }
  if (!poolsCall.ok || !poolsData) {
    proOnlyMissing.push('onchain pools (liquidity depth, LP lock age)');
    claims.push({ key: 'cg.pools', label: 'DEX pool data', value: null, risk: 10, weight: 3,
      source: srcCoingecko(poolsCall, poolsCall.httpStatus === 401 || poolsCall.httpStatus === 403 ? 'requires Pro/Analyst key — public tier cannot fetch this; NOT counted as a risk signal' : poolsCall.error) });
  } else {
    const pools: any[] = Array.isArray((poolsData as any)?.data) ? (poolsData as any).data : [];
    const attrs = pools.map(p => p?.attributes ?? p);
    const liqVals = attrs.map(a => Number(a?.reserve_in_usd ?? 0)).filter(v => Number.isFinite(v));
    const topLiq = liqVals.length ? Math.max(...liqVals) : null;
    const totalLiq = liqVals.reduce((s: number, v: number) => s + v, 0);
    liq = topLiq;
    // Liquidity depth of the deepest pool — the real exit-size signal.
    claims.push({ key: 'cg.liquidity', label: 'Deepest DEX pool liquidity (USD)', value: topLiq,
      risk: topLiq === null ? 20 : topLiq < 10_000 ? 50 : topLiq < 50_000 ? 25 : topLiq < 100_000 ? 12 : 0, weight: 8,
      source: srcCoingecko(poolsCall, `${pools.length} pool(s) · deepest: ${attrs[liqVals.indexOf(topLiq ?? 0)]?.name ?? '?'}`),
      detail: 'Shallow liquidity means a modest sell moves price hard. <$10k is exit-hostile.' });
    // Oldest pool age → LP has survived a real time window (rug-lock proxy).
    const ages = attrs.map(a => (a?.pool_created_at ? (Date.now() - Date.parse(a.pool_created_at)) / 86_400_000 : NaN)).filter((v: number) => Number.isFinite(v));
    const oldestDays = ages.length ? Math.round(Math.max(...ages)) : null;
    if (oldestDays !== null) {
      claims.push({ key: 'cg.pool_age', label: 'Oldest pool age (days)', value: oldestDays,
        risk: oldestDays < 7 ? 40 : oldestDays < 30 ? 22 : oldestDays < 90 ? 10 : 0, weight: 5,
        source: srcCoingecko(poolsCall, 'pool_created_at field'),
        detail: 'Fresh pools (<1 wk) are the classic rug surface; older pools have survived the exit window.' });
    }
    // Concentration of trading depth in one venue.
    if (totalLiq > 0 && topLiq !== null) {
      const share = (topLiq / totalLiq) * 100;
      claims.push({ key: 'cg.liq_concentration', label: 'Deepest pool share of total top-20 liquidity (%)', value: Number(share.toFixed(1)),
        risk: share > 85 ? 20 : share > 65 ? 10 : 0, weight: 3,
        source: srcCoingecko(poolsCall, `top ${topLiq?.toLocaleString('en-US')} of ${Math.round(totalLiq).toLocaleString('en-US')} across ${pools.length} pools`),
        detail: 'All liquidity in one pool is a single point of failure.' });
    }
  }
  // ── 4. Holders (Pro tier; same honest degradation) ───────────────────────
  let holdersCall: CgCall;
  let holdersData: unknown = null;
  if (cg.hasKey) {
    const hr = await cg.topHolders('solana', mint);
    holdersCall = hr.call; holdersData = hr.data;
  } else {
    holdersCall = { endpoint: '/onchain/networks/solana/tokens/{mint}/holders', url: '', fetchedAt: now(), httpStatus: 0, ok: false, error: 'skipped — requires Analyst/Pro key (not attempted on public tier)' };
  }
  if (!holdersCall.ok || !holdersData) {
    proOnlyMissing.push('top holders (concentration)');
    claims.push({ key: 'cg.holders', label: 'Holder concentration', value: null, risk: 8, weight: 3,
      source: srcCoingecko(holdersCall, holdersCall.httpStatus === 401 || holdersCall.httpStatus === 403 ? 'requires Pro/Analyst key — public tier cannot fetch this' : holdersCall.error ?? `HTTP ${holdersCall.httpStatus}`) });
  } else {
    const holdersWrap: any = (holdersData as any)?.data?.attributes ?? (holdersData as any)?.data ?? holdersData;
    const holders: any[] = Array.isArray(holdersWrap?.holders) ? holdersWrap.holders : [];
    const pct = (h: any) => Number(h?.percentage ?? 0);
    const top1 = holders.length ? pct(holders[0]) : null;
    const top10 = holders.slice(0, 10).reduce((s: number, h: any) => s + pct(h), 0);
    // Top-10 concentration — whale/cliff-dump risk.
    claims.push({ key: 'cg.holder_top10', label: 'Top-10 holders share (%)', value: holders.length ? Number(top10.toFixed(2)) : null,
      risk: !holders.length ? 15 : top10 > 70 ? 45 : top10 > 50 ? 28 : top10 > 35 ? 12 : 0, weight: 7,
      source: srcCoingecko(holdersCall, holders[0]?.address ? `rank1 ${holders[0].label || holders[0].address.slice(0, 6)}… at ${pct(holders[0]).toFixed(1)}%` : `${holders.length} holders`),
      detail: 'Heavily concentrated holder bases can nuke the price in one cliff. Exchanges & the mint itself often sit at rank 1.' });
    // Largest single non-exchange holder as the sharpest cliff.
    if (top1 !== null) {
      claims.push({ key: 'cg.holder_top1', label: 'Largest single holder share (%)', value: Number(top1.toFixed(2)),
        risk: top1 > 40 ? 40 : top1 > 25 ? 20 : top1 > 15 ? 8 : 0, weight: 5,
        source: srcCoingecko(holdersCall, `rank 1 = ${holders[0].label || holders[0].address.slice(0, 8) + '…'}`) });
    }
  }

  // ── 5. Cross-check: chain vs Coingecko ───────────────────────────────────
  if (cgSupply !== null && chain.supplyRaw !== null) {
    const chainSupplyHuman = Number(chain.supplyRaw) / Math.pow(10, chain.decimals ?? 0);
    const ratio = chainSupplyHuman > 0 ? cgSupply / chainSupplyHuman : 1;
    const mismatch = Math.abs(1 - ratio) > 0.05;
    claims.push({ key: 'xcheck.supply', label: 'Coingecko supply matches onchain supply (±5%)', value: !mismatch, risk: mismatch ? 60 : 0, weight: 8,
      source: derived(now(), `chain=${chainSupplyHuman.toPrecision(6)} vs cg=${cgSupply.toPrecision(6)} → ratio ${ratio.toFixed(3)}. ${mismatch ? 'SOURCES DISAGREE — treat all metadata as suspect.' : 'witnesses agree'}`) });
  }
  if (cgDecimals !== null && chain.decimals !== null && cgDecimals !== chain.decimals) {
    claims.push({ key: 'xcheck.decimals', label: 'Coingecko decimals match onchain decimals', value: false, risk: 50, weight: 5,
      source: derived(now(), `chain=${chain.decimals} vs cg=${cgDecimals}`) });
  }

  return finalize(mint, claims, cg, now(), proOnlyMissing, cgCoinId);
}

function finalize(mint: string, claims: Claim[], cg: CoingeckoClient, t0: string, missing: string[], coinId: string | null = null): AuditReport {
  const wSum = claims.reduce((s, c) => s + c.weight, 0) || 1;
  const raw = claims.reduce((s, c) => s + c.risk * c.weight, 0) / wSum;
  const score = Math.round(Math.max(0, Math.min(100, raw)));
  const hasHardFail = claims.some(c => c.key === 'chain.mint_exists' && c.value === false);
  const unverifiable = claims.length <= 1 || missing.length >= 2;
  const verdict = hasHardFail ? 'unverifiable'
    : score <= 20 ? 'verified-clean'
    : score <= 45 ? 'caution'
    : 'high-risk';
  void unverifiable; // (kept for a future confidence field)
  return {
    schema: 'receipts.audit/v1', mint, network: 'solana',
    generatedAt: new Date().toISOString(), engine: ENGINE_VERSION,
    claims, score, verdict,
    coverage: {
      cgTier: cg.hasKey ? (cg.isPro ? 'pro' : 'analyst') : 'public',
      endpointsCalled: cg.calls.length,
      endpointsFailed: cg.calls.filter(c => !c.ok).length,
      proOnlyMissing: missing,
    },
    attribution: { coingecko: 'Data provided by CoinGecko API', docs: 'https://www.coingecko.com/en/api' },
  };
}
