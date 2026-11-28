// How an order's seats behaved before it sold (lib/dropLinkRules). Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { activityLevel } from '../lib/dropLinkRules.ts';

const H = 3600e3, sold = 100 * H;
const d = (kind, hoursBefore, extra = {}) => ({ kind, detectedAt: sold - hoursBefore * H, goneAt: null, oldPrice: null, listPrice: null, ...extra });

test('no drop in the 48 hours before is "No drop seen"; older ones do not count', () => {
  assert.equal(activityLevel(sold, []).level, 'No drop seen');
  assert.equal(activityLevel(sold, [d('new_seats', 60)]).level, 'No drop seen');
});

test('new seats split at one hour before the sale', () => {
  const a = activityLevel(sold, [d('new_seats', 0.5)]);
  assert.equal(a.level, 'New seats, under 1 hour before');
  assert.equal(a.minutesBefore, 30);
  assert.equal(activityLevel(sold, [d('new_seats', 5)]).level, 'New seats, 1–48 hours before');
});

test('a price cut wins and reports its depth; a vanish wins over plain new seats', () => {
  const a = activityLevel(sold, [d('new_seats', 2), d('price_cut', 10, { oldPrice: 200, listPrice: 120 })]);
  assert.equal(a.level, 'Price cut in the 48 hours before');
  assert.equal(a.cutPct, 40);
  assert.equal(a.drops, 2);
  const v = activityLevel(sold, [d('new_seats', 3, { goneAt: sold - 2 * H })]);
  assert.equal(v.level, 'Seats vanished and came back');
  assert.equal(v.vanishes, 1);
});

test('a drop after the sale is ignored', () => {
  assert.equal(activityLevel(sold, [d('price_cut', -1)]).level, 'No drop seen');
});
