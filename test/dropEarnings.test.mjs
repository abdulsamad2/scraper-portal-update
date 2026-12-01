// What the drop numbers say (lib/dropEarnings). Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { dropFindings, perThousand } from '../lib/dropEarnings.ts';

// The two days measured on 2026-11-28/29
const kinds = [
  { label: 'New seats', held: 37809, joined: 26748, orders: 16, revenue: 5269, soldAfter: 210, nla: 0 },
  { label: 'Price cut', held: 2824, joined: 2364, orders: 16, revenue: 3924, soldAfter: 110, nla: 0 },
  { label: 'Undercut', held: 10303, joined: 9484, orders: 7, revenue: 1376, soldAfter: 58, nla: 0 },
];
const types = [
  { label: 'Resale (fan)', orders: 37, revenue: 10204, nla: 0, joined: 12103 },
  { label: 'Resale (broker)', orders: 2, revenue: 364, nla: 0, joined: 20615 },
  { label: 'Standard', orders: 0, revenue: 0, nla: 0, joined: 6786 },
];

test('findings name the best converter, the fastest seller, the missing margin and the types that rarely sell', () => {
  const f = dropFindings(kinds, types, { orders: 23, sales: 5300, extra: 1058, keepPct: 0 }).map((x) => x.text);
  assert.ok(f.some((t) => t.startsWith('Price cut drops sell best: 6.8 orders for every 1,000')), f.join('\n'));
  assert.ok(f.some((t) => t.startsWith('Undercut drops sell fastest: half their orders come within 58 minutes')));
  assert.ok(f.some((t) => t.includes('would have brought about $1,058 more') && t.includes('It is off')));
  assert.equal(f.some((t) => t.startsWith('Resale (fan) tickets bring')), false, 'said already by the rarely-sell line');
  assert.ok(f.some((t) => t.startsWith('29% of new seats drops were gone before the hold ended')));
  assert.ok(f.some((t) => t.startsWith('Resale (broker) and Standard drops rarely sell: 27,401 went on sale and brought 2 orders.')), f.join('\n'));
  assert.equal(f.some((t) => t.includes('NLA')), false, 'no NLA line when there were none');
});

test('nothing is claimed from a handful of orders', () => {
  const few = [{ label: 'New seats', held: 100, joined: 90, orders: 2, revenue: 300, soldAfter: 20, nla: 1 }];
  assert.deepEqual(dropFindings(few, [{ label: 'Standard', orders: 2, revenue: 300, nla: 1 }], { orders: 0, sales: 0, extra: 0, keepPct: 0 }), []);
});

test('with the lift on the line confirms it, and NLAs from drops are called out', () => {
  const k = [{ label: 'Price cut', held: 500, joined: 450, orders: 10, revenue: 2000, soldAfter: 300, nla: 2 }];
  const f = dropFindings(k, [], { orders: 10, sales: 2000, extra: 0, keepPct: 25 });
  assert.ok(f.some((x) => x.tone === 'good' && x.text.startsWith('Keeping 25% of each cut is on')));
  assert.ok(f.some((x) => x.tone === 'warn' && x.text.startsWith('2 of 10 orders from drops ended as NLA (20.0%)')));
  assert.equal(perThousand(10, 450).toFixed(1), '22.2');
});

test('the closer look: against ordinary listings, how soon, which price, and repeated holds', () => {
  const k = [{ label: 'Price cut', held: 1700, joined: 1600, orders: 17, revenue: 4000, soldAfter: 300, nla: 0 }];
  const f = dropFindings(k, [], { orders: 0, sales: 0, extra: 0, keepPct: 0 }, {
    baseline: 0.1, quick: { within: 14, of: 17 }, cheap: { under: 150, listed: 400, listedAll: 1600, orders: 13, ordersAll: 17 }, repeats: { listings: 776, most: 26 }, topEvent: { name: 'Patriots at Chargers', orders: 11 },
  }).map((x) => x.text);
  assert.ok(f[1].startsWith('11 of the 17 orders came from one event, Patriots at Chargers.'), f[1]);
  assert.ok(f[0].startsWith('A drop is about 106 times as likely to sell as an ordinary listing: 10.6 orders for every 1,000'), f[0]);
  assert.ok(f.some((t) => t.startsWith('A drop sells in its first hours or hardly at all: 14 of 17 orders')));
  assert.ok(f.some((t) => t.startsWith('Cheaper drops are the ones that sell: 13 of 17 orders came from drops listed under $150 a ticket, which are 25%')));
  assert.ok(f.some((t) => t.startsWith('776 seat blocks were held three or more times this week, one of them 26 times')));
  // Not said on thin evidence, or when the pattern is not there
  const none = dropFindings(k, [], { orders: 0, sales: 0, extra: 0, keepPct: 0 }, {
    baseline: 9, quick: { within: 3, of: 6 }, cheap: { under: 150, listed: 1500, listedAll: 1600, orders: 16, ordersAll: 17 }, repeats: { listings: 4, most: 3 },
  });
  assert.deepEqual(none, []);
});
