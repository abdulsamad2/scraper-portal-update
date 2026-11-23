/**
 * The GoTickets rule: which events get GO_NOTE (-gotick) in the CSV, built on the Export CSV
 * page from scorecard facts. A rule is a group of conditions joined by AND
 * ("all") or OR ("any"); a condition can itself be a group, one level deep,
 * e.g. ALL of [days active >= 14, ANY of [no GoTickets sale in 14 days, category is NHL]].
 *
 * A group with no conditions matches nothing (an empty rule must never tag
 * every event). Pure module: used by the CSV builder and the page.
 */

export type GoField = 'daysActive' | 'daysSinceGoSale' | 'daysSinceSale' | 'goSales' | 'sales' | 'sales14d' | 'daysOut' | 'seats' | 'stockDrop1d' | 'stockDrop2d' | 'category';
export type GoOp = 'gte' | 'lte' | 'in' | 'notIn';
export type GoMatch = 'all' | 'any';
export interface GoCondition { field: GoField; op: GoOp; value: number | string[] }
export interface GoGroup {
  match: GoMatch;
  conditions: Array<GoCondition | GoGroup>;
  /**
   * Top level only. A matching event still goes to GoTickets in its last
   * `releaseDays` days, and for `trialDays` in every `trialEvery` days live.
   * Without these the rule is a trap: an event kept off GoTickets can never
   * sell there, so it can never stop matching. 0 turns either off.
   */
  releaseDays?: number;
  trialEvery?: number;
  trialDays?: number;
}

/** What the rule is judged on, per active event. Days since a sale is null when it never sold. */
export interface GoFacts {
  id: string;
  name: string;
  category: string;
  daysActive: number | null;
  daysOut: number | null;
  daysSinceGoSale: number | null;
  daysSinceSale: number | null;
  goSales: number;
  sales: number;
  /** Sales on any market in the last 14 days: is the event selling right now? */
  sales14d: number;
  /** Seats this event had in the last scheduled export, after every filter (0 when it had none). */
  seats: number;
  /**
   * % of Ticketmaster seats gone since the snapshot 1 / 2 days earlier (negative: grew).
   * Null without snapshots; a rule then reads it as 0 (no sign of buyers).
   */
  stockDrop1d: number | null;
  stockDrop2d: number | null;
}

export const GO_FIELDS: Record<GoField, { label: string; unit?: string; kind: 'number' | 'category'; help?: string }> = {
  daysActive: { label: 'Days active', unit: 'days', kind: 'number', help: 'Since scraping started' },
  daysSinceGoSale: { label: 'Days since last GoTickets sale', unit: 'days', kind: 'number', help: 'Never sold there counts as forever' },
  daysSinceSale: { label: 'Days since last sale, any market', unit: 'days', kind: 'number', help: 'Never sold counts as forever' },
  goSales: { label: 'GoTickets sales since activated', unit: 'sales', kind: 'number' },
  sales: { label: 'Sales since activated, all markets', unit: 'sales', kind: 'number' },
  sales14d: { label: 'Sales in the last 14 days, any market', unit: 'sales', kind: 'number', help: 'Selling elsewhere right now: a good event' },
  daysOut: { label: 'Days until the event', unit: 'days', kind: 'number' },
  seats: { label: 'Seats in the last export', unit: 'seats', kind: 'number', help: 'After dominated listings and every other filter' },
  stockDrop1d: { label: 'Inventory down since yesterday', unit: '%', kind: 'number', help: 'Ticketmaster seats selling: the event has buyers' },
  stockDrop2d: { label: 'Inventory down in 2 days', unit: '%', kind: 'number', help: 'Ticketmaster seats selling: the event has buyers' },
  category: { label: 'Category', kind: 'category' },
};
export const GO_FIELD_KEYS = Object.keys(GO_FIELDS) as GoField[];

export const GO_RELEASE_DEFAULTS = { releaseDays: 14, trialEvery: 14, trialDays: 3 };

const NO_RELEASE = { releaseDays: 0, trialEvery: 0, trialDays: 0 };
const SETTLED: GoCondition = { field: 'daysActive', op: 'gte', value: 14 };

/**
 * One-click rules for the Export CSV page, gentlest first. Every one waits 14
 * days after activation, so a new event always gets its chance, and never holds
 * an event with no start or event date. None has trial days: an event comes
 * back by itself as its date approaches or once it sells.
 *
 * Measured Nov 2026 on 180 days of GoTickets sales (1,166) against that day's
 * listings: far-out sales are few but large, so a days-out cut alone gives up
 * more revenue than it removes listings; adding "not selling anywhere" is what
 * makes the trade worth it. The page shows live numbers, so none are repeated here.
 */
export const GO_PRESETS: Array<{ key: string; name: string; summary: string; rule: GoGroup }> = [
  {
    key: 'light', name: 'Light',
    summary: 'Hold events 75+ days away that are barely selling and have never sold on GoTickets.',
    rule: { match: 'all', conditions: [
      { field: 'daysOut', op: 'gte', value: 75 }, SETTLED,
      { field: 'sales14d', op: 'lte', value: 2 }, { field: 'goSales', op: 'lte', value: 0 },
    ], ...NO_RELEASE },
  },
  {
    key: 'balanced', name: 'Balanced',
    summary: 'Hold events 45+ days away with no sale on any marketplace in the last 30 days.',
    rule: { match: 'all', conditions: [
      SETTLED, { field: 'daysOut', op: 'gte', value: 45 }, { field: 'daysSinceSale', op: 'gte', value: 30 },
    ], ...NO_RELEASE },
  },
  {
    key: 'strong', name: 'Strong',
    summary: 'Hold events 30+ days away with no sale on any marketplace in the last 30 days.',
    rule: { match: 'all', conditions: [
      SETTLED, { field: 'daysOut', op: 'gte', value: 30 }, { field: 'daysSinceSale', op: 'gte', value: 30 },
    ], ...NO_RELEASE },
  },
  {
    key: 'max', name: 'Maximum',
    summary: 'Hold events 21+ days away with no sale on any marketplace in the last 14 days.',
    rule: { match: 'all', conditions: [
      SETTLED, { field: 'daysOut', op: 'gte', value: 21 }, { field: 'sales14d', op: 'lte', value: 0 },
    ], ...NO_RELEASE },
  },
];

/** Balanced: the most listings removed per GoTickets sale given up in that measurement. */
export const DEFAULT_GO_RULE: GoGroup = GO_PRESETS[1].rule;

/** The preset a rule is, ignoring condition order, or null for a custom rule. */
export function presetOf(g: GoGroup): string | null {
  const sig = (r: GoGroup) => JSON.stringify([r.match, r.conditions.map((c) => JSON.stringify(c)).sort(), r.releaseDays ?? 0, r.trialEvery ?? 0, r.trialDays ?? 0]);
  return GO_PRESETS.find((p) => sig(p.rule) === sig(g))?.key ?? null;
}

const MAX_CONDITIONS = 20;
const MAX_NUMBER = 100_000;

export const isGroup = (c: GoCondition | GoGroup): c is GoGroup => 'conditions' in c;

/** A rule from stored or posted JSON: anything malformed is dropped. Missing entirely: the default rule. */
export function normalizeGoRule(v: unknown, depth = 0): GoGroup {
  if (v == null && depth === 0) return DEFAULT_GO_RULE;
  const g = (v ?? {}) as { match?: unknown; conditions?: unknown };
  const out: GoGroup = { match: g.match === 'any' ? 'any' : 'all', conditions: [] };
  for (const c of Array.isArray(g.conditions) ? g.conditions : []) {
    if (out.conditions.length >= MAX_CONDITIONS) break;
    if (c && typeof c === 'object' && 'conditions' in c) {
      if (depth === 0) out.conditions.push(normalizeGoRule(c, 1));
      continue;
    }
    const { field, op, value } = (c ?? {}) as { field?: unknown; op?: unknown; value?: unknown };
    const meta = GO_FIELDS[field as GoField];
    if (!meta) continue;
    if (meta.kind === 'number') {
      const n = Math.floor(Number(value));
      if ((op === 'gte' || op === 'lte') && Number.isFinite(n)) out.conditions.push({ field: field as GoField, op, value: Math.min(Math.max(n, 0), MAX_NUMBER) });
    } else if ((op === 'in' || op === 'notIn') && Array.isArray(value)) {
      const cats = [...new Set(value.filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim().slice(0, 40)))].slice(0, 30);
      out.conditions.push({ field: field as GoField, op, value: cats });
    }
  }
  if (depth === 0) {
    const days = (x: unknown, fallback: number) => {
      const n = Math.floor(Number(x));
      return x == null || !Number.isFinite(n) ? fallback : Math.min(Math.max(n, 0), 365);
    };
    const r = g as { releaseDays?: unknown; trialEvery?: unknown; trialDays?: unknown };
    out.releaseDays = days(r.releaseDays, GO_RELEASE_DEFAULTS.releaseDays);
    out.trialEvery = days(r.trialEvery, GO_RELEASE_DEFAULTS.trialEvery);
    // A trial as long as the cycle would never hold anything
    out.trialDays = Math.min(days(r.trialDays, GO_RELEASE_DEFAULTS.trialDays), Math.max(out.trialEvery - 1, 0));
  }
  return out;
}

/** Why a matching event goes to GoTickets anyway right now, or null. */
export function goReleased(g: GoGroup, f: GoFacts): 'near-event' | 'trial' | null {
  if (g.releaseDays && f.daysOut != null && f.daysOut < g.releaseDays) return 'near-event';
  if (g.trialEvery && g.trialDays && f.daysActive != null && f.daysActive % g.trialEvery >= g.trialEvery - g.trialDays) return 'trial';
  return null;
}

/** The rule's verdict: kept off GoTickets (gets -gotick). */
export function goHolds(g: GoGroup, f: GoFacts): boolean {
  return matchGoRule(g, f) && !goReleased(g, f);
}

/** The release settings in one sentence. */
export function describeGoRelease(g: GoGroup): string {
  const parts: string[] = [];
  if (g.releaseDays) parts.push(`always on GoTickets in the last ${g.releaseDays} days before the event`);
  if (g.trialEvery && g.trialDays) parts.push(`back on GoTickets ${g.trialDays} days in every ${g.trialEvery} to see if it sells`);
  return parts.length ? `Held events are ${parts.join(', and ')}.` : 'Held events stay off GoTickets until the rule stops matching.';
}

const DAY_MS = 86_400_000;
const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);

/**
 * % of seats gone between the snapshot `back` days before the latest one on or
 * before `day` and that latest one. `stock` is seats by UTC date (YYYY-MM-DD).
 */
export function stockDrop(stock: Record<string, number>, day: string, back: number): number | null {
  const latest = Object.keys(stock).filter((d) => d <= day).sort().pop();
  if (!latest) return null;
  const base = stock[isoDay(Date.parse(latest) - back * DAY_MS)];
  if (!base) return null;
  return Math.round(((base - stock[latest]) / base) * 100);
}

/** One active event's history, enough to rebuild its facts at any past moment. */
export interface GoHistory {
  fact: GoFacts;
  start: number | null;
  eventAt: number | null;
  sales: Array<{ go: boolean; at: number; total: number }>;
  stock: Record<string, number>;
}

/** The event's facts as they stood at time `t`. Seats in the export are today's (no history kept). */
export function factsAt(h: GoHistory, t: number): GoFacts {
  const drop = (back: number) => stockDrop(h.stock, isoDay(t), back);
  const d = (ms: number) => Math.floor(ms / DAY_MS);
  const before = h.sales.filter((s) => s.at < t);
  const lastGo = Math.max(-Infinity, ...before.filter((s) => s.go).map((s) => s.at));
  const lastAny = Math.max(-Infinity, ...before.map((s) => s.at));
  const since = before.filter((s) => h.start != null && s.at >= h.start);
  return {
    ...h.fact,
    daysActive: h.start != null ? d(t - h.start) : null,
    daysOut: h.eventAt != null ? d(h.eventAt - t) : null,
    daysSinceGoSale: Number.isFinite(lastGo) ? d(t - lastGo) : null,
    daysSinceSale: Number.isFinite(lastAny) ? d(t - lastAny) : null,
    goSales: since.filter((s) => s.go).length,
    sales: since.length,
    sales14d: before.filter((s) => s.at >= t - 14 * DAY_MS).length,
    stockDrop1d: drop(1),
    stockDrop2d: drop(2),
  };
}

/**
 * Replays past GoTickets sales: how many would this rule have kept from happening?
 * Where no inventory snapshot exists for a sale's day, inventory counts as not
 * moving (as in the live rule), the reading that blocks the most. Still a floor
 * in one way: a blocked sale would also have stretched "days since
 * GoTickets sale" for the sales after it. `held` decides from the facts at the moment of
 * each sale (callers add event-page always / never on top of goHolds).
 */
export function backtestGoRule(histories: GoHistory[], from: number, held: (h: GoHistory, f: GoFacts) => boolean) {
  const out = { sales: 0, blocked: 0, revenue: 0, blockedRevenue: 0 };
  for (const h of histories) {
    for (const s of h.sales) {
      if (!s.go || s.at < from) continue;
      out.sales++; out.revenue += s.total;
      if (held(h, factsAt(h, s.at))) { out.blocked++; out.blockedRevenue += s.total; }
    }
  }
  out.revenue = Math.round(out.revenue); out.blockedRevenue = Math.round(out.blockedRevenue);
  return out;
}

function matchCondition(c: GoCondition, f: GoFacts): boolean {
  if (c.field === 'category') {
    const hit = (c.value as string[]).some((x) => x.toLowerCase() === f.category.toLowerCase());
    return c.op === 'in' ? hit : !hit;
  }
  let v = f[c.field] as number | null;
  // Never sold: as long ago as it gets
  if (v == null && (c.field === 'daysSinceGoSale' || c.field === 'daysSinceSale')) v = Infinity;
  // No snapshot to compare: no sign the seats are selling
  if (v == null && (c.field === 'stockDrop1d' || c.field === 'stockDrop2d')) v = 0;
  if (v == null) return false;
  return c.op === 'gte' ? v >= (c.value as number) : v <= (c.value as number);
}

export function matchGoRule(g: GoGroup, f: GoFacts): boolean {
  if (g.conditions.length === 0) return false;
  const test = (c: GoCondition | GoGroup) => (isGroup(c) ? matchGoRule(c, f) : matchCondition(c, f));
  return g.match === 'all' ? g.conditions.every(test) : g.conditions.some(test);
}

/** The rule in one sentence. */
export function describeGoRule(g: GoGroup): string {
  if (g.conditions.length === 0) return 'No conditions: no event gets -gotick.';
  const one = (c: GoCondition | GoGroup): string => {
    if (isGroup(c)) return c.conditions.length ? `(${c.conditions.map(one).join(c.match === 'all' ? ' AND ' : ' OR ')})` : '(empty group: never matches)';
    const m = GO_FIELDS[c.field];
    if (m.kind === 'category') return `category ${c.op === 'in' ? 'is' : 'is not'} ${(c.value as string[]).join(' / ') || '(none picked)'}`;
    return `${m.label.toLowerCase()} ${c.op === 'gte' ? '≥' : '≤'} ${c.value}`;
  };
  return g.conditions.map(one).join(g.match === 'all' ? ' AND ' : ' OR ');
}
