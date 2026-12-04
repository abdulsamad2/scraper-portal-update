// Tests for the event scorecard rules in lib/scorecard.
//
// Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';

import { isFailed, scoreEvents, summarize, sortRows, filterRows, levelOf, byMarketplace, toCsv, saleSizes, periodOf, compareWith, totalsIn, monthly, forMarket, byCategory, ticketTypeOf, byTicketType, byQuantity, compareMarkets, stockChange, monthKey } from '../lib/scorecard.ts';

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
  assert.deepEqual(['a', 'b', 'c', 'd'].map((id) => row(id).status), ['selling', 'quiet', 'dead', 'new']);
  // 7–13 days without a sale is "no sale yet"; 14+ is an exclude candidate
  const [ten, fourteen] = scoreEvents([event('t', { createdAt: daysAgo(10) }), event('f', { createdAt: daysAgo(14) })], new Map(), [], NOW);
  assert.equal(ten.status, 'never');
  assert.equal(fourteen.status, 'dead');
  assert.deepEqual(filterRows([ten, fourteen], { view: 'exclude' }).map((r) => r.id), ['f']);
  assert.deepEqual(filterRows([ten, fourteen], { view: 'never' }).map((r) => r.id), ['t', 'f']);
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
  assert.match(csv.split('\n')[0], /^event,venue,category,event_date,activated,days_active/);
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
  // Months turn over at midnight US Eastern: 04:00 UTC while daylight time runs, 05:00 after it ends
  assert.equal(new Date(oct.from).toISOString(), '2026-10-01T04:00:00.000Z');
  assert.equal(new Date(oct.to).toISOString(), '2026-11-01T04:00:00.000Z');
  assert.equal(new Date(periodOf('2026-12', NOW).from).toISOString(), '2026-12-01T05:00:00.000Z');
  // An order at 9pm Eastern on 31 October is 01:00 UTC on 1 November: it is an October order
  assert.equal(monthKey(Date.parse('2026-11-01T01:00:00Z')), '2026-10');
  assert.equal(monthKey(Date.parse('2026-11-01T04:00:00Z')), '2026-11');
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

test('activation date wins over createdAt, and a recent activation is new even after a sale', () => {
  const r = scoreEvents(
    [event('x', { createdAt: daysAgo(200), scrapingStartedAt: daysAgo(3) })],
    new Map(), [order('x', 100, 1, { marketplace: 'stubhub' }), order('x', 50, 2, { marketplace: 'vivid' }), order('x', 70, 2, { marketplace: 'stubhub' })], NOW,
  )[0];
  assert.equal(r.daysActive, 3);
  assert.equal(r.isNew, true);
  assert.equal(r.status, 'selling');
  assert.deepEqual(r.marketplaces, [{ key: 'stubhub', orders: 2 }, { key: 'vivid', orders: 1 }]);
  assert.deepEqual(filterRows([r, row('a')], { age: 'new' }).map((x) => x.id), ['x']);
  assert.deepEqual(filterRows([r, row('a')], { age: 'months' }).map((x) => x.id), ['a']); // 60 days
  assert.equal(filterRows([r, row('a')], { age: 'bogus' }).length, 2);
});

test('"30d" is a rolling 30 days ending now', () => {
  const p = periodOf('30d', NOW);
  assert.equal(p.from, NOW - 30 * 86_400_000);
  assert.equal(p.to, Infinity);
});

test('"7d" is a rolling 7 days ending now, compared with the 7 days before', () => {
  const p = periodOf('7d', NOW);
  assert.equal(p.from, NOW - 7 * 86_400_000);
  assert.equal(p.to, Infinity);
  assert.deepEqual(compareWith(p, NOW), { from: NOW - 14 * 86_400_000, to: NOW - 7 * 86_400_000, label: 'vs the 7 days before' });
});

test('a market filter keeps only that market, with blanks as unknown', () => {
  const os = [{ marketplace: 'stubhub' }, { marketplace: 'vivid' }, {}];
  assert.equal(forMarket(os, 'stubhub').length, 1);
  assert.equal(forMarket(os, 'unknown').length, 1);
  assert.equal(forMarket(os, '').length, 3);
});

test('categories: sales, hit rate and share per category; filter narrows to one', () => {
  const rs = scoreEvents([event('a', { eventType: 'NFL' }), event('b', { eventType: 'NFL' }), event('c')], listings, orders, NOW);
  const cats = byCategory(rs);
  assert.deepEqual(cats.map((c) => c.key), ['NFL', 'Untyped']);
  assert.equal(cats[0].events, 2);
  assert.equal(cats[0].hitRate, 100);
  assert.equal(cats[0].share, 100);
  assert.equal(cats[1].never, 1);
  // What one listing earns: the kind's revenue over the listings we carry for it
  assert.equal(cats[0].listings, 2500, 'events a and b carry 500 + 2000 listings');
  assert.equal(cats[0].perListing, cats[0].revenue / 2500);
  assert.ok(cats[0].perListing > 0);
  assert.equal(cats[1].perListing, 0, 'no orders: a listing earned nothing');
  assert.equal(byCategory([]).length, 0);
  assert.deepEqual(filterRows(rs, { category: 'Untyped' }).map((r) => r.id), ['c']);
});

test('ticket type reads Automatiq order tags and our listing tags alike', () => {
  assert.equal(ticketTypeOf('RESALE,BROKER'), 'Resale · broker');
  assert.equal(ticketTypeOf('Broker'), 'Resale · broker');
  assert.equal(ticketTypeOf('RESALE,FAN,INVENTORY'), 'Resale · fan');
  assert.equal(ticketTypeOf('resale fan inventory'), 'Resale · fan');
  assert.equal(ticketTypeOf('STANDARD'), 'Standard');
  assert.equal(ticketTypeOf('GA_STANDARD'), 'Standard');
  assert.equal(ticketTypeOf(''), null);
  const t = byTicketType([{ tags: 'STANDARD' }, { tags: 'Broker' }, { tags: '' }, { tags: 'STANDARD', status: 'rejected' }],
    new Map([['Standard', 30], ['Resale · broker', 10]]));
  assert.equal(t.sales, 3);
  assert.equal(t.tagged, 2);
  assert.equal(t.rows[0].saleShare, 50);
  assert.equal(t.rows[0].listingShare, 75);
});

test('quantities bucket 8 and up together and compare with what we list', () => {
  const q = byQuantity([{ quantity: 2, total: 100 }, { quantity: 2, total: 300 }, { quantity: 11, total: 50 }], new Map([[2, 1], [4, 3]]));
  assert.equal(q[1].sales, 2);
  assert.equal(q[1].avgSale, 200);
  assert.equal(q[7].sales, 1);
  assert.equal(q[3].listingShare, 75);
});

test('markets compared: size, failures, lead time, and which end of the price range they take', () => {
  const at = (d) => new Date(NOW - d * 86_400_000).toISOString();
  const o = (mk, unit, extra = {}) => ({ pos_event_id: 'e1', marketplace: mk, quantity: 2, total: unit * 2, order_date: at(10), occurs_at: at(0), ...extra });
  const orders = [o('go', 50), o('go', 60), o('vivid', 200), o('vivid', 250), o('vivid', 300), o('go', 55, { status: 'rejected' })];
  // pricePosition needs 10 ranked sales; repeat the event to get there
  const many = [0, 1, 2, 3].flatMap((i) => orders.map((x) => ({ ...x, pos_event_id: `e${i}` })));
  const m = compareMarkets(many, new Map([['e0', 'NBA'], ['e1', 'NBA'], ['e2', 'NHL'], ['e3', 'NBA']]));
  const go = m.find((x) => x.key === 'go'), vivid = m.find((x) => x.key === 'vivid');
  assert.equal(go.sales, 8);
  assert.equal(go.failed, 4);
  assert.equal(Math.round(go.failRate), 33);
  assert.equal(go.avgTicket, 55);
  assert.equal(go.leadDays, 10);
  assert.equal(go.topCategory, 'NBA');
  assert.equal(go.pricePosition, null); // 8 ranked sales: too few to say
  assert.ok(vivid.pricePosition > 70, String(vivid.pricePosition)); // 12 ranked: takes the dearest seats
});

test('stock change between daily snapshots: down, flat or up, and needs two days', () => {
  assert.equal(stockChange({ date: '2026-11-21', seats: 100 }, { date: '2026-11-21', seats: 50 }), null);
  assert.equal(stockChange(null, { date: '2026-11-21', seats: 50 }), null);
  const down = stockChange({ date: '2026-11-21', seats: 200 }, { date: '2026-11-25', seats: 140 });
  assert.equal(down.trend, 'down');
  assert.equal(Math.round(down.pct), -30);
  assert.equal(down.days, 4);
  assert.equal(stockChange({ date: '2026-11-21', seats: 100 }, { date: '2026-11-22', seats: 97 }).trend, 'flat');
  assert.equal(stockChange({ date: '2026-11-21', seats: 100 }, { date: '2026-11-22', seats: 120 }).trend, 'up');
});

test('byLeadTime: sales by days before the event, against where today\'s listings sit', async () => {
  const { byLeadTime } = await import('../lib/scorecard.ts');
  const sale = (daysBefore, total, status = 'delivered') => ({ status, total, order_date: new Date(Date.UTC(2026, 10, 30 - daysBefore)), occurs_at: new Date(Date.UTC(2026, 10, 30)) });
  const rows = [{ daysOut: 2, listings: 100 }, { daysOut: 100, listings: 300 }, { daysOut: -1, listings: 50 }, { daysOut: null, listings: 50 }];
  const out = byLeadTime(rows, [sale(1, 100), sale(2, 300), sale(1, 999, 'rejected'), sale(95, 600), { status: 'delivered', total: 5 }]);
  const near = out.find((b) => b.key === '0-3'), far = out.find((b) => b.key === '90+');
  assert.equal(near.sales, 2, 'the rejected sale and the one without dates are left out');
  assert.equal(Math.round(near.saleShare), 67); assert.equal(near.revenueShare, 40); assert.equal(near.avgSale, 200);
  assert.equal(near.events, 1); assert.equal(near.listingShare, 25, 'passed and undated events are not inventory');
  assert.equal(far.listingShare, 75); assert.equal(far.sales, 1);
  assert.ok(near.pull > 2.6 && near.pull < 2.7, 'two thirds of sales from a quarter of the listings');
  assert.equal(out.find((b) => b.key === '7-14').pull, null, 'no listings there: nothing to compare');
});

// Profit from matched purchases, and selling speed
import { profitOf, velocity } from '../lib/scorecard.ts';
import { matchCosts } from '../lib/orderCost.ts';

test('an order takes the cost of the purchase made for it, and only that one', () => {
  const o = (extra = {}) => ({ event_name: 'Detroit Red Wings at Nashville Predators', occurs_at: '2026-12-26T18:00:00Z', order_date: '2026-12-01T10:00:00Z', section: 'Lower Level 101', row: 'K', quantity: 2, status: 'delivered', ...extra });
  const p = (extra = {}) => ({ eventNameNorm: 'nashville predators vs detroit red wings', eventDay: '2026-12-26', section: '101', row: 'K', quantity: 2, amount: 250, purchaseDate: '2026-12-01T10:06:00Z', ...extra });
  assert.deepEqual(matchCosts([o()], [p()]), [250]);
  assert.deepEqual(matchCosts([o(), o({ order_date: '2026-12-01T11:00:00Z' })], [p()]), [250, null], 'one purchase fills one order');
  assert.deepEqual(matchCosts([o()], [p({ eventNameNorm: 'pentatonix' })]), [null], 'another event on the same day');
  assert.deepEqual(matchCosts([o()], [p({ quantity: 4 })]), [null]);
  assert.deepEqual(matchCosts([o()], [p({ amount: 0 })]), [null], 'a purchase with no amount is no cost');
  assert.deepEqual(matchCosts([o()], [p({ purchaseDate: '2026-11-20T10:00:00Z' })]), [null], 'bought before the order: not for it');
  assert.deepEqual(matchCosts([o({ status: 'rejected' })], [p()]), [null]);
  assert.deepEqual(matchCosts([o()], [p({ eventDay: '2026-12-27' })]), [250], 'a late game stored a day apart');
});

test('profit counts only orders with a known cost and says how many', () => {
  const r = profitOf([{ total: 110, cost: 100, status: 'delivered' }, { total: 500, status: 'delivered' }, { total: 90, cost: 80, status: 'rejected' }]);
  assert.equal(r.sold, 2); assert.equal(r.known, 1); assert.equal(r.profit, 10); assert.equal(r.coverage, 50);
  assert.ok(Math.abs(r.margin - 100 / 11) < 1e-9);
  assert.equal(profitOf([]).margin, null);
});

test('selling speed compares the last 7 days with the 7 before', () => {
  const at = (d) => new Date(NOW - d * 86_400_000).toISOString();
  const mk = (id, d, status = 'delivered') => ({ pos_event_id: id, event_name: id, order_date: at(d), status });
  const v = velocity([mk('up', 1), mk('up', 2), mk('up', 3), mk('up', 9), mk('down', 8), mk('down', 9), mk('down', 10), mk('few', 1), mk('up', 1, 'rejected'), mk('old', 20), mk('old', 21), mk('old', 22),
    ...[8, 9, 10].map((d) => ({ ...mk('played', d), occurs_at: at(2) }))], NOW);
  assert.deepEqual(v.map((e) => [e.key, e.now, e.before, e.change]).sort(), [['down', 0, 3, -3], ['up', 3, 1, 2]]);
});

// What a data check of the page showed was needed: the middle order, how few events carry revenue, and selling speed against the usual build-up
import { medianOrder, concentration, leadLift, buyingTimes, busiestHours } from '../lib/scorecard.ts';

test('the middle order is not moved by one very large order', () => {
  const o = (total, status = 'delivered') => ({ total, status });
  assert.equal(medianOrder([o(100), o(200), o(300), o(30000)]), 250);
  assert.equal(medianOrder([o(100), o(200), o(300)]), 200);
  assert.equal(medianOrder([o(100), o(9999, 'rejected')]), 100);
  assert.equal(medianOrder([]), null);
});

test('concentration counts the events that bring half of revenue', () => {
  const o = (id, total) => ({ pos_event_id: id, total, status: 'delivered' });
  assert.deepEqual(concentration([o('a', 500), o('b', 300), o('c', 100), o('d', 100)]), { events: 4, half: 1 });
  assert.deepEqual(concentration([o('a', 100), o('b', 100), o('c', 100), o('d', 100)]), { events: 4, half: 2 });
  assert.deepEqual(concentration([]), { events: 0, half: 0 });
});

test('selling speed is judged against the usual build-up toward the date', () => {
  const at = (d) => new Date(NOW - d * 86_400_000).toISOString();
  // History: 60 orders in the final week, 20 in the week before it, 20 in the one before that
  const hist = (lead, n) => Array.from({ length: n }, () => ({ pos_event_id: 'h', status: 'delivered', order_date: at(100 + lead), occurs_at: at(100) }));
  const lift = leadLift([...hist(2, 60), ...hist(9, 20), ...hist(16, 20)]);
  assert.equal(lift(0.5), 3); assert.equal(lift(3), 1); assert.equal(lift(30), null, 'too little history that far out');
  const mk = (id, d, out) => ({ pos_event_id: id, event_name: id, order_date: at(d), status: 'delivered', occurs_at: at(-out) });
  // Both went from 2 orders to 4. On the eve of the event 6 were to be expected: behind. Three days out, 2: ahead.
  const v = velocity([mk('close', 1, 0.5), mk('close', 2, 0.5), mk('close', 3, 0.5), mk('close', 4, 0.5), mk('close', 8, 0.5), mk('close', 9, 0.5),
    mk('far', 1, 3), mk('far', 2, 3), mk('far', 3, 3), mk('far', 4, 3), mk('far', 8, 3), mk('far', 9, 3)], NOW, 7, 3, lift);
  const by = Object.fromEntries(v.map((e) => [e.key, e]));
  assert.equal(by.close.expected, 6); assert.equal(by.close.ahead, -2);
  assert.equal(by.far.expected, 2); assert.equal(by.far.ahead, 2);
});

test('when buyers buy: weekday and hour in US Eastern time', () => {
  // 2026-11-21 is a Saturday; 01:30 UTC on the 22nd is still Saturday evening, 8:30 pm, in New York
  const b = buyingTimes([{ order_date: '2026-11-22T01:30:00Z', status: 'delivered' }, { order_date: '2026-11-22T01:40:00Z', status: 'rejected' }]);
  assert.equal(b.total, 1); assert.equal(b.weekdays[6], 1); assert.equal(b.hours[20], 1);
  const hours = Array(24).fill(0); hours[23] = 5; hours[0] = 5; hours[12] = 2;
  assert.deepEqual(busiestHours(hours, 2), { from: 23, share: (10 / 12) * 100 });
  assert.equal(busiestHours(Array(24).fill(0)), null);
});

test('a period is compared with the same days before it, not a whole month', () => {
  const at = (iso) => new Date(iso).getTime(), day = (t) => new Date(t).toISOString();
  // December 4, 10:00 Eastern: December 1-4 so far meets November 1-4, to the same hour
  const now = at('2026-12-04T15:00:00Z');
  const dec = compareWith(periodOf(undefined, now), now);
  assert.equal(day(dec.from), '2026-11-01T04:00:00.000Z');
  assert.equal(day(dec.to), '2026-11-04T15:00:00.000Z'); // the same clock time, across the hour the clocks went back
  assert.equal(dec.label, 'vs Nov 1–4');
  // A finished month meets the whole month before it
  const nov = compareWith(periodOf('2026-11', now), now);
  assert.deepEqual([day(nov.from), day(nov.to), nov.label], ['2026-10-01T04:00:00.000Z', '2026-11-01T04:00:00.000Z', 'vs October']);
  // The last day of a 31-day month never reaches past the end of the 30-day month before
  const end = at('2026-12-31T23:00:00Z');
  const full = compareWith(periodOf(undefined, end), end);
  assert.deepEqual([day(full.to), full.label], ['2026-12-01T05:00:00.000Z', 'vs Nov 1–30']);
  // Three months so far meet the three before, through the same day
  const three = compareWith(periodOf('3m', now), now);
  assert.deepEqual([day(three.from), three.label], ['2026-07-01T04:00:00.000Z', 'vs Jul 1 – Sep 4']);
  assert.equal(compareWith(periodOf('30d', now), now).label, 'vs the 30 days before');
  assert.equal(compareWith(periodOf('all', now), now), null);
});
