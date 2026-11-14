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
 * Play the next few hours forward, ten minutes at a time.
 *
 * Two answers, because they carry different certainty:
 *   hold     — units left if no worker ever produces another one. A fact, read off each
 *              unit's own expiry.
 *   expected — the same, plus what the workers that are alive right now can produce. The
 *              farm replaces a unit shortly before it runs out and fills empty slots first,
 *              at the hourly pace it has actually shown (`mintRate`). A unit on a worker
 *              that has gone quiet is never replaced: one machine cannot fill another's slots.
 *
 * Each is also turned into "how many events stop updating", via `perUnitStale` (how many
 * events one unit keeps inside the stale limit).
 *
 * outlook: short    — below need now
 *          falling  — expected to drop below need inside the horizon
 *          depends  — fine only while workers keep producing
 *          secure   — fine even if nothing new is produced
 */
export function forecast({
  units,                    // [{ exp: ms, alive, life? }] — alive = its worker is producing;
                            // life = minutes a replacement from that worker lasts
  needed, events = 0, perUnitStale = Infinity,
  mintRate = 0,             // units an hour the live workers have shown they can make
  lifeMin = 300,            // how long a newly made unit lasts, where a unit does not say
  emptySlots = 0,           // slots on live workers with nothing in them: a count, or one
                            // life (minutes) per slot
  retiredLastHour = 0,
  now = Date.now(), horizonMin = 300, stepMin = 10,
}) {
  // Units do not all last the same: every one runs out at its own time, and a replacement
  // lasts as long as its own worker's units do (43 minutes on one machine, 5 hours on another).
  const marginMs = (life) => Math.min(30, life / 4) * 60_000; // farm.js#ensureSlot replace-ahead rule
  const staleAt = (count) => Math.max(0, Math.min(events, Math.round(events - count * perUnitStale)));

  let pool = units.map((u) => ({ life: lifeMin, ...u })).sort((a, b) => a.exp - b.exp);
  const empty = Array.isArray(emptySlots) ? [...emptySlots] : Array(emptySlots).fill(lifeMin);
  let credit = 0;
  let lost = 0;
  const points = [];

  for (let m = 0; m <= horizonMin; m += stepMin) {
    const t = now + m * 60_000;
    if (m > 0) {
      empty.push(...pool.filter((u) => u.exp <= t && u.alive).map((u) => u.life));
      pool = pool.filter((u) => u.exp > t);
      // Units the scrapers retire as refused, at the last hour's pace.
      lost += (retiredLastHour * stepMin) / 60;
      for (; lost >= 1 && pool.length; lost--) empty.push(pool.pop().life);
      credit += (mintRate * stepMin) / 60;
      for (; credit >= 1; credit--) {
        // shortcut: the pace is fleet-wide, so a fast worker's spare pace can stand in for a
        // slow one. Split the pace per worker if machines ever differ enough to matter.
        let life = empty.shift();
        if (life == null) {
          const due = pool.findIndex((u) => u.alive && u.exp - marginMs(u.life) <= t);
          if (due === -1) { credit = 0; break; } // nothing to make: an idle worker banks nothing
          life = pool.splice(due, 1)[0].life;
        }
        pool.push({ exp: t + life * 60_000, alive: true, life });
      }
      pool.sort((a, b) => a.exp - b.exp);
    }
    const hold = units.filter((u) => u.exp > t).length;
    // shortcut: an event counts as stale the moment units fall short; really it takes the
    // stale limit (minutes) longer. Shift by that if the chart is ever read to the minute.
    points.push({ min: m, hold, expected: pool.length, staleHold: staleAt(hold), staleExpected: staleAt(pool.length) });
  }

  const first = (test) => { const p = points.find(test); return p ? p.min : null; };
  const shortInMin = first((p) => p.expected < needed);
  const runwayMin = first((p) => p.hold < needed);
  const worst = points.reduce((w, p) => (p.staleExpected > w.staleExpected ? p : w), points[0]);
  return {
    outlook: shortInMin === 0 ? 'short' : shortInMin != null ? 'falling' : runwayMin != null ? 'depends' : 'secure',
    runwayMin, shortInMin, horizonMin, needed, events, mintRate, lifeMin, retiredLastHour, points,
    settle: points[points.length - 1].expected,
    // When events start going stale, and how bad it gets.
    staleInMin: first((p) => p.staleExpected > 0),
    staleIfStopMin: first((p) => p.staleHold > 0),
    allStaleIfStopMin: events > 0 ? first((p) => p.staleHold >= events) : null,
    stalePeak: worst.staleExpected,
    stalePeakMin: worst.min,
    staleBelow: Number.isFinite(perUnitStale) && perUnitStale > 0 ? Math.ceil(events / perUnitStale) : 0,
  };
}

export const span = (m) =>
  m < 60 ? `${m} minutes` : `${Math.floor(m / 60)} hour${m >= 120 ? 's' : ''}${m % 60 ? ` ${m % 60} min` : ''}`;
const n = (count, word) => `${count.toLocaleString()} ${word}${count === 1 ? '' : 's'}`;

/** The one plain sentence the page and the alert both lead with. */
export function describeForecast(f, cap) {
  switch (f.outlook) {
    case 'short':
      return cap.jarsAvailable < cap.jarsNeeded
        ? `Not enough right now: we have ${cap.jarsAvailable} and need ${cap.jarsNeeded}. Some events are updating late until more arrive.`
        : `No safety net right now: we have ${cap.jarsAvailable}, enough for the ${cap.jarsNeeded} needed but not the ${cap.reserve} extra we keep in reserve. One failure and events fall behind.`;
    case 'falling':
      return `We are fine now but will drop below the safe level of ${f.needed} (${cap.jarsNeeded} needed + ${cap.reserve} in reserve) in about ${span(f.shortInMin)}. The workers are not replacing units as fast as they run out.`;
    case 'depends':
      return `All good, as long as the workers keep going. If they all stopped now, trouble would start in about ${span(f.staleIfStopMin ?? f.runwayMin)}.`;
    default:
      return `All good. Even if every worker stopped now, there is enough for at least the next ${span(f.horizonMin)}.`;
  }
}

/** Plain account of when events stop updating, and how many. */
export function describeStale(f) {
  const stop =
    f.staleIfStopMin == null
      ? `Even if every worker stopped now, no event would stop updating in the next ${span(f.horizonMin)}.`
      : f.allStaleIfStopMin === f.staleIfStopMin
        ? `If every worker stopped now, all ${f.events.toLocaleString()} events would stop updating in about ${span(f.staleIfStopMin)}.`
        : `If every worker stopped now, the first events would stop updating in about ${span(f.staleIfStopMin)}` +
          (f.allStaleIfStopMin != null ? `, and all ${f.events.toLocaleString()} within ${span(f.allStaleIfStopMin)}.` : '.');
  const expected =
    f.staleInMin == null
      ? 'At the pace the workers are going, every event keeps updating.'
      : f.staleInMin === 0
        ? `Right now about ${n(f.points[0].staleExpected, 'event')} cannot be kept up to date` +
          (f.stalePeak > f.points[0].staleExpected ? `, rising to about ${f.stalePeak.toLocaleString()} in ${span(f.stalePeakMin)}.` : '.')
        : `At the pace the workers are going, events start to stop updating in about ${span(f.staleInMin)}, reaching about ${f.stalePeak.toLocaleString()} in ${span(f.stalePeakMin)}.`;
  return `${expected} ${stop}`;
}

/** Why the outlook is what it is — only the causes the data actually shows. */
export function reasons(f, cap, machines = []) {
  const out = [];
  const name = (m) => (m.machineId.split('-')[0] || m.machineId).replace(/^DESKTOP/i, 'Desktop ');
  const offline = machines.filter((m) => !m.minting);
  const behind = machines.filter((m) => m.minting && m.behind);
  const live = machines.filter((m) => m.minting && !m.behind);
  if (offline.length) {
    out.push(`${n(offline.length, 'worker')} ${offline.length === 1 ? 'is' : 'are'} switched off or stuck (${offline.slice(0, 3).map(name).join(', ')}) and ${offline.length === 1 ? 'is' : 'are'} producing nothing.`);
  }
  for (const m of behind.slice(0, 3)) {
    out.push(`${name(m)} has units about to run out and has not produced a new one for ${m.idleMinutes} minutes.`);
  }
  if (machines.length && live.length === 1 && cap.jarsAvailable > 0) {
    out.push(`Only one worker (${name(live[0])}) is producing. If it stops, nothing replaces it.`);
  }
  if (f.outlook === 'falling' || f.outlook === 'short') {
    const want = Math.ceil((f.needed * 60) / f.lifeMin);
    if (f.mintRate < want) {
      out.push(`The workers make about ${Math.round(f.mintRate)} units an hour; keeping ${f.needed} going takes about ${want} an hour.`);
    }
  }
  if (f.retiredLastHour) out.push(`${n(f.retiredLastHour, 'unit')} ${f.retiredLastHour === 1 ? 'was' : 'were'} refused and thrown away in the last hour.`);
  if (cap.jarsSpent) out.push(`${n(cap.jarsSpent, 'unit')} ${cap.jarsSpent === 1 ? 'is' : 'are'} worn out and no longer counted.`);
  if (cap.jarsAvailable > 0 && cap.jarsFree === 0) out.push('Every unit is in use and none are waiting, so there is no slack if one fails.');
  return out;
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
