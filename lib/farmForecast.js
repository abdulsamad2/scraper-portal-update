/**
 * What happens to capacity NEXT, not just what it is now.
 *
 * A jar lives ~5 hours, so a count of healthy jars says nothing about the cliff 40 minutes
 * away, and "spare" stayed green while events went stale. This projects the pool forward
 * from each jar's own expiry and the measured arrival/retirement rate.
 *
 * Pure (no Mongo) so it can be tested. The jar rules mirror the scraper
 * (playwright/browser-cookies.js#rankJars, #strikeJar) and must track its .env.
 */

// The scraper never hands a jar to a new address once it has been on this many.
export const JAR_MAX_IPS = Math.max(1, Number(process.env.JAR_MAX_IPS) || 8);
// A free jar with less life than this is the scraper's last resort.
export const JAR_MIN_LEFT_MS = Number(process.env.JAR_MIN_LEFT_MS) || 30 * 60_000;

const ms = (d) => +new Date(d);

/**
 * What a jar is doing for us right now, or null when it is not live.
 *   working — leased by a scraper page (leases are renewed every few minutes, so this
 *             means a page is alive and using it)
 *   ready   — free and can be leased to any address
 *   ending  — free but in its last minutes
 *   spent   — free but already on JAR_MAX_IPS addresses: healthy on paper, yet the scraper
 *             will only put it back on an address it has used. Not capacity.
 */
export function jarRole(d, now = Date.now()) {
  if (d.status !== 'healthy' || !d.expiresAt || ms(d.expiresAt) <= now) return null;
  if (d.leaseUntil && ms(d.leaseUntil) > now) return 'working';
  // The farm re-mints a slot under the same _id, so the list only counts for this token.
  const sameToken = d.ipsMint && ms(d.ipsMint) === ms(d.mintedAt);
  if (sameToken && Array.isArray(d.ips) && d.ips.length >= JAR_MAX_IPS) return 'spent';
  return ms(d.expiresAt) - now <= JAR_MIN_LEFT_MS ? 'ending' : 'ready';
}

/**
 * Project usable units forward.
 *
 * `hold` is what we keep if nothing new ever arrives (pure expiry — certain).
 * `expected` adds the last hour's net flow (arrivals minus scraper retirements — a guess).
 *
 * outlook: short    — below need now
 *          falling  — expected to drop below need inside the horizon
 *          depends  — fine only while new units keep arriving
 *          secure   — fine even if nothing new arrives
 */
export function forecast({
  expiries, needed, arrivalLives = [], retiredLastHour = 0,
  now = Date.now(), horizonMin = 300, stepMin = 10,
}) {
  // arrivalLives: the life in minutes of each unit that arrived in the last hour. Per unit,
  // not one average, because machines publish very different lives (43 minutes on one
  // build, 5 hours on another) and a single figure misjudges a mixed pool either way.
  const mintsLastHour = arrivalLives.length;
  const keep = mintsLastHour ? Math.max(0, mintsLastHour - retiredLastHour) / mintsLastHour : 0;
  // Units added by minute m if the last hour repeats: each arrival counts only while alive,
  // so this levels off once the longest-lived one has turned over.
  const added = (m) => keep * arrivalLives.reduce((sum, life) => sum + Math.min(m, life) / 60, 0);
  const settle = Math.round(added(Infinity));
  const sorted = [...arrivalLives].sort((a, b) => a - b);
  const lifeMin = sorted.length ? Math.round(sorted[sorted.length >> 1]) : null;
  const points = [];
  let runwayMin = null;
  let shortInMin = null;
  for (let m = 0; m <= horizonMin; m += stepMin) {
    const hold = expiries.filter((e) => e > now + m * 60_000).length;
    const expected = Math.round(hold + added(m));
    if (runwayMin == null && hold < needed) runwayMin = m;
    if (shortInMin == null && expected < needed) shortInMin = m;
    points.push({ min: m, hold, expected });
  }
  const outlook =
    shortInMin === 0 ? 'short' : shortInMin != null ? 'falling' : runwayMin != null ? 'depends' : 'secure';
  return {
    outlook, runwayMin, shortInMin, horizonMin, needed, mintsLastHour, retiredLastHour, points,
    settle, lifeMin,
    expiringNextHour: expiries.filter((e) => e <= now + 3_600_000).length,
  };
}

const span = (m) => (m < 60 ? `${m} minutes` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`);
const n = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** One sentence for the page and the alert, so both say the same thing. */
export function describeForecast(f, cap) {
  const flow =
    `${n(f.mintsLastHour, 'new unit')} arrived in the last hour` +
    (f.retiredLastHour ? ` and ${f.retiredLastHour} ${f.retiredLastHour === 1 ? 'was' : 'were'} retired after being refused` : '');
  switch (f.outlook) {
    case 'short':
      return `Short right now: ${n(cap.jarsAvailable, 'usable unit')}, ${cap.jarsNeeded} needed. Events fall behind until more arrive. ${flow}.`;
    case 'falling':
      return `Will run short in about ${span(f.shortInMin)}. Units are running out faster than new ones arrive: ${flow}.`;
    case 'depends':
      return `Covered while new units keep arriving: ${flow}, which sustains about ${f.settle} against ${f.needed} needed. If arrivals stop, it runs short in ${span(f.runwayMin)}.`;
    default:
      return `Covered for at least the next ${span(f.horizonMin)}, even if no new units arrive.`;
  }
}

/** Why events are stale, read off the pool. Null when nothing points at a cause. */
export function staleReason(cap) {
  if (cap.jarsAvailable < cap.jarsNeeded) {
    return 'There are not enough usable units to reach every event.';
  }
  // Scrapers take a free unit within seconds, so none idle means they are queueing for
  // units: supply is the limit even when the count meets the estimate.
  if (cap.jarsFree === 0) {
    return `All ${cap.jarsAvailable} usable units are already in use and none are idle, so the scrapers are waiting for units. More units are needed than the estimate of ${cap.jarsNeeded}.`;
  }
  if (cap.jarsInUse < cap.jarsNeeded) {
    return `Only ${cap.jarsInUse} of the ${cap.jarsNeeded} units needed are in use while ${cap.jarsFree} sit idle, so the scrapers are not picking them up. Check that every scraper is running and its addresses are working.`;
  }
  return 'There are enough units and they are in use, so the cause is on the scraper side: look for a stopped scraper or refused addresses.';
}
