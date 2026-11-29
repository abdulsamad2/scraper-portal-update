// Orders and the listings behind them (lib/inventoryOutcomes). Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { ticketType, lastChange, changeLine, soldAfter, cutDepth, changeGroups, inCsv, inPortal, inSync, countBy, TYPE_ORDER } from '../lib/inventoryOutcomes.ts';

test('ticket type: POS first by source, then tags, the listing record, the arrival check', () => {
  assert.equal(ticketType({ from_csv: false, inventory_tags: 'STANDARD' }), 'Removed from our CSV before it sold');
  assert.equal(ticketType({ from_csv: true, inventory_tags: 'RESALE,FAN,INVENTORY' }), 'Resale (fan)');
  assert.equal(ticketType({ from_csv: true, inventory_tags: 'Broker' }), 'Resale (broker)');
  assert.equal(ticketType({ from_csv: true, origin: { ticketType: 'Standard' } }), 'Standard');
  assert.equal(ticketType({ from_csv: true, check: { ticketType: 'Resale · broker' } }), 'Resale (broker)');
  assert.equal(ticketType({ from_csv: true }), 'Not recorded');
});

test('the last thing the listing did before it sold, as a group and as a sentence', () => {
  assert.equal(lastChange({}), null);
  assert.equal(lastChange({ origin: { found: false, source: 'unknown' } }), null, 'an order not linked to a listing has no last change');
  assert.equal(changeLine({ origin: { found: false } }), 'Listing not linked');

  const cut = { origin: { found: true, source: 'price_cut', changePct: -12, prevPrice: 210, price: 185, minutesListed: 200 } };
  assert.equal(lastChange(cut), 'cut');
  assert.equal(changeLine(cut), 'Price cut 12% ($210.00 → $185.00), sold 3h 20m later');
  assert.equal(soldAfter(cut), 200);
  assert.equal(cutDepth(cut), 12);

  // A held drop is timed from the moment it joined the CSV, not from when its row was created
  const held = (source, reason, cutPct) => ({
    order_date: '2026-11-20T15:18:00Z',
    origin: { found: true, source, minutesListed: 68, drop: { reason, cutPct, heldAt: '2026-11-20T14:10:00Z', joinedAt: '2026-11-20T14:30:00Z', heldMin: 20 } },
  });
  const drop = held('drop_new_seats', 'new_seats', null);
  assert.equal(lastChange(drop), 'drop_new');
  assert.equal(soldAfter(drop), 48);
  assert.equal(changeLine(drop), 'New seats appeared. Held 20m, sold 48m after joining the CSV');

  const heldCut = held('drop_price_cut', 'price_cut', 40);
  assert.equal(lastChange(heldCut), 'drop_cut');
  assert.equal(changeLine(heldCut), 'Price cut 40%. Held 20m, sold 48m after joining the CSV');

  const under = held('drop_undercut', 'undercut', 35);
  assert.equal(lastChange(under), 'drop_undercut');
  assert.equal(changeLine(under), 'Undercut its section by 35%. Held 20m, sold 48m after joining the CSV');
  assert.equal(lastChange(held('drop_returned', 'returned', null)), 'drop_back');

  const groups = changeGroups([drop, heldCut, { ...heldCut, status: 'rejected', order_date: '2026-11-20T16:30:00Z' }, under, cut]);
  assert.deepEqual(groups.map((g) => [g.key, g.orders, g.nla, g.cut, g.soldAfter]), [
    ['drop_new', 1, 0, null, 48], ['drop_cut', 2, 1, 40, 120], ['drop_undercut', 1, 0, 35, 48], ['cut', 1, 0, 12, 200],
  ]);

  assert.equal(lastChange({ origin: { found: true, source: 'unchanged', minutesListed: 600 } }), 'day');
  assert.equal(lastChange({ origin: { found: true, source: 'unchanged', minutesListed: 3000 } }), 'week');
  const old = { origin: { found: true, source: 'unchanged', minutesListed: 13000 } };
  assert.equal(lastChange(old), 'old');
  assert.equal(changeLine(old), 'No change for 9d 0h');
});

test('where the NLA inventory was', () => {
  assert.equal(inCsv({ from_csv: false }), 'No, already removed');
  assert.equal(inCsv({ from_csv: true, origin: { found: true, pulledMin: 12 } }), 'Pulled 12m before the sale');
  assert.equal(inCsv({ from_csv: true }), 'Yes');
  assert.equal(inPortal({ check: { portal: 'gone' } }), 'No, seats gone');
  assert.equal(inPortal({}), 'Not recorded');
  assert.equal(inSync({ check: { sync: 'had' } }), 'Yes');
  assert.equal(inSync({ reason: 'inventory_unknown' }), 'No (per NLA reason)');
  assert.equal(inSync({ from_csv: false, reason: 'inventory_unknown' }), 'Most likely still live there');
  assert.equal(inSync({ reason: 'custom_inventory' }), 'Not recorded');
});

test('orders and NLAs counted per answer, in the given order', () => {
  const orders = [
    { from_csv: true, inventory_tags: 'STANDARD', total: 100 },
    { from_csv: true, inventory_tags: 'STANDARD', total: 50, status: 'rejected' },
    { from_csv: false, total: 10, status: 'rejected' },
    { from_csv: true, total: 5 },
  ];
  assert.deepEqual(countBy(orders, ticketType, TYPE_ORDER), [
    { key: 'Standard', label: 'Standard', orders: 2, nla: 1, revenue: 150 },
    { key: 'Removed from our CSV before it sold', label: 'Removed from our CSV before it sold', orders: 1, nla: 1, revenue: 10 },
    { key: 'Not recorded', label: 'Not recorded', orders: 1, nla: 0, revenue: 5 },
  ]);
  assert.equal(countBy(orders, lastChange).length, 0, 'orders with no answer are left out');
});

test('the short answer says where orders come from, how fast drops sell, and where NLAs come from', async () => {
  const { orderFindings } = await import('../lib/inventoryOutcomes.ts');
  const many = (n, o) => Array.from({ length: n }, () => ({ from_csv: true, total: 100, order_date: '2026-11-29T12:00:00Z', ...o }));
  const drop = (source, mins) => ({ origin: { found: true, source, minutesListed: mins, drop: { reason: 'x', cutPct: 40, heldAt: '', joinedAt: new Date(Date.parse('2026-11-29T12:00:00Z') - mins * 60000).toISOString(), heldMin: 15 } } });
  const orders = [
    ...many(16, { ...drop('drop_new_seats', 210), inventory_tags: 'RESALE,FAN' }), ...many(16, { ...drop('drop_price_cut', 110), inventory_tags: 'RESALE,FAN' }), ...many(7, { ...drop('drop_undercut', 58), inventory_tags: 'RESALE,FAN' }),
    ...many(58, { origin: { found: true, source: 'unchanged', minutesListed: 1200 }, inventory_tags: 'RESALE,FAN' }),
    ...many(3, { origin: { found: true, source: 'price_cut', minutesListed: 400, changePct: -29 }, inventory_tags: 'STANDARD' }),
    ...many(26, { from_csv: false }), ...many(10, { from_csv: false, status: 'rejected' }),
    ...many(1030, {}), ...many(13, { status: 'rejected' }),
  ];
  const f = orderFindings(orders).map((x) => x.text);
  assert.ok(f.some((t) => t === 'Most orders come from listings that sat unchanged: 58 of 100 linked orders (58%).'), f.join('\n'));
  assert.ok(f.some((t) => t.startsWith('Drops bring 39% of orders (39 of 100) and sell fast: half of them within 1.8 hours of going on sale, against 20.0 hours for listings that sat unchanged.')), f.join('\n'));
  assert.ok(f.some((t) => t.startsWith('Resale (fan) tickets bring the most orders where the type is known: 97 of 100')), f.join('\n'));
  assert.ok(f.some((t) => t.startsWith('The clearest source of NLA: listings we had already removed from our CSV. 10 of 36 of those orders could not be filled (27.8%), against 2.0% for all orders.')), f.join('\n'));
  assert.ok(f.some((t) => t.startsWith('None of the 100 orders linked to a listing ended as NLA.')));
  assert.deepEqual(orderFindings(many(5, {})), [], 'a handful of orders says nothing');
});

test('an NLA order says what most likely went wrong, from its own facts', async () => {
  const { nlaCause } = await import('../lib/inventoryOutcomes.ts');
  assert.equal(nlaCause({ from_csv: false, check: { portal: 'gone' } }).cause, 'Already removed from our CSV', 'removed from the CSV comes first');
  const pulled = nlaCause({ from_csv: true, origin: { found: true, pulledMin: 12 }, check: { portal: 'gone' } });
  assert.equal(pulled.cause, 'Pulled from the CSV just before it sold');
  assert.equal(pulled.text, 'We pulled this listing from the CSV 12m before it sold. The marketplace had not taken it down yet.');
  assert.equal(nlaCause({ from_csv: true, origin: { found: true }, check: { portal: 'gone' } }).cause, 'Seats gone from Ticketmaster');
  assert.equal(nlaCause({ from_csv: true, check: { portal: 'no_event' } }).cause, 'Event no longer in the portal');
  assert.equal(nlaCause({ from_csv: true, check: { portal: 'listed' } }).cause, 'Seats still listed, but could not be bought');
  assert.equal(nlaCause({ from_csv: true, origin: { found: true } }).cause, 'In our CSV; seats not checked');
  assert.equal(nlaCause({ from_csv: true }).cause, 'No listing data', 'an order from before recording began does not guess');
  assert.equal(nlaCause({ from_csv: true, origin: { found: false } }).cause, 'No listing data');
});
