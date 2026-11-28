/** Reading a listing's state on each marketplace after an upload. Pure: no imports, so the tests can load it. */

/** SeatScouts times carry no zone and are UTC. */
export function utc(v: unknown): Date | null {
  const s = String(v ?? '').trim();
  if (!s) return null;
  const d = new Date(/Z$|[+-]\d\d:?\d\d$/.test(s) ? s : `${s.replace(' ', 'T')}Z`);
  return Number.isFinite(d.getTime()) ? d : null;
}

export type Exchange = { exchange: string; synced_at?: string; last_operation?: string; sync_status?: string; excluded?: boolean; error?: unknown; csv_line?: string };
export type Market = { market: string; state: string; at?: Date | null; lagMin?: number | null; error?: string };

/** One reading of a check: the state of each marketplace for this listing. Pure, for the tests. */
export function readMarkets(kind: 'add' | 'remove', at: Date, exchanges: Exchange[]): Market[] {
  const lag = (d: Date) => Math.round(((d.getTime() - at.getTime()) / 60_000) * 10) / 10;
  return exchanges.map((e) => {
    const synced = utc(e.synced_at);
    if (e.excluded) return { market: e.exchange, state: 'excluded' };
    if (e.error) return { market: e.exchange, state: 'error', error: String(typeof e.error === 'string' ? e.error : JSON.stringify(e.error)).slice(0, 160) };
    // Confirmation older than the build belongs to an earlier version or operation
    const fresh = synced && synced.getTime() >= at.getTime() - 2 * 60_000;
    if (kind === 'add') {
      if (fresh && e.last_operation !== 'delete') return { market: e.exchange, state: 'live', at: synced, lagMin: lag(synced!) };
      if (e.csv_line && !synced) return { market: e.exchange, state: 'feed' };
      return { market: e.exchange, state: 'pending' };
    }
    if (fresh && /delet|remov/i.test(`${e.last_operation} ${e.sync_status}`)) return { market: e.exchange, state: 'removed', at: synced, lagMin: lag(synced!) };
    if (e.csv_line && !synced) return { market: e.exchange, state: 'feed' };
    return { market: e.exchange, state: 'pending' };
  });
}

