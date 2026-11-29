// Watch areas for drops (lib/dropWatchRules). Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { matches, watchText, alertText } from '../lib/dropWatchRules.ts';

const drop = (o) => ({ eventId: 'E1', section: '101', row: '5', listPrice: 120, kind: 'new_seats', newSeats: ['7', '8'], ...o });

test('a watch matches by event, then section, row, price and kind', () => {
  assert.equal(matches(drop({}), { eventId: 'E1' }), true, 'event alone covers the whole event');
  assert.equal(matches(drop({}), { eventId: 'E2' }), false);
  assert.equal(matches(drop({}), { eventId: 'E1', section: ' 101 ' }), true);
  assert.equal(matches(drop({ section: 'loge 4' }), { eventId: 'E1', section: 'LOGE  4' }), true, 'case and spacing ignored');
  assert.equal(matches(drop({}), { eventId: 'E1', section: '102' }), false);
  assert.equal(matches(drop({}), { eventId: 'E1', section: '101', row: '6' }), false);
  assert.equal(matches(drop({}), { eventId: 'E1', maxPrice: 120 }), true, 'at the limit counts');
  assert.equal(matches(drop({}), { eventId: 'E1', maxPrice: 119.99 }), false);
  assert.equal(matches(drop({ listPrice: null }), { eventId: 'E1', maxPrice: 200 }), false, 'no price: a priced watch stays quiet');
  assert.equal(matches(drop({ listPrice: null }), { eventId: 'E1' }), true);
  assert.equal(matches(drop({}), { eventId: 'E1', kind: 'price_cut' }), false);
  assert.equal(matches(drop({ kind: 'price_cut' }), { eventId: 'E1', kind: 'price_cut' }), true);
  assert.equal(matches(drop({ kind: undefined }), { eventId: 'E1', kind: 'new_seats' }), true, 'a drop with no kind is new seats');
  assert.equal(matches(drop({}), { eventId: 'E1', isActive: false }), false, 'a paused watch is silent');
});

test('the watch and the alert read in plain words', () => {
  assert.equal(watchText({ eventId: 'E1' }), 'Any section');
  assert.equal(watchText({ eventId: 'E1', section: '101', row: '5', maxPrice: 120, kind: 'price_cut' }), 'Section 101, row 5, at $120 or less, price cuts only');
  assert.equal(alertText(drop({ tags: 'standard' }), 'Knicks vs. Hawks'), 'New seats in a watched area: Knicks vs. Hawks, section 101, row 5, seats 7, 8 at $120.00, standard');
  assert.equal(alertText(drop({ kind: 'price_cut', oldPrice: 200, event_name: 'Fallback name' })), 'Price cut 40% in a watched area: Fallback name, section 101, row 5, seats 7, 8 at $120.00 (was $200.00)');
});

test('several alerts go to WhatsApp as one message', async () => {
  const { bundleText } = await import('../lib/dropWatchRules.ts');
  assert.equal(bundleText(['a']), '• a');
  assert.equal(bundleText(['a', 'b', 'c'], 2), '• a\n• b\n…and 1 more. Open Seat Drops in the portal.');
});
