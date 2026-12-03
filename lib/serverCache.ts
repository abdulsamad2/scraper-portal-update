/**
 * Keep a server-side result for a while and share it. The Order analysis reads thousands of orders and fits two
 * models; doing that once every few minutes, instead of on every page view, makes tab switches and repeat visits
 * instant. Callers asking for the same key while it is being computed share one computation. In memory, per
 * server process: a restart simply computes again.
 */

type Entry = { at: number; value: Promise<unknown> };
const store = new Map<string, Entry>();
const MAX_ENTRIES = 200;

export function cached<T>(key: string, ttlMs: number, compute: () => Promise<T>, now = Date.now()): Promise<T> {
  const hit = store.get(key);
  if (hit && now - hit.at < ttlMs) return hit.value as Promise<T>;
  const value = compute();
  store.set(key, { at: now, value });
  // A failure is not kept: the next caller tries again
  value.catch(() => { if (store.get(key)?.value === value) store.delete(key); });
  if (store.size > MAX_ENTRIES) store.delete(store.keys().next().value!);
  return value;
}

/** Forget one result, so the next call computes it again. A background job uses this to refresh ahead of the pages. */
export function forget(key: string) { store.delete(key); }

/** For tests. */
export function clearCache() { store.clear(); }
