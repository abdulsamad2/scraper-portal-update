/**
 * Where an internet address is: its country, city and whose connection it is.
 * Asked from ipwho.is (free, no key), once a day per address and remembered in this process.
 * Never throws: a page must not fail because a lookup did.
 * shortcut: the address is sent to an outside service, upgrade to a local database (MaxMind) if it must stay in-house.
 */
export interface Place { country: string; code: string; city: string; isp: string }

/** False for addresses that say nothing about where a machine is: this server itself, or a private network. */
export function isPublicIp(ip: string | null | undefined): ip is string {
  const a = (ip ?? '').trim().toLowerCase().replace(/^::ffff:/, '');
  if (!a || a === 'unknown' || a === '::1' || a === '::') return false;
  if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a)) return false;
  if (/^(f[cd][0-9a-f]{2}|fe80):/.test(a)) return false;
  return /^[0-9a-f.:]+$/.test(a) && /[.:]/.test(a);
}

const DAY = 86_400_000, RETRY = 10 * 60_000;
const seen = new Map<string, { until: number; place: Place | null }>();

export async function placeOf(ip: string, fetcher: typeof fetch = fetch): Promise<Place | null> {
  if (!isPublicIp(ip)) return null;
  const hit = seen.get(ip);
  if (hit && hit.until > Date.now()) return hit.place;
  let place: Place | null = null;
  try {
    const r = await fetcher(`https://ipwho.is/${encodeURIComponent(ip)}?fields=success,country,country_code,city,connection`, { cache: 'no-store', signal: AbortSignal.timeout(4000) });
    const j = await r.json();
    if (j?.success && j.country) place = { country: String(j.country), code: String(j.country_code ?? ''), city: String(j.city ?? ''), isp: String(j.connection?.isp ?? j.connection?.org ?? '') };
  } catch { /* shown as "not known" and tried again later */ }
  if (seen.size > 500) seen.clear();
  seen.set(ip, { until: Date.now() + (place ? DAY : RETRY), place });
  return place;
}
