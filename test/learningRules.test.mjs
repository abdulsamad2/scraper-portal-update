// The learning record's rules (lib/learningRules). Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { markupChanges, gradeNla, gradeSelling } from '../lib/learningRules.ts';

test('a markup record is written for a new event and for a change, and not when nothing moved', () => {
  const at = new Date('2026-12-01T00:00:00Z'), now = new Date('2026-12-05T00:00:00Z');
  const last = new Map([['1', { base: 30, standard: -15, resale: -8, broker: -15, at }], ['2', { base: 25, standard: 0, resale: 0, broker: 0, at }]]);
  const out = markupChanges([
    { mapping_id: '1', priceIncreasePercentage: 30, standardMarkupAdjustment: -15, resaleMarkupAdjustment: -8, brokerMarkupAdjustment: -15 }, // unchanged
    { mapping_id: '2', priceIncreasePercentage: 25, resaleMarkupAdjustment: 3 },                                                              // resale raised
    { mapping_id: '3', priceIncreasePercentage: 21 },                                                                                        // never seen
  ], last, now);
  assert.deepEqual(out.map((c) => c._id), [`2:${at.getTime()}`, '3:first']);
  assert.deepEqual([out[0].resale, out[0].from.resale, out[1].from], [3, 0, null]);
});

test('past predictions are graded only once their outcome is known', () => {
  const nla = gradeNla([{ order_id: 'a', level: 'high' }, { order_id: 'b', level: 'high' }, { order_id: 'c', level: null }, { order_id: 'd', level: 'medium' }],
    new Map([['a', 'rejected'], ['b', 'delivered'], ['c', 'confirmed'], ['d', 'invoiced']])); // d is still open
  assert.deepEqual(nla, { high: { orders: 2, nlas: 1 }, medium: { orders: 0, nlas: 0 }, none: { orders: 1, nlas: 0 } });

  const sell = gradeSelling([{ mapping_id: 'e', date: '2026-12-01', next7: 2.5, chance: 0.8 }, { mapping_id: 'f', date: '2026-12-01', next7: 0.2, chance: 0.1 }, { mapping_id: 'e', date: '2026-12-06', next7: 9, chance: 0.9 }],
    new Map([['2026-12-01:e', 5], ['2026-12-02:e', 1], ['2026-12-08:e', 2], ['2026-12-09:e', 7]]), '2026-12-10');
  // the day of the forecast and the day after its week are not counted; the Dec 6 forecast is still running
  assert.deepEqual(sell, { events: 2, forecast: 2.7, actual: 3, likely: 1, likelySold: 1 });
});
