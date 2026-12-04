// The learned NLA risk (lib/nlaModel). Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { featuresOf, learnRisk, nlaSources, riskOf, chanceOf, STARTING_MODEL, HIGH } from '../lib/nlaModel.ts';

const order = (i, over = {}) => ({ order_id: `o${i}`, status: 'delivered', order_date: new Date(Date.UTC(2026, 0, 1) + i * 3_600_000).toISOString(), occurs_at: '2026-06-01T00:00:00Z', quantity: 2, total: 120, marketplace: 'viagogo', from_csv: true, pos_event_id: `e${i}`, section: '101', row: 'A', custom_inventory_id: `inv${i}`, ...over });

test('each order is read from what was known when it arrived', () => {
  const a = order(1, { pos_event_id: 'e', custom_inventory_id: 'same' });
  const b = order(1.5, { pos_event_id: 'e', custom_inventory_id: 'same' });           // same row and listing, 30 minutes later
  const c = order(20, { pos_event_id: 'e', from_csv: false, quantity: 6, total: 1800, occurs_at: '2025-12-31T00:00:00Z' });
  const noId1 = order(30, { pos_event_id: null, event_name: 'One', section: '5', row: 'B' });
  const noId2 = order(30.2, { pos_event_id: null, event_name: 'Two', section: '5', row: 'B' }); // another event: not the same row
  const f = featuresOf([c, b, a, noId2, noId1]); // any order in
  assert.deepEqual(f.get(a), { csv: 'in', row: 'first', again: 'no', started: 'no', market: 'viagogo', qty: '2', price: 'under100' });
  assert.deepEqual([f.get(b).row, f.get(b).again], ['hour', 'yes']);
  assert.deepEqual(f.get(c), { csv: 'removed', row: 'day', again: 'no', started: 'yes', market: 'viagogo', qty: '5plus', price: 'over200' });
  assert.equal(f.get(noId2).row, 'first');
});

test('it learns which signs matter from the orders themselves, and says why', () => {
  // 2,000 orders: listings already removed from the CSV end as NLA half the time, the rest 1 time in 100; Gametime changes nothing
  const orders = Array.from({ length: 2000 }, (_, i) => {
    const removed = i % 10 === 0;
    return order(i, { from_csv: !removed, marketplace: i % 3 ? 'viagogo' : 'gametime', status: (removed ? i % 20 === 0 : i % 100 === 7) ? 'rejected' : 'delivered' });
  });
  const m = learnRisk(orders);
  assert.equal(m.orders, 2000);
  assert.ok(m.weights['csv=removed'] > 3, 'the real sign is found');
  assert.ok(Math.abs(m.weights['market=gametime']) < 0.6, 'the empty one stays near nothing');
  const f = featuresOf([order(1, { status: 'invoiced', from_csv: false }), order(2, { status: 'invoiced' })]);
  const [bad, fine] = [...f.values()];
  const r = riskOf(m, bad, 'invoiced');
  assert.equal(r.level, 'high');
  assert.ok(r.chance > 0.35 && r.chance < 0.65, `about half, got ${r.chance}`);
  assert.match(r.reasons[0], /already been removed from our CSV/);
  assert.equal(riskOf(m, fine, 'invoiced').level, null);
  assert.equal(riskOf(m, bad, 'delivered').level, null, 'settled orders get no flag');
  // Its own check: fitted without the newest quarter, the flagged ones there did end as NLA far more often
  assert.ok(m.check.high.orders > 20 && m.check.high.nlas / m.check.high.orders > 0.3);
  assert.ok(m.check.none.nlas / m.check.none.orders < 0.03);
});

test('too little history learns nothing, and the starting weights flag the clear cases', () => {
  assert.equal(learnRisk(Array.from({ length: 100 }, (_, i) => order(i, { status: i % 5 ? 'delivered' : 'rejected' }))), null);
  const plain = { csv: 'in', row: 'first', again: 'no', started: 'no', market: 'viagogo', qty: '2', price: 'under100' };
  assert.ok(chanceOf(STARTING_MODEL, plain) < 0.02);
  assert.ok(chanceOf(STARTING_MODEL, { ...plain, csv: 'removed', price: 'over200' }) >= HIGH);
});

test('a line still on sale is scored as the order it would become, without counting as a sale', () => {
  const sale = order(1, { pos_event_id: 'e' });
  const at = new Date(new Date(sale.order_date).getTime() + 600_000).toISOString(); // 10 minutes after the sale
  const line = (id, over = {}) => ({ order_date: at, occurs_at: '2026-06-01T00:00:00Z', quantity: 4, unit_price: 250, marketplace: 'viagogo', from_csv: true, pos_event_id: 'e', section: '101', row: 'A', custom_inventory_id: id, ...over });
  const a = line('x'), b = line('x'), other = line('y', { row: 'Z' });
  const f = featuresOf([sale], [a, b, other]);
  assert.deepEqual(f.get(a), { csv: 'in', row: 'hour', again: 'no', started: 'no', market: 'viagogo', qty: '3to4', price: 'over200' });
  assert.deepEqual(f.get(b), f.get(a)); // the first line left no trace on the second
  assert.equal(f.get(other).row, 'first');
  assert.equal(riskOf(STARTING_MODEL, f.get(a)).level, 'medium');
  assert.equal(riskOf(STARTING_MODEL, f.get(other)).level, null);
});

test('where the NLAs came from is counted, each order in one cause', () => {
  const o = (h, extra) => ({ status: 'delivered', order_date: new Date(Date.UTC(2026, 10, 1, h)), occurs_at: '2027-01-01', quantity: 2, total: 100, marketplace: 'viagogo', from_csv: true, pos_event_id: 'E', section: '1', row: String(h), ...extra });
  const s = nlaSources([
    o(1, { from_csv: false, status: 'rejected' }), o(2, { row: 'A' }), o(3, { row: 'A', status: 'rejected' }), o(4), o(5, { status: 'invoiced' }),
    o(-900, { status: 'rejected' }), o(6, { marketplace: 'gametime', status: 'rejected' }),
  ], Date.UTC(2026, 10, 1), 2);
  assert.deepEqual([s.orders, s.nlas], [5, 3], 'open and older orders are left out');
  assert.deepEqual(s.causes, { removed: { orders: 1, nlas: 1 }, row: { orders: 1, nlas: 1 }, none: { orders: 3, nlas: 1 } });
  assert.deepEqual(s.removedOn, [{ market: 'viagogo', orders: 1 }]);
  assert.deepEqual(s.weeks, [{ start: '2026-11-01', orders: 5, nlas: 3 }]);
  assert.deepEqual(s.lead.filter((l) => l.orders), [{ key: 'Over 2 weeks', orders: 5, nlas: 3 }]);
  assert.deepEqual(s.qty.filter((q) => q.orders), [{ key: '2 tickets', orders: 5, nlas: 3 }]);
  assert.deepEqual(s.markets, [{ market: 'viagogo', orders: 4, nlas: 2 }], 'a marketplace with too few orders is not compared');
});
