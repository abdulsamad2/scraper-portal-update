// The learned selling forecast (lib/sellModel). Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { learnSelling, expectedPerDay, forecastEvents, checkSelling, sellThrough } from '../lib/sellModel.ts';

// 300 events over 14 days. Close-in events sell 10× as fast per listing as far-out ones; event e0 sells nothing, e1 five times its kind.
const date = (i) => new Date(Date.UTC(2026, 10, 1 + i)).toISOString().slice(0, 10);
const rows = [];
for (let e = 0; e < 300; e++) for (let d = 0; d < 14; d++) {
  const daysOut = (e % 2 ? 5 : 45) + 14 - d, listings = 400;
  const base = (daysOut < 14 ? 0.5 : 0.05) * (e === 0 ? 0 : e === 1 ? 5 : 1);
  // a fixed pattern, not random: one order every 1/base days
  const orders = base ? Math.floor((d + 1 + (e % 7)) * base) - Math.floor((d + (e % 7)) * base) : 0;
  rows.push({ id: `e${e}`, date: date(d), daysOut, kind: 'NBA', listings, avgPrice: 100, orders });
}

test('it learns how fast events like this sell, from the days on record', () => {
  const m = learnSelling(rows);
  assert.ok(m && m.eventDays === 4200);
  const near = expectedPerDay(m, { daysOut: 9, kind: 'NBA', listings: 400, avgPrice: 100 }), far = expectedPerDay(m, { daysOut: 50, kind: 'NBA', listings: 400, avgPrice: 100 });
  assert.ok(near / far > 5, `close-in events sell far faster, got ${near / far}`);
  assert.ok(Math.abs(expectedPerDay(m, { daysOut: 50, kind: 'NBA', listings: 800, avgPrice: 100 }) / far - 2) < 0.01, 'twice the listings, twice the orders');
  assert.equal(learnSelling(rows.slice(0, 500)), null, 'too little to learn from');
});

test("each event is judged against events like it, and its own record moves the forecast", () => {
  const m = learnSelling(rows), f = forecastEvents(m, rows, date(13));
  const dead = f.get('e0'), star = f.get('e1'), usual = f.get('e3');
  assert.equal(star.verdict, 'ahead');
  assert.ok(star.pace > 2.5 && usual.pace > 0.7 && usual.pace < 1.4, `paces ${star.pace} ${usual.pace}`);
  assert.equal(f.get('e2').verdict ?? f.get('e4').verdict, null);
  assert.ok(star.next7 > usual.next7 * 2 && star.chance > usual.chance);
  assert.ok(dead.pace < 1 && dead.next7 < dead.next7 / dead.pace, 'no sales pulls its forecast below its kind');
  for (const x of f.values()) assert.ok(x.chance >= 0 && x.chance <= 1 && x.next7 >= 0);
  // An event with nothing on record for the last days is off sale: no forecast
  assert.equal(forecastEvents(m, rows.filter((r) => r.id !== 'e9' || r.date < date(8)), date(13)).has('e9'), false);
});

test('it checks itself on its newest week', () => {
  const groups = checkSelling(rows, date(13), 5);
  assert.equal(groups.length, 4);
  assert.equal(groups.reduce((n, g) => n + g.events, 0), 300);
  assert.ok(groups[0].actual / groups[0].events > groups[3].actual / groups[3].events, 'the ones it rated highest did sell more');
  assert.equal(checkSelling(rows.filter((r) => r.date < date(6)), date(5)), null, 'too few days to hold a week back');
});

test('where listings sat and where orders came from is counted by kind and by days to the event', () => {
  const r = (id, daysOut, kind, listings, orders) => ({ id, date: '2026-12-01', daysOut, kind, listings, avgPrice: 100, orders });
  const s = sellThrough([r('a', 2, 'NFL', 100, 4), r('a', 1.5, 'NFL', 100, 2), r('b', 40, 'NBA', 800, 1), r('c', 40, 'NBA', 0, 9), r('d', -3, 'NBA', 50, 9)]);
  assert.deepEqual(s.kinds, [{ key: 'NFL', listingDays: 200, orders: 6, events: 1 }, { key: 'NBA', listingDays: 800, orders: 1, events: 1 }]);
  assert.deepEqual(s.days.map((d) => d.key), ['1-3', '30-60']);
  assert.deepEqual([s.listingDays, s.orders], [1000, 7]);
  assert.deepEqual(s.daily, [{ date: '2026-12-01', listed: 3, selling: 3 }]);
});
