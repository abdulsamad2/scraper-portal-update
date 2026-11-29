// Event categories from Ticketmaster (lib/eventCategories). Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { fromTicketmaster, fromEventType, eventTypeFor, categoryOf } from '../lib/eventCategories.ts';

test('Ticketmaster classification becomes main and sub category', () => {
  assert.deepEqual(fromTicketmaster({ segment: 'Sports', genre: 'Basketball', subGenre: 'NBA' }), { category: 'Sports', subCategory: 'NBA' });
  assert.deepEqual(fromTicketmaster({ segment: 'Sports', genre: 'Football', subGenre: 'College' }), { category: 'Sports', subCategory: 'College Football' });
  assert.deepEqual(fromTicketmaster({ segment: 'Sports', genre: 'Tennis', subGenre: 'Undefined' }), { category: 'Sports', subCategory: 'Tennis' });
  assert.deepEqual(fromTicketmaster({ segment: 'Music', genre: 'Rock', subGenre: 'Pop' }), { category: 'Concerts', subCategory: 'Rock' });
  assert.deepEqual(fromTicketmaster({ segment: 'Arts & Theatre', genre: 'Comedy' }), { category: 'Arts & Theatre', subCategory: 'Comedy' });
  assert.deepEqual(fromTicketmaster({ segment: 'Sports', genre: 'Motorsports/Racing', name: 'Monster Jam' }), { category: 'Family', subCategory: 'Monster Jam' });
  assert.deepEqual(fromTicketmaster({ segment: 'Miscellaneous', genre: 'Undefined' }), { category: 'Other', subCategory: null });
  assert.deepEqual(fromTicketmaster({ segment: '' }), { category: null, subCategory: null });
});

test('older events fall back to eventType, and a category implies an eventType', () => {
  assert.deepEqual(fromEventType('NHL'), { category: 'Sports', subCategory: 'NHL' });
  assert.deepEqual(fromEventType('Other'), { category: null, subCategory: null });
  assert.equal(eventTypeFor({ category: 'Sports', subCategory: 'NBA' }), 'NBA');
  assert.equal(eventTypeFor({ category: 'Concerts', subCategory: 'Rock' }), 'Other');
  assert.equal(eventTypeFor({ category: 'Sports', subCategory: 'Golf' }), null, 'an unknown sport is left for a person to pick');
  assert.deepEqual(categoryOf({ category: 'Concerts', subCategory: 'Pop', eventType: 'Other' }), { category: 'Concerts', subCategory: 'Pop' });
  assert.deepEqual(categoryOf({ category: null, eventType: 'MLB' }), { category: 'Sports', subCategory: 'MLB' });
});

test('an event with no stored category uses the Ticketmaster classification already kept on it', () => {
  assert.deepEqual(categoryOf({ eventType: 'Other', discovery: { segment: 'Music', genre: 'Latin', subGenre: 'Latin' } }), { category: 'Concerts', subCategory: 'Latin' });
  assert.deepEqual(categoryOf({ category: 'Family', subCategory: 'Disney', discovery: { segment: 'Music', genre: 'Pop' } }), { category: 'Family', subCategory: 'Disney' }, 'a stored category wins');
  assert.deepEqual(categoryOf({ eventType: 'NBA', discovery: {} }), { category: 'Sports', subCategory: 'NBA' });
});
