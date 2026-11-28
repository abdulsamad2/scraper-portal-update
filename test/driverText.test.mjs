// Model results in plain words (lib/driverText). Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { nlaSentence, orderSentence, strongest, byFeature } from '../lib/driverText.ts';

const e = (feature, level, reference, ratio, significant = true, n = 500) => ({ feature, level, reference, ratio, low: ratio * 0.7, high: ratio * 1.3, significant, n, events: 10, exposure: n });

test('NLA effects read as plain sentences, up and down', () => {
  assert.equal(nlaSentence(e('Marketplace', 'gametime', 'viagogo', 2.4)), 'Orders on Gametime are 2.4× as likely to end as NLA as orders on StubHub / Viagogo.');
  assert.equal(nlaSentence(e('Price per ticket', 'Under $75', '$75–150', 0.62)), 'Orders at under $75 a ticket are 38% less likely to end as NLA than orders at $75–150 a ticket.');
  assert.equal(nlaSentence(e('Time before the event', 'Under 24 hours', '7–30 days', 1.7)), 'Orders placed under 24 hours before the event are 1.7× as likely to end as NLA as orders placed 7–30 days before the event.');
});

test('order effects read as speed of selling', () => {
  assert.equal(orderSentence(e('Days to the event', '1–3 days', '7–30 days', 10.6)), 'Listings 1–3 days before the event sell 11× as fast as listings 7–30 days before the event.');
  assert.equal(orderSentence(e('Kind of event', 'NHL', 'NBA', 0.73)), 'Listings for NHL events sell 27% slower than listings for NBA events.');
});

test('strongest keeps clear, sizeable effects, biggest either way first', () => {
  const s = strongest([e('A', 'x', 'r', 2), e('A', 'y', 'r', 0.3), e('A', 'z', 'r', 5, false), e('A', 'Other', 'r', 9), e('A', 'w', 'r', 3, true, 10)]);
  assert.deepEqual(s.map((x) => x.level), ['y', 'x']);
  assert.deepEqual(strongest([e('A', 'x', 'r', 4), e('A', 'y', 'r', 3), e('B', 'z', 'r', 2)], 5, 30, 1).map((x) => x.level), ['x', 'z'], 'one per feature');
  const g = byFeature([e('Slow', 'a', 'r', 1.1, false), e('Fast', 'b', 'r', 4), e('Fast', 'c', 'r', 0.9, false)]);
  assert.deepEqual(g.map((x) => x.feature), ['Fast', 'Slow']);
  assert.deepEqual(g[0].rows.map((r) => r.level), ['b', 'c']);
});

test('the seats factor reads plainly, and "before drop history" is never a finding', async () => {
  const { nlaSentence: s, strongest: top, byFeature: by } = await import('../lib/driverText.ts');
  const f = 'What the seats did before the sale';
  assert.equal(s(e(f, 'Price cut in the 48 hours before', 'No drop seen', 3)), 'Orders on seats price-cut in the 48 hours before the sale are 3.0× as likely to end as NLA as orders on seats with no drop seen before the sale.');
  assert.equal(top([e(f, 'Before drop history began', 'No drop seen', 5)]).length, 0);
  assert.equal(by([e(f, 'Before drop history began', 'No drop seen', 5)]).length, 0);
});

test('seat activity headline: none at risk, some at risk, and higher risk', async () => {
  const { seatsSummary } = await import('../lib/driverText.ts');
  const from = new Date('2026-11-16T00:00:00Z');
  const g = (level, orders, nla) => ({ level, orders, nla });
  assert.equal(seatsSummary([g('No drop seen', 1357, 11), g('New seats, 1–48 hours before', 14, 0), g('Price cut in the 48 hours before', 2, 0)], from).headline,
    'Since Nov 18, 16 of 1,373 orders were on seats that dropped, were cut or vanished in the 48 hours before the sale, and none of them ended as NLA. All 11 NLAs were on seats with no drop seen.');
  assert.match(seatsSummary([g('No drop seen', 1000, 5), g('Price cut in the 48 hours before', 50, 4)], from).headline, /ended as NLA 8\.0% of the time \(4 of 50\), against 0\.5% on seats with no drop seen\.$/);
  assert.equal(seatsSummary([g('No drop seen', 0, 0)], from).headline, null);
});
