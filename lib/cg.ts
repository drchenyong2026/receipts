/**
 * lib/cg.ts — Coingecko API client.
 * Two tiers, graceful degradation:
 *  - Analyst/Pro (env COINGECKO_API_KEY): pro-api.coingecko.com, incl. onchain endpoints
 *  - Public fallback: api.coingecko.com/api/v3 (demo key for common endpoints)
 * Every call records { endpoint, url, fetchedAt, httpStatus } so a report can
 * cite the exact source behind each number.
 */

export interface CgCall {
  endpoint: string;
  url: string;
  fetchedAt: string;
  httpStatus: number;
  ok: boolean;
  error?: string;
}

export interface CgResult<T> {
  data: T | null;
  call: CgCall;
}

const PRO_BASE = 'https://pro-api.coingecko.com/api/v3';
const PUB_BASE = 'https://api.coingecko.com/api/v3';

export class CoingeckoClient {
  private key: string | undefined;
  calls: CgCall[] = [];

  constructor(key = process.env.COINGECKO_API_KEY) {
    this.key = key && key.trim() ? key.trim() : undefined;
  }

  /** Any working key (Analyst `CG-…` keys ride the pro-api host with the pro header). */
  get hasKey(): boolean { return Boolean(this.key); }
  /** Analyst/Pro keys are served from pro-api.coingecko.com regardless of the CG- prefix. */
  get isPro(): boolean { return Boolean(this.key); }

  private async get<T>(path: string, params: Record<string, string> = {}, preferPro = false): Promise<CgResult<T>> {
    const usePro = this.hasKey;                 // keyed tier: everything (incl. markets/ohlc) via pro host
    const base = usePro ? PRO_BASE : PUB_BASE;
    const qs = new URLSearchParams(params);
    const url = `${base}${path}${qs.toString() ? `?${qs}` : ''}`;
    const headers: Record<string, string> = usePro
      ? { 'x-cg-pro-api-key': this.key! }
      : { 'x-cg-demo-api-key': process.env.COINGECKO_DEMO_KEY ?? '' };
    const call: CgCall = { endpoint: path, url, fetchedAt: new Date().toISOString(), httpStatus: 0, ok: false };
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await CoingeckoClient.throttle(this.hasKey ? 150 : 1500);
        const res = await fetch(url, {
          headers,
          signal: AbortSignal.timeout(15_000),
        });
        call.httpStatus = res.status;
        call.ok = res.ok;
        if (res.status === 429 && attempt === 0) continue; // one retry after throttle window
        if (!res.ok) {
          call.error = `HTTP ${res.status}`;
          this.calls.push(call);
          return { data: null, call };
        }
        const data = (await res.json()) as T;
        this.calls.push(call);
        return { data, call };
      } catch (e) {
        call.error = e instanceof Error ? e.message : String(e);
        if (attempt === 1) { this.calls.push(call); return { data: null, call }; }
      }
    }
    this.calls.push(call);
    return { data: null, call };
  }

  /** Serialize + space calls: public demo tier allows ~5-15/min. */
  private static lastCall = 0;
  private static async throttle(ms = 1500) {
    const wait = CoingeckoClient.lastCall + ms - Date.now();
    CoingeckoClient.lastCall = Math.max(Date.now(), CoingeckoClient.lastCall + ms);
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
  }

  /** Resolve a Solana mint to token metadata (keyed: /onchain, normalized flat; else coins/list platform map, disk-cached). */
  async tokenByMint(network: 'solana', address: string): Promise<CgResult<unknown>> {
    if (this.hasKey) {
      const r = await this.get(`/onchain/networks/${network}/tokens/${address}`, {
        localization: 'false', tickers: 'false', market_data: 'true', community_data: 'false', developer_data: 'false',
      }, true);
      if (r.call.ok && (r.data as any)?.data?.attributes) {
        const a = (r.data as any).data.attributes;
        return {
          data: {
            id: a.coingecko_coin_id ?? null,          // canonical coin id (e.g. "bonk") for markets/ohlc
            onchain_id: (r.data as any).data.id ?? null,
            name: a.name ?? null, symbol: a.symbol ?? null, decimals: a.decimals ?? null,
            total_supply: a.total_supply ?? null, normalized_total_supply: a.normalized_total_supply ?? null,
            image: a.image_url ?? null,
          },
          call: r.call,
        };
      }
      if (r.call.ok && r.data) return r;
    }
    return this.resolveViaCoinlist(address);
  }

  /** Public-tier contract→coinId map: /coins/list?include_platform=true cached to disk (12h TTL). */
  private async resolveViaCoinlist(address: string): Promise<CgResult<unknown>> {
    const cachePath = `${process.cwd()}/.cg-coinlist.json`;
    try {
      const { readFileSync, writeFileSync, existsSync } = await import('node:fs');
      let list: Array<{ id: string; symbol?: string; name?: string; platforms?: Record<string, string> }> | null = null;
      if (existsSync(cachePath)) {
        const cached = JSON.parse(readFileSync(cachePath, 'utf8'));
        if (Date.now() - cached.t < 12 * 3600_000) list = cached.list;
      }
      if (!list) {
        const res = await this.get<Array<{ id: string; symbol?: string; name?: string; platforms?: Record<string, string> }>>(
          '/coins/list', { include_platform: 'true' });
        if (!res.call.ok || !Array.isArray(res.data)) return { data: null, call: res.call };
        list = res.data;
        try { writeFileSync(cachePath, JSON.stringify({ t: Date.now(), list })); } catch { /* cache best-effort */ }
      }
      const hit = list!.find(c => c.platforms?.solana?.toLowerCase() === address.toLowerCase());
      return {
        data: hit ? { id: hit.id, name: hit.name, symbol: hit.symbol } : null,
        call: { endpoint: '/coins/list (platform map)', url: `${PUB_BASE}/coins/list?include_platform=true`, fetchedAt: new Date().toISOString(), httpStatus: 200, ok: true },
      };
    } catch (e) {
      const call: CgCall = { endpoint: '/coins/list (platform map)', url: `${PUB_BASE}/coins/list`, fetchedAt: new Date().toISOString(), httpStatus: 0, ok: false, error: String(e) };
      this.calls.push(call);
      return { data: null, call };
    }
  }

  /** Market data for a CG-listed coin id (public tier OK). */
  async coinMarkets(ids: string[], vs = 'usd'): Promise<CgResult<unknown>> {
    return this.get('/coins/markets', { vs_currency: vs, ids: ids.join(','), price_change_percentage: '1h,24h,7d,30d' });
  }

  /** OHLCV for context (public supports /coins/{id}/ohlc on listed coins). */
  async ohlc(coinId: string, vs = 'usd', days = '30'): Promise<CgResult<unknown>> {
    return this.get(`/coins/${coinId}/ohlc`, { vs_currency: vs, days });
  }

  /** Top pools for a token (keyed tier). */
  async poolsForToken(network: 'solana', address: string): Promise<CgResult<unknown>> {
    return this.get(`/onchain/networks/${network}/tokens/${address}/pools`, { page: '1', per_page: '20' }, true);
  }

  /** Top holders for a token (keyed tier; used for concentration signal). */
  async topHolders(network: 'solana', address: string): Promise<CgResult<unknown>> {
    return this.get(`/onchain/networks/${network}/tokens/${address}/top_holders`, { page: '1', per_page: '20' }, true);
  }

  /** AI coin insights / trending for narrative context (public trending works). */
  async trending(): Promise<CgResult<unknown>> {
    return this.get('/search/trending');
  }

  /** Global categories for same-category comparison (public OK when listed). */
  async categoriesForCoin(coinId: string): Promise<CgResult<unknown>> {
    return this.get(`/coins/${coinId}`, { localization: 'false', tickers: 'false', market_data: 'false', community_data: 'false', developer_data: 'false' });
  }
}
