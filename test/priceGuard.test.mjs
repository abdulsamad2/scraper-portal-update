// Tests for the Price Guard rule in lib/priceGuard, on the Spurs numbers it was built for.
//
// Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';

import { priceGuard as judge, priceGuardPctFor, priceGuardPctsFor, DEFAULT_PRICE_GUARD_PCT } from '../lib/priceGuard.ts';

// One percentage for both ticket types, unless a test passes them separately.
const priceGuard = (listings, pct) => judge(listings, typeof pct === 'number' ? { resale: pct, standard: pct } : pct);

const resale = (section, price) => ({ section, price, isResale: true });
const standard = (section, price) => ({ section, price, isResale: false });
const spurs = [211.75, 25.63, 181.5, 205.7, 150.04, 242, 137.94, 272.25].map((p) => resale('127', p));
const upper = [36.3, 60, 70, 80, 90].map((p) => resale('224', p));

test('the Spurs row is held, and nothing else, at every setting tested', () => {
  for (const pct of [35, 40, 50]) {
    const v = priceGuard([...spurs, ...upper], pct);
    assert.deepEqual(v.map((x, i) => (x ? i : null)).filter((i) => i !== null), [1]);
    assert.equal(v[1].reason, 'section median');
    assert.equal(v[1].ref, 193.6);
    assert.equal(Math.round(v[1].ratio * 100), 13);
  }
});

test('below means strictly under the percentage of the middle price', () => {
  // middle price $100: at 50%, $49.99 is held and $50 is listed
  const section = [100, 100, 100, 100, 100].map((p) => resale('101', p));
  assert.equal(priceGuard([...section, resale('101', 49.99)], 50).at(-1).reason, 'section median');
  assert.equal(priceGuard([...section, resale('101', 50)], 50).at(-1), null);
});

test('standard and resale each follow their own percentage', () => {
  const section = [100, 100, 100, 100, 100].map((p) => standard('101', p));
  const cheap = [resale('101', 30), standard('101', 30)];
  const held = (pcts) => priceGuard([...section, ...cheap], pcts).slice(-2).map(Boolean);
  assert.deepEqual(held({ resale: 50, standard: 50 }), [true, true]);
  assert.deepEqual(held({ resale: 50, standard: 0 }), [true, false]);  // standard switched off
  assert.deepEqual(held({ resale: 0, standard: 50 }), [false, true]);  // resale switched off
  assert.deepEqual(held({ resale: 20, standard: 40 }), [false, true]); // 30% is under 40 but not under 20
});

test('an event can set each type; a type it leaves unset uses the default', () => {
  const defaults = { resale: 30, standard: 10 };
  assert.deepEqual(priceGuardPctsFor(null, defaults), defaults);
  assert.deepEqual(priceGuardPctsFor({ resale: null, standard: null }, defaults), defaults);
  assert.deepEqual(priceGuardPctsFor({ resale: 45, standard: null }, defaults), { resale: 45, standard: 10 });
  assert.deepEqual(priceGuardPctsFor({ resale: null, standard: 0 }, defaults), { resale: 30, standard: 0 });
  assert.deepEqual(priceGuardPctsFor(undefined, undefined), { resale: DEFAULT_PRICE_GUARD_PCT, standard: DEFAULT_PRICE_GUARD_PCT });
});

test('0 turns the guard off', () => {
  assert.deepEqual(priceGuard([...spurs, resale('127', 0)], 0), [...spurs, 0].map(() => null));
});

test('a listing with no price is held', () => {
  assert.deepEqual(priceGuard([resale('LOFT 4', 0), resale('127', NaN)], 40), [{ reason: 'no price' }, { reason: 'no price' }]);
});

test('a small section is compared with its whole level', () => {
  const v = priceGuard([resale('125', 20), ...spurs.map((l) => ({ ...l, section: '126' }))], 40);
  assert.equal(v[0].reason, 'level median');
});

test('a small section with no level is left alone', () => {
  assert.equal(priceGuard([...spurs, resale('LOFT 4', 9)], 40).at(-1), null);
});

test('the setting: unset is the default, 0 stays 0, out of range is clamped', () => {
  assert.equal(priceGuardPctFor(undefined), DEFAULT_PRICE_GUARD_PCT);
  assert.equal(priceGuardPctFor(null), DEFAULT_PRICE_GUARD_PCT);
  assert.equal(priceGuardPctFor(0), 0);
  assert.equal(priceGuardPctFor(35), 35);
  assert.equal(priceGuardPctFor(250), 100);
  // the default saved on the Export CSV page applies to events with no setting of their own
  assert.equal(priceGuardPctFor(null, 45), 45);
  assert.equal(priceGuardPctFor(35, 45), 35);
  assert.equal(priceGuardPctFor(null, 0), 0);
  assert.equal(priceGuardPctFor(null, undefined), DEFAULT_PRICE_GUARD_PCT);
});
