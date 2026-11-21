// Where listings are live (lib/listingStatus). Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';

import { tallyListings, marketListing, cleanError } from '../lib/listingStatus.ts';

test('tallyListings and marketListing: live, excluded, not synced and errors per market', () => {
  const x = (exchange, synced, excluded = false, error = null) => ({ exchange, synced, excluded, error });
  const t = tallyListings([
    { inventory_id: 1, event_id: 'A', exchanges: [x('viagogo', true), x('vividseats', false), x('seatgeek', false, true)] },
    { inventory_id: 2, event_id: 'A', exchanges: [x('viagogo', true), x('vividseats', true), x('go_tickets', false, false, '["Listing price exceeds the maximum allowed price for this event"]')] },
    { inventory_id: 2, event_id: 'A', exchanges: [x('viagogo', true)] }, // the same listing on the next page
    { inventory_id: 3, event_id: 'B', exchanges: [x('viagogo', null), x('vividseats', false)] },
  ]);
  assert.equal(t.listings, 3, 'a repeated listing counts once');
  assert.deepEqual(t.byEvent.get('A').viagogo, [2, 0, 0, 0]);
  assert.deepEqual(t.byEvent.get('A').seatgeek, [0, 1, 0, 0]);
  assert.deepEqual(t.byEvent.get('A').go_tickets, [0, 0, 1, 1]);
  assert.equal(t.errors.go_tickets[0][0], 'Listing price exceeds the maximum allowed price for this event');
  const all = marketListing(t);
  assert.equal(all[0].key, 'viagogo', 'most live first');
  const vivid = all.find((m) => m.key === 'vividseats');
  assert.deepEqual([vivid.live, vivid.notSynced, Math.round(vivid.liveShare)], [1, 2, 33]);
  assert.equal(marketListing(t, new Set(['B'])).find((m) => m.key === 'vividseats').liveShare, 0, 'narrowed to one event');
  assert.equal(cleanError('{:error, {:too_many_requests, %{"message" => "API rate limit exceeded"}}}'), 'API rate limit exceeded');
});
