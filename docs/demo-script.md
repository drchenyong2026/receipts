# Receipts — demo video script (target ≤ 2:50)

Recording plan: screen capture at 1440×900+, dark theme, terminal 16pt+.
No music under speech; light lo-fi only in the first/last 5s. Captions ON.
One continuous demo in localhost (later the Vercel URL), no cuts inside demo beats.

| time | shot | narration (verbatim) |
|---|---|---|
| 0:00–0:12 | Full-screen quote card: an LLM answer confidently describing a fake token's "renounced mint authority" | "AI agents are now recommending tokens. And they are confidently, fluently… wrong. There is no receipt for what they say." |
| 0:12–0:28 | Fast montage: Coingecko page, DexScreener, Solscan, RPC docs — 4 tabs flurried | "Auditing a long-tail Solana token by hand is thirty minutes of digging: market data here, pools there, mint authority on the chain itself. Nobody does it before aping in." |
| 0:28–0:40 | Landing page, type BONK mint, hit Audit | "So I built Receipts: an autonomous agent that audits any Solana token and issues — literally — a receipt." |
| 0:40–1:10 | Results render. Mouse slow-pans down claims. Hover green dots. Click **"open raw source"** on Market cap → new tab lands on real `api.coingecko.com/coins/markets…` JSON → back | "Every number in this report is bound to the exact call that produced it — provider, endpoint, URL, timestamp. Market cap? Click: that's the live Coingecko response, fetched at this second. Nothing is free-floating text." |
| 1:10–1:35 | Click source on "Mint authority renounced" → explorer shows mint is null; click "Deepest DEX pool liquidity" → pools JSON shows Bonk/SOL at \$185k; point at "Top-10 holders 40.77%" and the supply cross-check line | "The agent reads two independent witnesses: Coingecko *and* the chain. Here the chain says supply is 8.79943e13, Coingecko says 8.79943e13 — ratio 1.000. And it pulls *real* liquidity depth, pool age, and top-holder concentration from the Coingecko onchain index, so a 40%-in-top-10 whale cliff shows up as a number, not a vibe. When a check can't be sourced, it renders *n/a* — never a fake zero." |
| 1:35–1:48 | Paste garbage address `1111…1111` → UNVERIFIABLE with honest note | "Hand it a fake address and it refuses to guess: unverifiable, with the exact reason, sourced." |
| 1:48–2:15 | Click **⚓ Anchor via Phantom** → wallet popup → sign → tx confirmation + explorer memo link; then show **Attest** Blink URL (`/api/actions/anchor`) opening as a signable button in wallet | "Now the receipt becomes a fact: its SHA-256 goes into a Solana memo transaction. One tap. And any wallet holder can sign an *attestation* — 'I verified this audit, on this date' — through Solana Actions, on-chain forever." |
| 2:15–2:40 | Terminal: `npm run watch:once` → digest prints `OK unchanged` / `⚠ risk 4→38 flagged: drawdown spike` | "And it keeps working after you close the tab: watch mode is a cron loop that re-audits your list, diffs every report hash, and speaks up only when something actually changed. No model, no vibes — deterministic, re-runnable, sourced." |
| 2:40–2:50 | Repo + live URL + attribution footer | "Receipts. Trust, with receipts. Data by the Coingecko API. Repo's in the description — run it in one command." |

## Recording checklist
- [ ] fresh terminal (dark), `clear` before watch demo
- [ ] `npm run dev` warm (run one audit first so CG responses are cached/warm, except keep one cold for realism — do BONK cold, watch pass warm)
- [ ] Phantom extension connected to devnet for anchor beat (or film Blink hover if wallet funds missing — anchor must show a real tx; if unfunded, cut beat to 8s showing the Actions JSON + attestation link only, say "wallet signs this")
- [ ] capture browser at ≥1440w, hide bookmarks bar, hide Next.js dev indicator (prod `npm run start` or `next build` beforehand — DO NOT run build while dev recording; swap cleanly)
- [ ] export ≤ 3 min, upload to YouTube unlisted, link in submission form
