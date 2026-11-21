// The GoTickets -gotick rule (lib/goRule). Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { matchGoRule, normalizeGoRule, describeGoRule, DEFAULT_GO_RULE } from '../lib/goRule.ts';

const ev = (o) => ({ id: 'x', name: 'x', category: 'NBA', daysActive: 30, daysOut: 40, daysSinceGoSale: null, daysSinceSale: null, goSales: 0, sales: 0, seats: 100, ...o });

test('default rule: live 14+ days and no GoTickets sale in 14 days (never sold counts)', () => {
  assert.equal(matchGoRule(DEFAULT_GO_RULE, ev({})), true);
  assert.equal(matchGoRule(DEFAULT_GO_RULE, ev({ daysSinceGoSale: 20 })), true);
  assert.equal(matchGoRule(DEFAULT_GO_RULE, ev({ daysSinceGoSale: 3 })), false);
  assert.equal(matchGoRule(DEFAULT_GO_RULE, ev({ daysActive: 10 })), false);
  assert.equal(matchGoRule(DEFAULT_GO_RULE, ev({ daysActive: null })), false, 'unknown start never matches');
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
  ] }, 'groups nest one level only');
  assert.deepEqual(normalizeGoRule(undefined), DEFAULT_GO_RULE);
});
