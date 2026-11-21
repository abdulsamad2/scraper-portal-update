/**
 * The GoTickets rule: which events get GO_NOTE (-gotick) in the CSV, built on the Export CSV
 * page from scorecard facts. A rule is a group of conditions joined by AND
 * ("all") or OR ("any"); a condition can itself be a group, one level deep,
 * e.g. ALL of [days active >= 14, ANY of [no GoTickets sale in 14 days, category is NHL]].
 *
 * A group with no conditions matches nothing (an empty rule must never tag
 * every event). Pure module: used by the CSV builder and the page.
 */

export type GoField = 'daysActive' | 'daysSinceGoSale' | 'daysSinceSale' | 'goSales' | 'sales' | 'daysOut' | 'seats' | 'category';
export type GoOp = 'gte' | 'lte' | 'in' | 'notIn';
export type GoMatch = 'all' | 'any';
export interface GoCondition { field: GoField; op: GoOp; value: number | string[] }
export interface GoGroup { match: GoMatch; conditions: Array<GoCondition | GoGroup> }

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
  /** Seats this event had in the last scheduled export, after every filter (0 when it had none). */
  seats: number;
}

export const GO_FIELDS: Record<GoField, { label: string; unit?: string; kind: 'number' | 'category'; help?: string }> = {
  daysActive: { label: 'Days active', unit: 'days', kind: 'number', help: 'Since scraping started' },
  daysSinceGoSale: { label: 'Days since last GoTickets sale', unit: 'days', kind: 'number', help: 'Never sold there counts as forever' },
  daysSinceSale: { label: 'Days since last sale, any market', unit: 'days', kind: 'number', help: 'Never sold counts as forever' },
  goSales: { label: 'GoTickets sales since activated', unit: 'sales', kind: 'number' },
  sales: { label: 'Sales since activated, all markets', unit: 'sales', kind: 'number' },
  daysOut: { label: 'Days until the event', unit: 'days', kind: 'number' },
  seats: { label: 'Seats in the last export', unit: 'seats', kind: 'number', help: 'After dominated listings and every other filter' },
  category: { label: 'Category', kind: 'category' },
};
export const GO_FIELD_KEYS = Object.keys(GO_FIELDS) as GoField[];

export const DEFAULT_GO_RULE: GoGroup = {
  match: 'all',
  conditions: [
    { field: 'daysActive', op: 'gte', value: 14 },
    { field: 'daysSinceGoSale', op: 'gte', value: 14 },
  ],
};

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
