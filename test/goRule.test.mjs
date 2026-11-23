// The GoTickets -gotick rule (lib/goRule). Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { matchGoRule, normalizeGoRule, describeGoRule, DEFAULT_GO_RULE, GO_PRESETS, presetOf, goHolds, goReleased, stockDrop, factsAt, backtestGoRule } from '../lib/goRule.ts';

const ev = (o) => ({ id: 'x', name: 'x', category: 'NBA', daysActive: 30, daysOut: 40, daysSinceGoSale: null, daysSinceSale: null, goSales: 0, sales: 0, sales14d: 0, seats: 100, stockDrop1d: 0, stockDrop2d: 0, ...o });

// The earlier default, kept as a fixture: held unless selling elsewhere or seats moving
const QUIET = { match: 'all', conditions: [
  { field: 'daysActive', op: 'gte', value: 14 }, { field: 'goSales', op: 'lte', value: 0 },
  { field: 'sales14d', op: 'lte', value: 2 }, { field: 'stockDrop2d', op: 'lte', value: 10 },
] };

test('default rule (Balanced): held only when 45+ days out, known for 14 days, and not sold anywhere in 30', () => {
  const far = (o) => ev({ daysOut: 90, ...o });
  assert.equal(presetOf(DEFAULT_GO_RULE), 'balanced');
  assert.equal(goHolds(DEFAULT_GO_RULE, far({})), true, 'far out and never sold');
  assert.equal(goHolds(DEFAULT_GO_RULE, far({ daysSinceSale: 30 })), true, 'last sale 30 days ago: quiet');
  assert.equal(goHolds(DEFAULT_GO_RULE, far({ daysOut: 44 })), false, 'inside 45 days: on GoTickets');
  assert.equal(goHolds(DEFAULT_GO_RULE, far({ daysActive: 5 })), false, 'activated recently: we do not know yet');
  assert.equal(goHolds(DEFAULT_GO_RULE, far({ daysActive: null })), false, 'unknown start: not held');
  assert.equal(goHolds(DEFAULT_GO_RULE, far({ daysSinceSale: 29 })), false, 'sold somewhere this month: not removed');
  assert.equal(goHolds(DEFAULT_GO_RULE, far({ daysOut: null })), false, 'no event date: not held');
});

test('presets: every one waits 14 days, needs an event date, and is recognised whatever the condition order', () => {
  for (const p of GO_PRESETS) {
    assert.equal(goHolds(p.rule, ev({ daysOut: 200, daysActive: 13 })), false, `${p.key}: new event`);
    assert.equal(goHolds(p.rule, ev({ daysOut: null })), false, `${p.key}: no event date`);
    assert.equal(goHolds(p.rule, ev({ daysOut: 200 })), true, `${p.key}: far out, never sold`);
    assert.equal(presetOf(normalizeGoRule({ ...p.rule, conditions: [...p.rule.conditions].reverse() })), p.key);
  }
  assert.equal(presetOf({ match: 'all', conditions: [{ field: 'daysOut', op: 'gte', value: 46 }] }), null, 'custom rule');
});

test('rule facts: sales elsewhere, GoTickets history and inventory movement', () => {
  const r = normalizeGoRule(QUIET);
  assert.equal(matchGoRule(r, ev({})), true, 'quiet everywhere');
  assert.equal(matchGoRule(r, ev({ daysActive: 13 })), false);
  assert.equal(matchGoRule(r, ev({ goSales: 1 })), false);
  assert.equal(matchGoRule(r, ev({ sales14d: 3 })), false, 'selling elsewhere');
  assert.equal(matchGoRule(r, ev({ stockDrop2d: 25 })), false, 'seats moving');
  assert.equal(matchGoRule(r, ev({ stockDrop2d: null })), true, 'no snapshots: no sign of buyers');
  assert.equal(matchGoRule(r, ev({ daysActive: null })), false, 'unknown start never matches');
});

test('AND / OR with one nested group', () => {
  // live >= 14 AND (no GoTickets sale in 30 days OR category is NHL)
  const rule = normalizeGoRule({ match: 'all', conditions: [
    { field: 'daysActive', op: 'gte', value: 14 },
    { match: 'any', conditions: [{ field: 'daysSinceGoSale', op: 'gte', value: 30 }, { field: 'category', op: 'in', value: ['NHL'] }] },
  ] });
  assert.equal(matchGoRule(rule, ev({ daysSinceGoSale: 5, category: 'nhl' })), true, 'NHL, case-insensitive');
  assert.equal(matchGoRule(rule, ev({ daysSinceGoSale: 5 })), false);
  assert.equal(matchGoRule(rule, ev({ daysSinceGoSale: 31 })), true);
  assert.equal(matchGoRule(rule, ev({ daysActive: 3, category: 'NHL' })), false);
  const any = normalizeGoRule({ match: 'any', conditions: [{ field: 'seats', op: 'lte', value: 10 }, { field: 'category', op: 'notIn', value: ['NBA'] }] });
  assert.equal(matchGoRule(any, ev({ seats: 5 })), true);
  assert.equal(matchGoRule(any, ev({ category: 'Disney' })), true);
  assert.equal(matchGoRule(any, ev({})), false);
  assert.equal(describeGoRule(rule), 'days active ≥ 14 AND (days since last gotickets sale ≥ 30 OR category is NHL)');
});

test('an empty rule or group matches nothing; bad input is dropped; missing rule is the default', () => {
  assert.equal(matchGoRule(normalizeGoRule({ match: 'all', conditions: [] }), ev({})), false);
  assert.equal(matchGoRule(normalizeGoRule({ match: 'any', conditions: [{ match: 'all', conditions: [] }] }), ev({})), false);
  const r = normalizeGoRule({ match: 'xor', conditions: [
    { field: 'nope', op: 'gte', value: 1 }, { field: 'sales', op: 'eq', value: 1 }, { field: 'sales', op: 'lte', value: '-5' },
    { field: 'category', op: 'in', value: ['NBA', 3, 'NBA', ' '] },
    { match: 'any', conditions: [{ match: 'any', conditions: [{ field: 'sales', op: 'gte', value: 1 }] }] },
  ] });
  assert.deepEqual(r, { match: 'all', conditions: [
    { field: 'sales', op: 'lte', value: 0 }, { field: 'category', op: 'in', value: ['NBA'] }, { match: 'any', conditions: [] },
  ], releaseDays: 14, trialEvery: 14, trialDays: 3 }, 'groups nest one level only; release settings default in');
  assert.deepEqual(normalizeGoRule(undefined), DEFAULT_GO_RULE);
});

test('release: last N days before the event, and trial days, are never held', () => {
  const r = normalizeGoRule({ ...QUIET, releaseDays: 14, trialEvery: 14, trialDays: 3 });
  assert.equal(goHolds(r, ev({ daysOut: 40, daysActive: 30 })), true);
  assert.equal(goReleased(r, ev({ daysOut: 13 })), 'near-event');
  assert.equal(goHolds(r, ev({ daysOut: 13 })), false);
  assert.equal(goHolds(r, ev({ daysOut: 14 })), true, 'day 14 out is still held');
  // 14-day cycle, 3 trial days: days live 11-13, 25-27, 39-41 ...
  assert.equal(goReleased(r, ev({ daysActive: 25 })), 'trial');
  assert.equal(goReleased(r, ev({ daysActive: 27 })), 'trial');
  assert.equal(goReleased(r, ev({ daysActive: 28 })), null);
  const off = normalizeGoRule({ ...QUIET, releaseDays: 0, trialEvery: 0 });
  assert.equal(goHolds(off, ev({ daysOut: 1, daysActive: 25 })), true);
  assert.equal(normalizeGoRule({ ...QUIET, trialEvery: 5, trialDays: 9 }).trialDays, 4, 'a trial never fills the cycle');
});

test('stockDrop: % of seats gone against the snapshot N days earlier', () => {
  const stock = { '2026-11-18': 200, '2026-11-19': 100, '2026-11-20': 80 };
  assert.equal(stockDrop(stock, '2026-11-20', 1), 20);
  assert.equal(stockDrop(stock, '2026-11-20', 2), 60);
  assert.equal(stockDrop(stock, '2026-11-21', 1), 20, 'today not taken yet: latest snapshot');
  assert.equal(stockDrop(stock, '2026-11-18', 1), null, 'no earlier snapshot');
  assert.equal(stockDrop({ '2026-11-19': 100, '2026-11-20': 120 }, '2026-11-20', 1), -20, 'grew');
});

test('factsAt and backtest: replay the rule at each past GoTickets sale', () => {
  const D = 86_400_000, t0 = Date.UTC(2026, 9, 1);
  const h = {
    fact: ev({}), start: t0, eventAt: t0 + 60 * D, stock: {},
    sales: [
      { go: true, at: t0 + 5 * D, total: 100 },   // live 5 days: not held
      { go: false, at: t0 + 10 * D, total: 50 },
      { go: true, at: t0 + 30 * D, total: 200 },  // live 30, 25 days since go sale, 30 days out: held unless stock moves
    ],
  };
  const f = factsAt(h, t0 + 30 * D);
  assert.equal(f.daysActive, 30); assert.equal(f.daysOut, 30); assert.equal(f.daysSinceGoSale, 25); assert.equal(f.daysSinceSale, 20);
  assert.equal(f.goSales, 1); assert.equal(f.sales, 2); assert.equal(f.stockDrop2d, null);
  const rule = normalizeGoRule({ match: 'all', conditions: [{ field: 'daysActive', op: 'gte', value: 14 }, { field: 'daysSinceGoSale', op: 'gte', value: 14 }], releaseDays: 14, trialEvery: 0 });
  assert.deepEqual(backtestGoRule([h], t0, (_, x) => goHolds(rule, x)), { sales: 2, blocked: 1, revenue: 300, blockedRevenue: 200 });
  const near = normalizeGoRule({ ...rule, releaseDays: 31 });
  assert.equal(backtestGoRule([h], t0, (_, x) => goHolds(near, x)).blocked, 0, 'released 31 days out');
  // no snapshots: inventory counts as not moving, so a stock condition still holds
  const stock = normalizeGoRule({ ...rule, conditions: [...rule.conditions, { field: 'stockDrop2d', op: 'lte', value: 10 }] });
  assert.equal(backtestGoRule([h], t0, (_, x) => goHolds(stock, x)).blocked, 1);
  assert.equal(f.sales14d, 0, 'the sale 20 days earlier is outside the 14-day window');
  assert.equal(factsAt(h, t0 + 12 * D).sales14d, 2);
  // the default: both GoTickets sales were made inside 75 days of the event
  assert.equal(backtestGoRule([h], t0, (_, x) => goHolds(DEFAULT_GO_RULE, x)).blocked, 0);
  assert.equal(factsAt(h, t0 + 30 * D).stockDrop2d, null, 'live facts keep unknown as unknown');
});
