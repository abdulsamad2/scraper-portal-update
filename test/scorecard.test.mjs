// Tests for the event scorecard rules in lib/scorecard.
//
// Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';

import { scoreEvents, summarize, sortRows, filterRows, byType, byTiming, byLevel, byMarketplace, levelOf, insights, toCsv, periodOf, advise, outOfTen, speedWords, kpis, salesSeries, totalsBetween, bucketDays } from '../lib/scorecard.ts';

const NOW = Date.parse('2026-11-18T12:00:00Z');
const daysAgo = (n) => new Date(NOW - n * 86_400_000).toISOString();
const event = (id, extra = {}) => ({ _id: id, mapping_id: `m-${id}`, Event_Name: `Event ${id}`, createdAt: daysAgo(60), Event_DateTime: daysAgo(-10), ...extra });
const order = (id, total, ago, extra = {}) => ({ pos_event_id: `m-${id}`, total, order_date: daysAgo(ago), status: 'delivered', section: '101', ...extra });

const events = [event('a'), event('b'), event('c'), event('d', { createdAt: daysAgo(2) })];
const listings = new Map([['m-a', 500], ['m-b', 2000], ['m-c', 1500], ['m-d', 100]]);
const orders = [
  order('a', 400, 3), order('a', 600, 5, { section: '205' }), order('a', 900, 5, { status: 'rejected' }),
  order('b', 300, 90),
  { pos_event_id: null, total: 999, order_date: daysAgo(1), status: 'delivered' }, // no event link: ignored
];
const rows = scoreEvents(events, listings, orders, NOW);
const row = (id) => rows.find((r) => r.id === id);

test('an event with an order in the last 30 days is selling; failed orders are not revenue', () => {
  const a = row('a');
  assert.equal(a.status, 'selling');
  assert.equal(a.orders, 2);
  assert.equal(a.failed, 1);
  assert.equal(a.revenue, 1000);
  assert.equal(a.revenueRecent, 1000);
  assert.equal(a.revenuePerThousand, 2000); // $1,000 from 500 listings
  assert.deepEqual(a.sections.map((s) => s.section).sort(), ['101', '205']);
});

test('older orders only make an event quiet; none makes it never sold, unless it is new', () => {
  assert.equal(row('b').status, 'quiet');
  assert.equal(row('b').ordersRecent, 0);
  assert.equal(row('c').status, 'never');
  assert.equal(row('d').status, 'new');
  assert.equal(row('c').daysOut, 10);
});

test('the summary counts what never-sold events cost, and how few events earn half', () => {
  const s = summarize(rows);
  assert.deepEqual([s.events, s.selling, s.quiet, s.never, s.fresh], [4, 1, 1, 1, 1]);
  assert.equal(s.listings, 4100);
  assert.equal(s.listingsNeverSold, 1500); // the new event is not blamed
  assert.equal(s.revenueRecent, 1000);
  assert.equal(s.halfRevenueEvents, 1);
});

test('sorting: best revenue first, and "worst" puts the biggest unsold event first', () => {
  assert.equal(sortRows(rows, 'revenue')[0].id, 'a');
  assert.equal(sortRows(rows, 'worst')[0].id, 'c'); // no revenue, most listings among the unsold
  assert.equal(sortRows(rows, 'listings')[0].id, 'b');
});

test('the recent window follows the chosen period, and an event knows how long it has been active', () => {
  const wide = scoreEvents(events, listings, orders, NOW, 365);
  assert.equal(wide.find((r) => r.id === 'b').status, 'selling'); // its 90-day-old order now counts
  assert.equal(row('a').daysActive, 60);
  assert.equal(row('a').addedAt.slice(0, 10), '2026-09-19');
  assert.equal(periodOf('90'), 90);
  assert.equal(periodOf('7'), 30); // not an offered period
});

test('orders land in the right week of the trend, newest last', () => {
  const t = row('a').trend;
  assert.equal(t.length, 8);
  assert.equal(t.at(-1), 2); // both of its good orders were placed within the last 7 days
  assert.equal(t.reduce((x, y) => x + y, 0), 2);
});

test('filters match the page: status, type and a search of name or venue', () => {
  assert.deepEqual(filterRows(rows, { status: 'never' }).map((r) => r.id), ['c']);
  assert.deepEqual(filterRows(rows, { q: 'event B' }).map((r) => r.id), ['b']);
  assert.equal(filterRows(rows, { type: 'NFL' }).length, 0);
  assert.deepEqual(filterRows(rows, { advice: 'stop' }).map((r) => r.id), ['c']);
});

test('section names are read into levels', () => {
  assert.equal(levelOf('127'), '100 level');
  assert.equal(levelOf('C204'), '200 level');
  assert.equal(levelOf('FLR 3'), 'Floor / GA');
  assert.equal(levelOf('Club 12'), 'Club / premium');
  assert.equal(levelOf('7'), 'Sections 1-99');
  assert.equal(levelOf('BRAZOS'), 'Other names');
});

test('breakdowns: shares add up, failed orders are kept apart, timing compares orders with listings', () => {
  const types = byType(rows);
  assert.equal(types.length, 1);
  assert.equal(types[0].events, 4);
  assert.equal(Math.round(types[0].listingShare), 100);

  const timed = [
    { order_date: daysAgo(10), occurs_at: daysAgo(9), total: 100, status: 'delivered' },  // 1 day before
    { order_date: daysAgo(40), occurs_at: daysAgo(0), total: 300, status: 'delivered' },  // 40 days before
    { order_date: daysAgo(10), occurs_at: daysAgo(9), total: 50, status: 'rejected' },
  ];
  const timing = byTiming(rows, timed);
  assert.deepEqual(timing.map((t) => t.key), ['0-2 days', '3-6 days', '1-4 weeks', 'Over a month']);
  assert.equal(timing[0].orders, 1);
  assert.equal(timing[0].failed, 1);
  assert.equal(timing[3].orders, 1);
  assert.equal(timing[2].listings, 4100); // every test event is 10 days away
  assert.equal(Math.round(timing[0].orderShare), 50);

  const levels = byLevel(new Map([['127', 600], ['128', 400], ['224', 1000]]), [{ section: '127', total: 10, status: 'delivered' }]);
  assert.equal(levels.find((l) => l.key === '100 level').listings, 1000);
  assert.equal(levels.find((l) => l.key === '100 level').ordersPerTenThousand, 10);

  const markets = byMarketplace([{ marketplace: 'viagogo', total: 5, status: 'delivered' }, { marketplace: 'viagogo', status: 'problem' }, { total: 1, status: 'delivered' }]);
  assert.equal(markets.find((m) => m.key === 'viagogo').failed, 1);
  assert.ok(markets.find((m) => m.key === 'unknown'));
});

test('findings say what the numbers mean and what to do, in plain words', () => {
  const found = insights(rows, byType(rows), byTiming(rows, []));
  assert.match(found[0].text, /1 of your 4 events has never sold a single ticket\. It holds 4 in 10 of everything you list/);
  assert.ok(found.every((f) => f.text && f.action));
  assert.equal(outOfTen(81), '8 in 10');
  assert.equal(outOfTen(3), 'almost none');
  assert.equal(outOfTen(97), 'almost all');
  assert.equal(speedWords(3), '3 times faster than average');
  assert.equal(speedWords(14.2), '14 times faster than average');
  assert.equal(speedWords(1), 'about average');
  assert.equal(speedWords(0.5), 'about half as fast as average');
  assert.equal(speedWords(0.2), '5 times slower than average');
  assert.equal(speedWords(0), 'no sales');
});

test('each event gets a suggestion that follows from its own numbers', () => {
  assert.equal(advise(row('a')).key, 'keep');
  assert.equal(advise(row('b')).key, 'watch');
  assert.equal(advise(row('d')).key, 'new');
  assert.equal(advise(row('c')).key, 'stop'); // 60 days active, no sale, 10 days away
  const far = scoreEvents([event('f', { Event_DateTime: daysAgo(-90) })], new Map(), [], NOW)[0];
  assert.equal(advise(far).key, 'pause');
  assert.match(advise(far).reason, /still 90 days away/);
  const young = scoreEvents([event('y', { createdAt: daysAgo(12) })], new Map(), [], NOW)[0];
  assert.equal(advise(young).key, 'wait');
});

test('a group that sells faster than the rest says so', () => {
  const levels = byLevel(new Map([['127', 1000], ['224', 1000]]), [
    { section: '127', total: 1, status: 'delivered' }, { section: '127', total: 1, status: 'delivered' }, { section: '127', total: 1, status: 'delivered' },
    { section: '224', total: 1, status: 'delivered' },
  ]);
  assert.equal(levels.find((l) => l.key === '100 level').vsAverage, 1.5);
  assert.equal(levels.find((l) => l.key === '200 level').vsAverage, 0.5);
});

test('the CSV carries every row, with its suggestion', () => {
  const csv = toCsv([{ ...row('a'), name: 'Jets, Giants "derby"' }]);
  assert.match(csv.split('\n')[0], /^event,venue,type,/);
  assert.match(csv.split('\n')[0], /suggestion/);
  assert.match(csv, /"Jets, Giants ""derby"""/); // commas and quotes are escaped
  assert.match(csv, /,Keep,/);
  assert.equal(csv.trim().split('\n').length, 2);
});

test('headline numbers come with the period before, and the change between them', () => {
  const sold = [
    order('a', 400, 3), order('a', 600, 5),                 // this 30 days: $1,000 from 2
    order('b', 500, 40),                                     // the 30 days before: $500 from 1
    order('a', 100, 4, { status: 'rejected' }),              // failed, this period
    { pos_event_id: 'gone', total: 250, order_date: daysAgo(2), status: 'delivered' }, // an event no longer listed still counts as a sale
  ];
  const k = kpis(sold, events, 30, NOW);
  assert.equal(k.revenue.current, 1250);
  assert.equal(k.revenue.previous, 500);
  assert.equal(k.revenue.change, 150);
  assert.equal(k.orders.current, 3);
  assert.equal(k.failRate.current, 25);       // 1 failed of 4 attempted
  assert.equal(k.failRate.change, null);      // nothing failed before, so nothing to compare
  assert.equal(k.eventsEarning.current, 1);   // only event a is listed and sold
  assert.equal(k.eventsEarning.previous, 1);  // event b sold in the period before
  assert.equal(totalsBetween(sold, NOW - 30 * 86_400_000, NOW + 1).average, 1250 / 3);
});

test('the trend is drawn daily for a month, weekly for a quarter, monthly for a year', () => {
  assert.deepEqual([30, 90, 365].map(bucketDays), [1, 7, 30]);
  const daily = salesSeries([order('a', 100, 0.5), order('a', 50, 0.5, { status: 'problem' }), order('a', 70, 29.5), order('a', 999, 31)], 30, NOW);
  assert.equal(daily.length, 30);
  assert.equal(daily.at(-1).revenue, 100);
  assert.equal(daily.at(-1).failed, 1);
  assert.equal(daily[0].revenue, 70);
  assert.equal(daily.reduce((n, b) => n + b.revenue, 0), 170); // the sale 31 days ago is outside
  assert.equal(salesSeries([], 90, NOW).length, 13);
  assert.equal(salesSeries([], 365, NOW).length, 13);
});
