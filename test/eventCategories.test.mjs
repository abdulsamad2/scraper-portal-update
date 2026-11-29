// Event type and sub category, in Ticketmaster's words (lib/eventCategories). Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { fromTicketmaster, fromEventType, eventTypeFor, categoryOf, sourceOf, asCategory } from '../lib/eventCategories.ts';

test("Ticketmaster's classification is kept as it is: segment as event type, genre or league as sub category", () => {
  // What the Discovery API returned for real events on 2026-11-30
  assert.deepEqual(fromTicketmaster({ segment: 'Sports', genre: 'Hockey', subGenre: 'NHL' }), { category: 'Sports', subCategory: 'NHL' });
  assert.deepEqual(fromTicketmaster({ segment: 'Sports', genre: 'Basketball', subGenre: 'NBA' }), { category: 'Sports', subCategory: 'NBA' });
  assert.deepEqual(fromTicketmaster({ segment: 'Sports', genre: 'Soccer', subGenre: 'MLS' }), { category: 'Sports', subCategory: 'MLS' });
  assert.deepEqual(fromTicketmaster({ segment: 'Sports', genre: 'Football', subGenre: 'College' }), { category: 'Sports', subCategory: 'College Football' });
  assert.deepEqual(fromTicketmaster({ segment: 'Music', genre: 'Latin', subGenre: 'Latin' }), { category: 'Music', subCategory: 'Latin' });
  assert.deepEqual(fromTicketmaster({ segment: 'Music', genre: 'Rock', subGenre: 'Pop' }), { category: 'Music', subCategory: 'Rock' });
  assert.deepEqual(fromTicketmaster({ segment: 'Arts & Theatre', genre: 'Comedy' }), { category: 'Arts & Theatre', subCategory: 'Comedy' });
  assert.deepEqual(fromTicketmaster({ segment: 'Miscellaneous', genre: 'Ice Shows', subGenre: 'Ice Shows' }), { category: 'Miscellaneous', subCategory: 'Ice Shows' });
  assert.deepEqual(fromTicketmaster({ segment: 'Sports', genre: 'Tennis', subGenre: 'Undefined' }), { category: 'Sports', subCategory: 'Tennis' });
});

test('nothing is invented when Ticketmaster does not say', () => {
  assert.deepEqual(fromTicketmaster({ segment: 'Undefined', genre: 'Undefined' }), { category: null, subCategory: null });
  assert.deepEqual(fromTicketmaster({ segment: '' }), { category: null, subCategory: null });
  assert.deepEqual(fromTicketmaster({ segment: 'Music', genre: 'Undefined' }), { category: 'Music', subCategory: null });
  assert.deepEqual(fromEventType('Other'), { category: null, subCategory: null }, '"Other" is not an event type');
  assert.deepEqual(fromEventType('HOT'), { category: null, subCategory: null }, 'a type this portal does not know says nothing');
  assert.deepEqual(categoryOf({ eventType: 'Other' }), { category: null, subCategory: null });
});

test('the scraper type is derived, never shown: league, known show by name, else Other', () => {
  assert.equal(eventTypeFor({ category: 'Sports', subCategory: 'NBA' }), 'NBA');
  assert.equal(eventTypeFor({ category: 'Sports', subCategory: 'College Football' }), 'College Football');
  assert.equal(eventTypeFor({ category: 'Sports', subCategory: 'Wrestling' }), 'WWE');
  assert.equal(eventTypeFor({ category: 'Sports', subCategory: 'Golf' }), 'Other', 'a sport with no league rate is priced as Other');
  assert.equal(eventTypeFor({ category: 'Music', subCategory: 'Rock' }), 'Other');
  assert.equal(eventTypeFor({ category: 'Sports', subCategory: 'Motorsports/Racing' }, 'Monster Jam World Finals'), 'Monster Jam');
  assert.equal(eventTypeFor({ category: 'Miscellaneous', subCategory: 'Ice Shows' }, 'Disney On Ice presents Frozen'), 'Disney');
  assert.equal(eventTypeFor({ category: null, subCategory: null }), null, 'no event type: nothing to derive');
});

test('an event reads its type from what is stored, then the Ticketmaster data kept on it, then a guess', () => {
  assert.deepEqual(categoryOf({ category: 'Music', subCategory: 'Pop', eventType: 'Other' }), { category: 'Music', subCategory: 'Pop' });
  assert.deepEqual(categoryOf({ eventType: 'Other', discovery: { segment: 'Music', genre: 'Latin', subGenre: 'Latin' } }), { category: 'Music', subCategory: 'Latin' });
  assert.deepEqual(categoryOf({ category: null, eventType: 'MLB' }), { category: 'Sports', subCategory: 'MLB' });
  assert.equal(sourceOf({ category: 'Music', categorySource: 'ticketmaster' }), 'ticketmaster');
  assert.equal(sourceOf({ category: 'Music' }), 'manual', 'a stored type with no source was set by a person');
  assert.equal(sourceOf({ eventType: 'Other', discovery: { segment: 'Music', genre: 'Rock' } }), 'ticketmaster');
  assert.equal(sourceOf({ eventType: 'NHL' }), 'guess');
  assert.equal(sourceOf({ eventType: 'Other' }), null);
});

test('names this portal used before are read as the Ticketmaster segment they stood for', () => {
  assert.equal(asCategory('Concerts'), 'Music');
  assert.equal(asCategory('Other'), 'Miscellaneous');
  assert.equal(asCategory('arts & theatre'), 'Arts & Theatre');
  assert.equal(asCategory('Nonsense'), null);
  assert.deepEqual(categoryOf({ category: 'Concerts', subCategory: 'Rock' }), { category: 'Music', subCategory: 'Rock' });
});
