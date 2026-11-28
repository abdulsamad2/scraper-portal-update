// Order origin rules (lib/orderOriginRules). Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyOrigin, ageBucket, cutBucket, pctChange, nlaBreakdown } from '../lib/orderOriginRules.ts';

test('a drop wins; otherwise the price move against the previous version decides', () => {
  assert.equal(classifyOrigin({ found: true, dropReason: 'price_cut', hasPrev: true, changePct: -40 }), 'drop_price_cut');
  assert.equal(classifyOrigin({ found: false, hasPrev: false }), 'unknown');
  assert.equal(classifyOrigin({ found: true, hasPrev: false }), 'unchanged');
  assert.equal(classifyOrigin({ found: true, hasPrev: true, changePct: -12 }), 'price_cut');
  assert.equal(classifyOrigin({ found: true, hasPrev: true, changePct: 8 }), 'price_raise');
  assert.equal(classifyOrigin({ found: true, hasPrev: true, changePct: -2 }), 'changed', 'a 2% move is noise');
});

test('price change, age and cut buckets', () => {
  assert.equal(pctChange(80, 100), -20);
  assert.equal(pctChange(80, null), null);
  assert.equal(ageBucket(10).key, 'm15');
  assert.equal(ageBucket(60).key, 'h6', '60 minutes is past the 15–60 bucket');
  assert.equal(ageBucket(20000).key, 'old');
  assert.equal(ageBucket(null).key, 'unknown');
  assert.equal(cutBucket(-3), null, 'under the noise line is no cut');
  assert.equal(cutBucket(-30).key, 'c25');
  assert.equal(cutBucket(-75).key, 'c70');
  assert.equal(cutBucket(10), null);
});

test('NLA breakdown counts rejected orders per group and skips orders without an origin', () => {
  const o = (source, status, minutesListed, changePct, total = 100) => ({ status, total, origin: { source, found: true, minutesListed, changePct, computedAt: '' } });
  const r = nlaBreakdown([
    o('price_cut', 'rejected', 5, -40), o('price_cut', 'delivered', 30, -30),
    o('unchanged', 'delivered', 5000, null), { status: 'rejected', total: 50 },
  ]);
  assert.equal(r.tracked, 3);
  const cut = r.bySource.find((g) => g.key === 'price_cut');
  assert.deepEqual([cut.orders, cut.nla, cut.nlaRevenue], [2, 1, 100]);
  assert.deepEqual(r.byCut.map((g) => [g.key, g.orders, g.nla]), [['c25', 2, 1]]);
  assert.deepEqual(r.byAge.map((g) => g.key), ['m15', 'h1', 'd7']);
});

test('NLA facts use settled orders only and bucket by time before event, quantity, market and venue', async () => {
  const { nlaFacts, leadBucket, qtyBucket, depthBucket } = await import('../lib/orderOriginRules.ts');
  assert.equal(leadBucket('2026-01-01T00:00:00Z', '2026-01-01T10:00:00Z').key, 'h24');
  assert.equal(leadBucket('2026-01-01T00:00:00Z', '2026-02-15T00:00:00Z').key, 'later');
  assert.equal(leadBucket(null, 'x'), null);
  assert.deepEqual([qtyBucket(1), qtyBucket(2), qtyBucket(4), qtyBucket(9)], ['1', '2', '3-4', '5+']);
  assert.deepEqual([depthBucket(0), depthBucket(2), depthBucket(5), depthBucket(40), depthBucket(null)], ['0', '1-2', '3-9', '10+', null]);
  const o = (status, marketplace, hours, quantity, venue = 'A') => ({ status, marketplace, quantity, venue, total: 100, order_date: '2026-01-01T00:00:00Z', occurs_at: new Date(Date.parse('2026-01-01T00:00:00Z') + hours * 3600e3).toISOString() });
  const f = nlaFacts([o('rejected', 'gametime', 5, 6), o('delivered', 'gametime', 5, 2), o('delivered', 'viagogo', 200, 2), o('invoiced', 'viagogo', 5, 2)], 1);
  assert.deepEqual([f.settled, f.nla], [3, 1], 'the open order is left out');
  assert.deepEqual(f.byLead.map((g) => [g.key, g.orders, g.nla]), [['h24', 2, 1], ['d30', 1, 0]]);
  assert.equal(f.marketLead.gametime.h24.nla, 1);
  assert.deepEqual(f.byVenue.map((g) => [g.key, g.nla]), [['A', 1]]);
});

test('NLA risk flags open orders only, and the strong signals make it high', async () => {
  const { orderRisk, weeklyNla } = await import('../lib/orderOriginRules.ts');
  const base = { status: 'invoiced', order_date: '2026-01-01T00:00:00Z', occurs_at: '2026-01-20T00:00:00Z', quantity: 2, marketplace: 'viagogo' };
  assert.equal(orderRisk(base).level, null, 'an ordinary pair two weeks out');
  assert.equal(orderRisk({ ...base, status: 'delivered', occurs_at: '2026-01-01T05:00:00Z', quantity: 8 }).level, null, 'settled orders are not flagged');
  assert.equal(orderRisk({ ...base, occurs_at: '2026-01-01T05:00:00Z', quantity: 6 }).level, 'high', '6 tickets under 24 h');
  assert.equal(orderRisk({ ...base, quantity: 4, marketplace: 'gametime' }).level, 'medium');
  assert.equal(orderRisk({ ...base, origin: { source: 'unchanged', found: true, depth: 0, computedAt: '' } }).level, 'high', 'nothing to swap in');
  assert.equal(orderRisk({ ...base, origin: { source: 'price_cut', found: true, minutesListed: 20, computedAt: '' } }).level, 'high');
  const w = weeklyNla([{ status: 'rejected', total: 50, order_date: '2026-01-07T10:00:00Z' }, { status: 'delivered', total: 10, order_date: '2026-01-05T00:00:00Z' }, { status: 'invoiced', order_date: '2026-01-06T00:00:00Z' }]);
  assert.deepEqual(w, [{ week: '2026-01-05', orders: 2, nla: 1, nlaRevenue: 50 }], 'Mon 5 Jan week; the open order is left out');
});

test('a listing counts as pulled before the sale only when it left the CSV well before it', async () => {
  const { pulledBeforeSale } = await import('../lib/orderOriginRules.ts');
  assert.equal(pulledBeforeSale('2026-01-01T10:00:00Z', '2026-01-01T10:30:00Z'), 30);
  assert.equal(pulledBeforeSale('2026-01-01T10:28:00Z', '2026-01-01T10:30:00Z'), null, 'two minutes is the sale itself catching up');
  assert.equal(pulledBeforeSale('2026-01-01T10:40:00Z', '2026-01-01T10:30:00Z'), null, 'removed after the sale: it sold');
  assert.equal(pulledBeforeSale(null, '2026-01-01T10:30:00Z'), null);
});

test('inventory type splits unchanged listings by age, and the pulled split only counts found listings', async () => {
  const { inventoryType, nlaBreakdown } = await import('../lib/orderOriginRules.ts');
  assert.equal(inventoryType({ source: 'unchanged', found: true, minutesListed: 30, computedAt: '' }).key, 'fresh');
  assert.equal(inventoryType({ source: 'unchanged', found: true, minutesListed: 3000, computedAt: '' }).key, 'week');
  assert.equal(inventoryType({ source: 'unchanged', found: true, minutesListed: null, computedAt: '' }).key, 'old');
  assert.equal(inventoryType({ source: 'drop_price_cut', found: true, computedAt: '' }).label, 'Drop: price cut');
  const r = nlaBreakdown([
    { status: 'rejected', total: 10, origin: { source: 'unchanged', found: true, minutesListed: 60, pulledMin: 45, computedAt: '' } },
    { status: 'delivered', total: 10, origin: { source: 'unchanged', found: true, minutesListed: 60, pulledMin: null, computedAt: '' } },
    { status: 'rejected', total: 10, origin: { source: 'unknown', found: false, computedAt: '' } },
  ]);
  assert.deepEqual(r.byPulled.map((g) => [g.key, g.orders, g.nla]), [['in', 1, 0], ['pmore', 1, 1]]);
  assert.deepEqual(r.byInventory.map((g) => [g.key, g.orders]), [['fresh', 2], ['unknown', 1]]);
});

test('one in n', async () => {
  const { oneIn } = await import('../lib/orderOriginRules.ts');
  assert.equal(oneIn(0.02), '1 in 50 orders');
  assert.equal(oneIn(0), null);
});
