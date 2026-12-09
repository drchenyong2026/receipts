# 🧾 Receipts — verifiable token due-diligence

**An autonomous agent that audits any Solana token and issues a *receipt*: a report where every number is bound to the API call that produced it, cross-checked between two independent witnesses (Coingecko and the Solana chain itself), and anchorable on-chain.**

**🔎 Live demo: <https://receipts-sepia-iota.vercel.app>** — running right now against real Coingecko Analyst-tier data + Solana mainnet RPC. Try the `BONK` or `USDC` chips.

Built for the [Long Tail hackathon — AI Agents track](https://superteam.fun/earn/hackathon/long-tail) (Coingecko API × Superteam).

## The problem it solves

Crypto agents give confident answers with invented numbers. Long-tail token due-diligence takes 30 minutes of manual digging across Coingecko, DEX explorers and RPC. **Receipts** collapses both: paste a mint address, and within seconds you get a risk-scored audit memo where **every claim is a clickable source** — and the report's SHA-256 can be anchored in a Solana memo transaction, so "I audited this token on day X" becomes a permanent, publicly verifiable fact.

## Try it

**No install needed → [live demo](https://receipts-sepia-iota.vercel.app).** Locally:

```bash
npm install
npm run dev                    # → http://localhost:3000 — paste any SPL mint address
npm run audit:demo -- <MINT>   # headless CLI: grounded report + optional devnet anchor
npm run watch:once             # autonomous cron pass: re-audit watchlist, diff vs last snapshot
```

Without any API keys, the app runs on Coingecko's public endpoints and **honestly reports which checks need a Pro/Analyst key** (see the coverage line) — missing data is never faked.

## What you get

| | | |
|---|---|---|
| ![](docs/shots/01-landing.png) | ![](docs/shots/02-audit-bonk.png) | ![](docs/shots/03-red-state.png) |
| Paste a mint — that's the whole UX | Every claim carries provider, endpoint, raw-URL and fetch timestamp | A non-token address → honest `UNVERIFIABLE`, never a fake score |

The BONK audit above runs at Analyst tier: real mainnet state (mint authority renounced ✓, standard SPL program ✓) cross-checked against Coingecko market + onchain data — deepest pool $185k liquidity, 1,432-day pool age, top-10 holder concentration 40.8%, 30-day max drawdown 43%, and a supply cross-check where the chain (8.799e13) and Coingecko (8.799e13) agree to ratio 1.000. Every line is a live API call; gaps would render as honest `n/a`, never a fabricated zero.

## How Coingecko API is used

Coingecko data is the product's primary witness. The agent calls (per audit, all recorded in the report):

| Endpoint | Feeds |
|---|---|
| `/onchain/networks/solana/tokens/{mint}` (Analyst) | token identity, supply, decimals, categories |
| `/onchain/networks/solana/tokens/{mint}/pools` (Analyst) | liquidity depth, oldest-pool age, venue concentration |
| `/onchain/networks/solana/tokens/{mint}/top_holders` (Analyst) | top-1 / top-10 concentration → whale/cabal rug risk |
| `/search/tokens`, `/coins/list?include_platform=true` (public) | contract → coin resolution (platform map fallback when search misses) |
| `/coins/markets` (public) | listing status, price, market cap, 24h volume |
| `/coins/{id}/ohlc?days=30` (public) | 30-day max drawdown — the classic pump-and-dump footprint |

Data provided by [CoinGecko API](https://www.coingecko.com/en/api). Attribution appears in the UI footer and in every report's `attribution` field, per the [CoinGecko attribution guide](https://brand.coingecko.com/resources/attribution-guide).

## How Solana is used

1. **Independent chain witness (mainnet)**: every audit reads the mint account directly via RPC — supply, decimals, **mint authority**, **freeze authority**, token program. These are the classic rug vectors, read from the chain, not from any API.
2. **Cross-witness check**: on-chain supply/decimals are compared against Coingecko's values. A >5% disagreement flips `xcheck.supply` red — a signal *neither source alone can produce*.
3. **On-chain anchoring**: the report's canonical SHA-256 is written into an SPL Memo transaction (devnet for demos, mainnet possible). Anyone can later prove the exact report existed at that time.
4. **Blinks / Solana Actions**: `GET /api/actions/anchor` implements the [Solana Actions spec](https://docs.solana.com/products/actions) — a report URL becomes a signable "Attest: I verified this audit" button in any Actions-compatible wallet (Phantom, X).

## Design: why it "acts reliably on its own"

The audit engine is **deterministic**, not an LLM loop: pure checks over fetched facts, weighted risk scoring, and a type system that *cannot express* a claim without a source (`Claim.source` is required). Same token + same data ⇒ byte-identical canonical JSON ⇒ same hash. Re-running is always possible; the CLI prints the exact endpoint URL and timestamp for every number.

`agent/watch.ts` closes the autonomy loop: on a cron schedule it re-audits the watchlist, persists each report hash, and **flags only what changed** — verdict downgrades, ≥10-point risk jumps, or data shifts — producing a grounded digest (optionally POSTed to a webhook). No model, no hallucination surface; a run with no changes emits `OK … unchanged` and goes quiet.

## Repo layout

```
lib/cg.ts        Coingecko client (Analyst/pro + public fallback)
lib/chain.ts     Solana RPC mint verification (mainnet)
lib/engine.ts    deterministic audit pipeline & risk scoring
lib/report.ts    report schema + canonical SHA-256 hashing
lib/anchor.ts    memo anchoring + Blinks (Solana Actions)
agent/demo.ts    headless CLI (the "no-UI agent" path)
agent/watch.ts   autonomous watch loop — cron diffs vs last snapshot
app/             landing page + API routes
```

## Env

Copy `.env.example` → `.env`. Everything is optional; with no keys the app degrades transparently. Set `COINGECKO_API_KEY` (Analyst) to unlock pools + holders + onchain token data.

## Roadmap (post-hackathon)

- Telegram/Discord push on top of the watch digest (webhook hook already in place)
- per-auditor reputation: an auditor's historical anchors become their track record
- audit-the-auditor: anyone can re-run `hash(report)` against the on-chain memo
