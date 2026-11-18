// Tests for the event scorecard rules in lib/scorecard.
//
// Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';

import { isFailed, scoreEvents, summarize, sortRows, filterRows, levelOf, byMarketplace, toCsv, saleSizes, periodOf, totalsIn, monthly } from '../lib/scorecard.ts';

const NOW = Date.parse('2026-11-18T12:00:00Z');
const daysAgo = (n) => new Date(NOW - n * 86_400_000).toISOString();
const event = (id, extra = {}) => ({ _id: id, mapping_id: `m-${id}`, Event_Name: `Event ${id}`, createdAt: daysAgo(60), Event_DateTime: daysAgo(-10), ...extra });
const order = (id, total, ago, extra = {}) => ({ pos_event_id: `m-${id}`, total, order_date: daysAgo(ago), status: 'delivered', section: '101', ...extra });

const events = [event('a'), event('b'), event('c', { createdAt: daysAgo(90) }), event('d', { createdAt: daysAgo(2) })];
const listings = new Map([['m-a', 500], ['m-b', 2000], ['m-c', 1500], ['m-d', 100]]);
const orders = [
  order('a', 400, 3), order('a', 600, 5, { section: '205' }), order('a', 900, 5, { status: 'rejected' }),
  order('b', 300, 45), order('b', 200, 50, { status: 'rejected' }), order('b', 100, 51, { status: 'rejected' }),
  { pos_event_id: null, total: 999, order_date: daysAgo(1), status: 'delivered' }, // no event link: ignored
];
const rows = scoreEvents(events, listings, orders, NOW);
const row = (id) => rows.find((r) => r.id === id);

test('sales since listing are counted per event; failed ones are kept apart with their value', () => {
  const a = row('a');
  assert.equal(a.orders, 2);
  assert.equal(a.revenue, 1000);
  assert.equal(a.failed, 1);
  assert.equal(a.failedValue, 900);
  assert.equal(Math.round(a.failRate), 33); // 1 failed of 3 attempted
  assert.equal(a.avgSale, 500);
  assert.deepEqual(a.sections.map((s) => s.section).sort(), ['101', '205']);
});

test('each event knows when it was listed and how long ago', () => {
  assert.equal(row('a').addedAt.slice(0, 10), '2026-09-19');
  assert.equal(row('a').daysActive, 60);
  assert.equal(row('c').daysActive, 90);
  assert.equal(row('a').daysOut, 10);
});

test('status: selling now, sold before, never sold, or too new to judge', () => {
  assert.deepEqual(['a', 'b', 'c', 'd'].map((id) => row(id).status), ['selling', 'quiet', 'never', 'new']);
});

test('the summary adds up sales, failures and what never-sold events carry', () => {
  const s = summarize(rows);
  assert.deepEqual([s.events, s.sold, s.sellingNow, s.never, s.fresh], [4, 2, 1, 1, 1]);
  assert.equal(s.orders, 3);
  assert.equal(s.revenue, 1300);
  assert.equal(s.failed, 3);
  assert.equal(s.failedValue, 1200);
  assert.equal(s.listings, 4100);
  assert.equal(s.listingsNeverSold, 1500); // the new event is not blamed
  assert.equal(Math.round(s.avgSale), 433); // $1,300 over 3 sales
  assert.equal(s.failRate, 50);               // 3 failed of 6 attempted
});

test('tabs and search pick the right events', () => {
  assert.deepEqual(filterRows(rows, { view: 'sold' }).map((r) => r.id).sort(), ['a', 'b']);
  assert.deepEqual(filterRows(rows, { view: 'never' }).map((r) => r.id), ['c']);
  assert.deepEqual(filterRows(rows, { view: 'failed' }).map((r) => r.id).sort(), ['a', 'b']);
  assert.deepEqual(filterRows(rows, { q: 'event B' }).map((r) => r.id), ['b']);
  assert.equal(filterRows(rows, {}).length, 4);
});

test('sorting: most money, most failures, listed longest', () => {
  assert.equal(sortRows(rows, 'money')[0].id, 'a');
  assert.equal(sortRows(rows, 'average')[0].id, 'a'); // $500 a sale against $300
  assert.equal(sortRows(rows, 'failed')[0].id, 'b');      // 2 failures
  assert.equal(sortRows(rows, 'listedLongest')[0].id, 'c');
  assert.equal(sortRows(rows, 'lastSale')[0].id, 'a');
});

test('section names are read into levels', () => {
  assert.equal(levelOf('127'), '100 level');
  assert.equal(levelOf('C204'), '200 level');
  assert.equal(levelOf('FLR 3'), 'Floor / GA');
  assert.equal(levelOf('Club 12'), 'Club / premium');
  assert.equal(levelOf('7'), 'Sections 1-99');
  assert.equal(levelOf('BRAZOS'), 'Other names');
});

test('sales by marketplace keep failures apart and share adds to 100', () => {
  const m = byMarketplace([{ marketplace: 'viagogo', total: 5, status: 'delivered' }, { marketplace: 'viagogo', status: 'rejected' }, { total: 1, status: 'delivered' }]);
  assert.equal(m.find((x) => x.key === 'viagogo').failed, 1);
  assert.equal(m.reduce((n, x) => n + x.orderShare, 0), 100);
  assert.ok(m.find((x) => x.key === 'unknown'));
});

test('the CSV carries every row and escapes commas and quotes', () => {
  const csv = toCsv([{ ...row('a'), name: 'Jets, Giants "derby"' }]);
  assert.match(csv.split('\n')[0], /^event,venue,type,event_date,listed_since,days_listed/);
  assert.doesNotMatch(csv.split('\n')[0], /money|revenue/); // shares and averages, not totals
  assert.match(csv, /"Jets, Giants ""derby"""/);
  assert.equal(csv.trim().split('\n').length, 2);
});

test('sales are split into small, medium and big by seats bought at once', () => {
  const sizes = saleSizes([
    { quantity: 1, total: 100, status: 'delivered' }, { quantity: 2, total: 200, status: 'delivered' },
    { quantity: 4, total: 800, status: 'delivered' }, { quantity: 8, total: 1600, status: 'delivered' },
    { quantity: 6, total: 999, status: 'rejected' }, // failed sales are not counted
  ]);
  assert.deepEqual(sizes.map((z) => z.sales), [2, 1, 1]);
  assert.deepEqual(sizes.map((z) => z.share), [50, 25, 25]);
  assert.deepEqual(sizes.map((z) => z.avgSale), [150, 800, 1600]);
});

test('periods: since listed, the last 3 or 6 calendar months, or one month', () => {
  assert.equal(periodOf(undefined, NOW).key, '2026-11'); // opens on this month
  assert.equal(periodOf('all', NOW).key, 'all');
  assert.equal(periodOf('nonsense', NOW).key, 'all');
  const three = periodOf('3m', NOW);
  assert.equal(new Date(three.from).toISOString().slice(0, 10), '2026-09-01');
  assert.equal(three.label, 'Last 3 months (September – November)');
  assert.equal(new Date(periodOf('6m', NOW).from).toISOString().slice(0, 10), '2026-06-01');
  const oct = periodOf('2026-10', NOW);
  assert.equal(oct.label, 'October 2026');
  assert.equal(new Date(oct.from).toISOString(), '2026-10-01T00:00:00.000Z');
  assert.equal(new Date(oct.to).toISOString(), '2026-11-01T00:00:00.000Z');
});

test('in a period, only its sales count, but an event that sold before is not "never sold"', () => {
  const nov = periodOf('2026-11', NOW);
  const b = scoreEvents(events, listings, orders, NOW, nov).find((r) => r.id === 'b');
  assert.equal(b.orders, 0);          // its one sale was in early October
  assert.equal(b.failed, 0);
  assert.equal(b.status, 'quiet');    // still has sold before
  assert.ok(b.lastOrderAt);           // and still knows when
  const a = scoreEvents(events, listings, orders, NOW, nov).find((r) => r.id === 'a');
  assert.equal(a.orders, 2);
  assert.equal(a.failed, 1);
});

test('totals count every order in a window, and months run calendar to calendar', () => {
  const t = totalsIn(orders, periodOf('2026-11', NOW).from, periodOf('2026-11', NOW).to);
  assert.equal(t.orders, 4);   // 3 for event a, plus one with no event link: all orders count here
  assert.equal(t.failed, 1);
  assert.equal(t.failRate, 25);
  const months = monthly(orders, 3, NOW);
  assert.deepEqual(months.map((m) => m.key), ['2026-11', '2026-10', '2026-09']);
  assert.equal(months[0].current, true);
  assert.deepEqual(months.map((m) => m.orders), [4, 1, 2]); // event b: one sale on Oct 4, two failed on Sep 28-29
  assert.equal(months[2].failed, 2);
});

test('only a rejected sale is failed; a delivery problem still counts as a sale', () => {
  assert.equal(isFailed('rejected'), true);
  for (const st of ['delivery_problem', 'problem', 'delivered', 'pending', undefined]) assert.equal(isFailed(st), false);
});
