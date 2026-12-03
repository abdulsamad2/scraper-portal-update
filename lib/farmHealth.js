import mongoose from 'mongoose';
import dbConnect from './dbConnect.js';
import { getAlertSettings } from './alertSettings.js';
import { jarRole, forecast, describeForecast, describeStale, reasons, staleReason } from './farmForecast.js';

/**
 * Cookie-farm capacity model, evaluated portal-side.
 *
 * The farm already computes this verdict for ITSELF (cookie-farm/farm.js#assessCapacity),
 * but only the machine running the farm can see it, and a machine that has stopped is
 * exactly the machine that stops reporting. The portal reads the same two numbers straight
 * from Mongo — the workable event count and the shared `seed_jars` pool — so the verdict
 * survives any single farm machine dying, which is the failure this is meant to catch.
 *
 * The arithmetic is kept identical to the farm's on purpose. Diverging here would produce
 * two different answers to "are we short?" with no way to tell which one is lying:
 *
 *   facetsPerMin    = workableEvents / (FARM_EVENT_REFRESH_MS / 60000)
 *   jarsNeeded      = ceil(facetsPerMin / JAR_RATE_CAP)
 *   eventsSupported = jarsFree * JAR_RATE_CAP * refreshMinutes
 *
 * With the shipped farm .env (JAR_RATE_CAP=20, FARM_EVENT_REFRESH_MS=120000) that reduces
 * to one free jar per 40 events.
 */

// These MUST track the farm's .env. A portal that assumes 20 facets/min while the farm is
// configured for 10 will report a comfortable surplus over a pool that is actually half
// the size it needs to be.
const JAR_RATE_CAP = Math.max(1, Number(process.env.JAR_RATE_CAP) || 20);
const EVENT_REFRESH_MS = Math.max(10_000, Number(process.env.FARM_EVENT_REFRESH_MS) || 120_000);

// A jar is retired by call budget as well as by clock. 0 disables the budget entirely,
// which is what the farm's own .env currently sets (JAR_CALL_BUDGET=0), so treat any
// non-positive value as "no budget" rather than as "budget of zero" — the latter would
// mark every jar in the pool spent.
const JAR_CALL_BUDGET = Math.max(0, Number(process.env.JAR_CALL_BUDGET) || 0);

// How long without a mint before a machine that SHOULD be minting counts as offline. Jars
// last ~5h, so a machine whose jars are all healthy has nothing to mint and is judged idle
// instead (same rule as the farm's own evaluateHealth).
const MACHINE_STALE_MS = Math.max(60_000, Number(process.env.FARM_MACHINE_STALE_MIN ?? 45) * 60_000);

// Cleanup grace period. An expired jar on a running machine may still be mid-cycle, so
// deleting the instant it expires races the farm's own re-mint bookkeeping.
const CLEANUP_MIN_AGE_MS = Math.max(0, Number(process.env.FARM_CLEANUP_MIN_AGE_HOURS ?? 24) * 3_600_000);

// Spare units at or below this count is treated as a problem worth alerting on, not a
// comfortable margin. Default 3: at 40 events per unit, three spare is roughly one worker
// going offline away from dropping events.
const SURPLUS_THIN_AT = Math.max(0, Number(process.env.FARM_SURPLUS_THIN_AT ?? 3));

// An event that has not been refreshed in this long is stale. The scrapers cycle every
// couple of minutes, so five is comfortably outside normal jitter.
const STALE_AFTER_MIN = Math.max(1, Number(process.env.EVENT_STALE_AFTER_MIN ?? 5));

// The forecast leans to the safe side: a warning that turns out early costs nothing, one
// that comes late costs stale events.
// Workers are assumed to manage only this share of their best hour (about three mint
// attempts in four are refused, so one good hour is not a promise).
const SAFE_MINT_SHARE = 0.7;
// A unit is assumed to do half the configured calls a minute unless measurement shows
// more. Measured 2026-11-15 with every unit busy: 8.6 a minute against a configured 20.
const SAFE_RATE_SHARE = 0.5;

function db() {
  const conn = mongoose.connection.db;
  if (!conn) throw new Error('no_db_connection');
  return conn;
}

/**
 * Count the events the farm can actually work on.
 *
 * Deliberately NOT `countDocuments({ Skip_Scraping: { $ne: true } })`. The farm drops rows
 * the portal happily lists — already finished, listed twice, or carrying no usable
 * Ticketmaster link — and sizes itself against what is left. Counting the portal's larger
 * number here would understate demand relative to the farm's own view and the two would
 * disagree about whether the pool is short. Mirrors cookie-farm seed.js#eventPoolStats.
 */
export async function workableEventCount() {
  const rows = await db()
    .collection('events')
    .find({}, { projection: { Event_ID: 1, URL: 1, Event_DateTime: 1, Skip_Scraping: 1, Last_Updated: 1 } })
    .toArray();

  const now = Date.now();
  const seen = new Set();
  let skipped = 0;
  let past = 0;
  let duplicate = 0;
  let noId = 0;
  let counted = 0;
  const ages = [];

  for (const r of rows) {
    if (r.Skip_Scraping === true) { skipped++; continue; }

    const when = r.Event_DateTime ? new Date(r.Event_DateTime) : null;
    if (when && !isNaN(when.getTime()) && when.getTime() <= now) { past++; continue; }

    const id = String(r.Event_ID ?? '').trim();
    const url = String(r.URL ?? '').trim();
    if (!id && !url) { noId++; continue; }

    const key = id || url;
    if (seen.has(key)) { duplicate++; continue; }
    seen.add(key);
    counted++;
    ages.push(r.Last_Updated ? (now - new Date(r.Last_Updated).getTime()) / 60_000 : Infinity);
  }

  ages.sort((a, b) => a - b);
  const p90 = ages.length ? ages[Math.floor(ages.length * 0.9)] : null;
  return {
    rows: rows.length, skipped, past, duplicate, noId, workable: counted,
    // Measured, not assumed: how old the slowest tenth of events is (how often an event is
    // really refreshed), and how many were refreshed inside one refresh interval.
    refreshEveryMin: p90 != null && Number.isFinite(p90) ? Math.round(p90 * 10) / 10 : null,
    updatedInWindow: ages.filter((a) => a <= EVENT_REFRESH_MS / 60_000).length,
  };
}

/**
 * How many live events have not been refreshed recently.
 *
 * This is the outcome the capacity numbers are a proxy for. Capacity can look adequate while
 * events still go stale — a worker wedged mid-cycle, a scraper crash-looping — so this is
 * measured directly rather than inferred, and alerts on its own.
 *
 * Counts only events we would expect to be updated: skip-flagged and finished events are
 * excluded, exactly as workableEventCount does.
 */
export async function staleEventStats(afterMinutes = STALE_AFTER_MIN) {
  const cutoff = new Date(Date.now() - afterMinutes * 60_000);
  const now = new Date();

  const base = {
    Skip_Scraping: { $ne: true },
    $or: [{ Event_DateTime: { $gt: now } }, { Event_DateTime: { $exists: false } }],
  };

  const [stale, sample] = await Promise.all([
    db().collection('events').countDocuments({ ...base, Last_Updated: { $lt: cutoff } }),
    db()
      .collection('events')
      .find({ ...base, Last_Updated: { $lt: cutoff } })
      .project({ Event_Name: 1, Event_ID: 1, Last_Updated: 1 })
      .sort({ Last_Updated: 1 })
      .limit(5)
      .toArray(),
  ]);

  return {
    staleCount: stale,
    afterMinutes,
    oldest: sample.map((e) => ({
      name: e.Event_Name ?? e.Event_ID ?? 'unknown',
      minutesAgo: e.Last_Updated
        ? Math.round((Date.now() - new Date(e.Last_Updated).getTime()) / 60_000)
        : null,
    })),
  };
}

/**
 * Pool stats over the shared `seed_jars` collection.
 *
 * `totalFree` is the number that matters and `totalHealthy` is the one that misleads. The
 * scrapers lease a jar one-to-one to a single page (browser-cookies.js#leaseFarmJar) and
 * skip anything already held, so a fully-leased pool of 13 healthy jars serves no new work
 * at all while every instance logs "no farm jar available".
 */
export async function poolStats() {
  const now = new Date();
  const docs = await db()
    .collection('seed_jars')
    .find({}, {
      projection: {
        status: 1, expiresAt: 1, machineId: 1, slot: 1,
        mintedAt: 1, useCount: 1, leaseUntil: 1,
        ips: 1, ipsMint: 1, deadReason: 1, deadAt: 1, leaseOwner: 1, mintIp: 1,
      },
    })
    .toArray();

  const isLive = (d) =>
    d.status === 'healthy' && d.expiresAt && new Date(d.expiresAt) > now;
  const withinBudget = (d) =>
    !JAR_CALL_BUDGET || (d.useCount ?? 0) < JAR_CALL_BUDGET;

  const healthy = docs.filter(isLive);
  const servable = healthy.filter(withinBudget);
  // What each live jar is doing (farmForecast.js#jarRole). A jar already on its address
  // limit is healthy on paper but the scrapers will not take it, so it is not capacity.
  const role = new Map(healthy.map((d) => [d, jarRole(d, now.getTime())]));
  const usable = healthy.filter((d) => role.get(d) !== 'spent');
  const working = usable.filter((d) => role.get(d) === 'working');
  const free = usable.filter((d) => role.get(d) !== 'working');
  const hourAgo = now.getTime() - 3_600_000;

  // Per-machine roll-up. `healthy` alone cannot tell a stalled machine from a quiet one,
  // so carry the newest mint per machine and let the caller judge liveness by age.
  const byMachine = new Map();
  for (const d of docs) {
    const id = String(d.machineId ?? '').trim();
    if (!id) continue;
    const row = byMachine.get(id) ?? {
      machineId: id, jars: 0, healthy: 0, free: 0, newestMintedAt: null,
      ip: null, ipAt: 0,
      mints: [], soonestLeft: Infinity,
    };
    row.jars++;
    if (healthy.includes(d)) row.healthy++;
    if (free.includes(d)) row.free++;
    if (usable.includes(d)) row.soonestLeft = Math.min(row.soonestLeft, new Date(d.expiresAt) - now);
    if (d.mintedAt) {
      const t = new Date(d.mintedAt);
      if (!isNaN(t.getTime())) row.mints.push(t.getTime());
      // Where the machine connected from when it last sent one (recorded by POST /api/seed-jars)
      if (d.mintIp && t.getTime() > row.ipAt) { row.ip = d.mintIp; row.ipAt = t.getTime(); }
      if (!isNaN(t.getTime()) && (!row.newestMintedAt || t > row.newestMintedAt)) {
        row.newestMintedAt = t;
      }
    }
    byMachine.set(id, row);
  }

  const machines = [...byMachine.values()]
    .map((m) => {
      const ageMs = m.newestMintedAt ? now - m.newestMintedAt : null;
      const active = ageMs != null && ageMs <= MACHINE_STALE_MS;
      // Every jar healthy: nothing to mint, so silence is expected. A machine that died in
      // this state shows up as soon as its first jar runs out, and in the forecast before.
      const idle = !active && m.jars > 0 && m.healthy >= m.jars;
      // Most units this machine has produced in any one hour we can still see: what it has
      // shown it can do, which matters most when it is standing by and producing nothing.
      const stamps = m.mints.sort((a, b) => a - b);
      const rate = stamps.reduce(
        (best, t, i) => Math.max(best, stamps.filter((x, j) => j >= i && x - t <= 3_600_000).length), 0
      );
      // The farm starts replacing a unit ~30 minutes before it runs out. One with 15 minutes
      // left and nothing produced for 20 means that is not happening.
      const behind = m.soonestLeft <= 15 * 60_000 && (ageMs == null || ageMs > 20 * 60_000);
      const rest = { ...m };
      delete rest.mints; // working fields, not part of the row
      delete rest.soonestLeft;
      delete rest.ipAt;
      return {
        ...rest,
        rate,
        behind,
        newestMintedAt: m.newestMintedAt ? m.newestMintedAt.toISOString() : null,
        idleMinutes: ageMs == null ? null : Math.round(ageMs / 60_000),
        idle,
        minting: active || idle,
      };
    })
    .sort((a, b) => a.machineId.localeCompare(b.machineId));

  const producing = new Set(machines.filter((m) => m.minting && !m.behind).map((m) => m.machineId));

  // How long a newly made unit lasts, as actually published — the farm's configured lifetime
  // is only a ceiling, and it differs per machine. Lower quartile, not the middle, so the
  // forecast assumes the next unit is one of the shorter ones.
  const safeLife = (list) => {
    const l = list
      .filter((d) => d.mintedAt && d.expiresAt)
      .map((d) => (new Date(d.expiresAt) - new Date(d.mintedAt)) / 60_000)
      .sort((x, y) => x - y);
    return l.length ? Math.round(l[l.length >> 2]) : undefined;
  };
  const fleetLife = safeLife(usable);
  const lifeByMachine = new Map(
    machines.map((m) => [m.machineId, safeLife(usable.filter((d) => String(d.machineId ?? '').trim() === m.machineId))])
  );
  const lifeOf = (d) => lifeByMachine.get(String(d.machineId ?? '').trim()) ?? fleetLife ?? 300;

  const staleRecords = docs.filter(
    (d) => d.status === 'healthy' && d.expiresAt && new Date(d.expiresAt) <= now
  ).length;

  return {
    totalDocs: docs.length,
    totalHealthy: healthy.length,
    totalServable: servable.length,
    totalUsable: usable.length,
    totalWorking: working.length,
    // Scraper processes holding a unit right now. A lease is "<MACHINE_ID>:<pid>:<n>"
    // (playwright/browser-cookies.js#newOwnerId), so dropping the counter names the process.
    // A scraper with no unit claims no events and writes nothing, so it cannot be seen here.
    scrapersWorking: new Set(
      working.map((d) => String(d.leaseOwner ?? '').replace(/:\d+$/, '')).filter(Boolean)
    ).size,
    // The same processes, one row each, for the page's list of active bots.
    bots: [...working
      .reduce((map, d) => {
        const id = String(d.leaseOwner ?? '').replace(/:\d+$/, '');
        return id ? map.set(id, (map.get(id) ?? 0) + 1) : map;
      }, new Map())]
      .map(([id, units]) => ({ id, units }))
      .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true })),
    totalFree: free.length,
    totalSpent: healthy.length - usable.length,
    // Inputs to the forecast. `alive` = this unit's own worker is producing, so it will be
    // replaced; a unit on a quiet worker just runs out.
    units: usable.map((d) => ({
      exp: new Date(d.expiresAt).getTime(),
      alive: producing.has(String(d.machineId ?? '').trim()),
      life: lifeOf(d),
    })),
    // One entry per empty slot on a producing worker: how long a unit made there lasts.
    emptySlots: docs
      .filter((d) => !isLive(d) && producing.has(String(d.machineId ?? '').trim()))
      .map(lifeOf),
    mintRate: machines.filter((m) => producing.has(m.machineId)).reduce((sum, m) => sum + m.rate, 0),
    // How long a newly made unit lasts, as actually published — the farm's configured
    // lifetime is only a ceiling. Newest arrivals first, else whatever is live.
    lifeMin: fleetLife,
    // deadAt survives a re-mint, so this still counts a retired slot that has been refilled.
    retiredLastHour: docs.filter(
      (d) => d.deadReason === 'blocked' && d.deadAt && new Date(d.deadAt).getTime() > hourAgo
    ).length,
    // Nothing flips status on expiry, so "healthy" records outlive their jars. Surfaced
    // so the dashboard can show the gap rather than quietly counting them as real.
    staleHealthyRecords: staleRecords,
    deadRecords: docs.filter((d) => d.status === 'dead').length,
    machinesTotal: machines.length,
    machinesMinting: machines.filter((m) => m.minting).length,
    machines,
  };
}

/**
 * The verdict. Returns `state` of ok | thin | exact | short, matching the farm's vocabulary.
 */
export function assessCapacity(events, pool, { thinAt = SURPLUS_THIN_AT } = {}) {
  const refreshMin = EVENT_REFRESH_MS / 60_000;
  const workable = Number(events?.workable) || 0;
  const perMin = workable / refreshMin;
  const needed = Math.ceil(perMin / JAR_RATE_CAP);

  // Capacity is every unit a scraper can still use: held by a live page, or free and
  // leasable. `free` is reported alongside as utilisation — leases are held for a jar's
  // whole life and renewed by a heartbeat, so "in use" means a page is really working it.
  const have = Number(pool?.totalUsable ?? pool?.totalServable ?? pool?.totalHealthy) || 0;
  const free = Number(pool?.totalFree) || 0;
  const surplus = have - needed;

  const state =
    surplus < 0 ? 'short'
    : surplus === 0 ? 'exact'
    : surplus <= thinAt ? 'thin'
    : 'ok';

  return {
    activeEvents: workable,
    facetsPerMin: Math.round(perMin),
    jarsNeeded: needed,
    // A few kept on top of what is strictly required (the operator's "spare" setting).
    reserve: thinAt,
    jarsTarget: needed + thinAt,
    jarsAvailable: have,
    jarsHealthy: Number(pool?.totalHealthy) || 0,
    // Utilisation, not capacity: how many sets are idle vs held by a scraper right now.
    jarsFree: free,
    jarsInUse: Math.max(0, have - free),
    jarsSpent: Number(pool?.totalSpent) || 0,
    scrapersWorking: Number(pool?.scrapersWorking) || 0,
    fullyUtilised: have > 0 && free === 0,
    surplus,
    eventsSupported: have * JAR_RATE_CAP * refreshMin,
    eventsPerJar: JAR_RATE_CAP * refreshMin,
    machinesTotal: Number(pool?.machinesTotal) || 0,
    machinesMinting: Number(pool?.machinesMinting) || 0,
    state,
    config: {
      jarRateCap: JAR_RATE_CAP,
      eventRefreshMs: EVENT_REFRESH_MS,
      jarCallBudget: JAR_CALL_BUDGET,
      machineStaleMinutes: Math.round(MACHINE_STALE_MS / 60_000),
      surplusThinAt: thinAt,
    },
  };
}

/** Full snapshot: events + pool + verdict, in one round trip's worth of reads. */
export async function farmHealth({ staleAfterMinutes, thinAt } = {}) {
  await dbConnect();
  const [events, pool, stale] = await Promise.all([
    workableEventCount(),
    poolStats(),
    staleEventStats(staleAfterMinutes ?? STALE_AFTER_MIN),
  ]);
  const capacity = assessCapacity(events, pool, { thinAt: thinAt ?? SURPLUS_THIN_AT });
  // How many events one unit really keeps fresh. The configured rate is the farm's sizing
  // assumption; when every unit is busy the measured rate is the truth and is lower.
  const refreshMin = EVENT_REFRESH_MS / 60_000;
  const measured = capacity.jarsInUse > 0 ? events.updatedInWindow / refreshMin / capacity.jarsInUse : 0;
  // Busy units alone prove nothing — scrapers hold every unit they can get. Events running
  // late as well means the units really are the limit, so what they manage is all they can do.
  const late = (events.refreshEveryMin ?? 0) > refreshMin * 1.2;
  const rate = capacity.jarsFree === 0 && late && measured > 0
    ? Math.min(JAR_RATE_CAP, measured)
    : Math.min(JAR_RATE_CAP, Math.max(measured, JAR_RATE_CAP * SAFE_RATE_SHARE));
  const outlook = forecast({
    units: pool.units,
    // Judged against need PLUS the reserve, so the warning comes while there is still a
    // cushion, not when the last spare unit is gone.
    needed: capacity.jarsTarget,
    events: capacity.activeEvents,
    perUnitStale: rate * stale.afterMinutes,
    mintRate: pool.mintRate * SAFE_MINT_SHARE,
    stepMin: 5,
    lifeMin: pool.lifeMin,
    emptySlots: pool.emptySlots,
    retiredLastHour: pool.retiredLastHour,
  });
  return {
    at: new Date().toISOString(),
    events,
    pool,
    stale: { ...stale, reason: stale.staleCount > 0 ? staleReason(capacity) : null },
    capacity,
    forecast: outlook,
    // The one sentence the page and the alert both lead with.
    refreshEveryMin: events.refreshEveryMin,
    refreshTargetMin: refreshMin,
    next: describeForecast(outlook, capacity),
    staleNext: describeStale(outlook),
    why: reasons(outlook, capacity, pool.machines),
  };
}

/**
 * Delete jars whose life is definitively over.
 *
 * Scope is expired AND older than the grace period, which covers both the `dead` records
 * and the `healthy`-but-expired ones that nothing ever flipped. The grace period exists
 * because a slot that expired seconds ago on a running machine is about to be re-minted
 * into the SAME _id; removing the document under the farm mid-cycle buys nothing and
 * races its bookkeeping. A jar older than the grace period is not coming back.
 *
 * Live jars are never touched: the filter requires expiresAt in the past, so a healthy
 * unexpired jar cannot match regardless of its other fields.
 */
export async function cleanupExpiredJars({ dryRun = false } = {}) {
  await dbConnect();
  const cutoff = new Date(Date.now() - CLEANUP_MIN_AGE_MS);
  const filter = { expiresAt: { $lte: cutoff } };
  const coll = db().collection('seed_jars');

  const matched = await coll.countDocuments(filter);
  if (dryRun) {
    return { dryRun: true, matched, deleted: 0, cutoff: cutoff.toISOString() };
  }

  const res = await coll.deleteMany(filter);
  return {
    dryRun: false,
    matched,
    deleted: res.deletedCount ?? 0,
    cutoff: cutoff.toISOString(),
    graceHours: Math.round(CLEANUP_MIN_AGE_MS / 3_600_000),
  };
}

/**
 * The snapshot every caller should use.
 *
 * Applies the operator's saved thresholds, so the page, the scheduled check and the alert
 * all judge "is this a problem?" by the same rule. Reading settings separately in each
 * caller is how a dashboard ends up showing green while an alarm is firing.
 */
export async function currentHealth() {
  let settings;
  try {
    settings = await getAlertSettings();
  } catch {
    settings = {};
  }
  const health = await farmHealth({
    thinAt: settings.minSpareUnits,
    staleAfterMinutes: settings.staleEventMinutes,
  });
  health.stale.limit = Number(settings.staleEventCount) || 5;
  return health;
}

/**
 * Keep a record of every time events went stale: when it began, when it ended, how many at
 * the worst point, and what the pool looked like at the start (the reason).
 *
 * One open record at a time (endedAt: null). Called from the scheduled check, so start and
 * end are accurate to the check interval, not to the second.
 */
const STALE_LOG = 'coverage_stale_log';

export async function recordStale(health) {
  const coll = db().collection(STALE_LOG);
  const now = new Date();
  const { staleCount, limit = 5 } = health.stale;
  if (staleCount < limit) {
    await coll.updateMany({ endedAt: null }, { $set: { endedAt: now } });
    return;
  }
  await coll.updateOne(
    { endedAt: null },
    {
      $max: { peak: staleCount },
      $set: { lastSeenAt: now },
      // The reason is what was true when it STARTED; later checks would overwrite the cause
      // with its consequences.
      $setOnInsert: {
        startedAt: now,
        reason: health.stale.reason,
        why: health.why,
        oldest: health.stale.oldest.map((e) => e.name),
        have: health.capacity.jarsAvailable,
        needed: health.capacity.jarsNeeded,
        events: health.capacity.activeEvents,
      },
    },
    { upsert: true }
  );
}

export async function staleHistory(limit = 10) {
  await dbConnect();
  const rows = await db().collection(STALE_LOG).find({}).sort({ startedAt: -1 }).limit(limit).toArray();
  return rows.map((r) => ({
    id: String(r._id),
    startedAt: r.startedAt.toISOString(),
    endedAt: r.endedAt ? r.endedAt.toISOString() : null,
    minutes: Math.max(1, Math.round(((r.endedAt ?? new Date()) - r.startedAt) / 60_000)),
    peak: r.peak, events: r.events, have: r.have, needed: r.needed,
    reason: r.reason ?? '', why: r.why ?? [],
  }));
}
