// Tests for tickets.com URL handling in lib/ticketscom.
//
// parseTicketscomUrl is a contract shared with the tickets.com scraper
// (ticketscom-scraper/lib/ticketscomApi.js): both sides must store the same
// canonical URL for the same event. It must also never claim an ATG URL —
// us.atgtickets.com ends in "tickets.com".
//
// Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';

import { canonicalTicketscomUrl, isTicketscomEvent, isTicketscomUrl } from '../lib/ticketscom.ts';

const EVENT = 'https://www.tickets.com/events/64A384';

test('every spelling of an event stores under one canonical URL', () => {
  for (const url of [EVENT, `${EVENT}/`, `${EVENT}?quantity=2`, 'https://tickets.com/events/64a384', `  ${EVENT}  `]) {
    assert.equal(canonicalTicketscomUrl(url), EVENT, url);
  }
});

test('ATG, other sites and non-event pages are not tickets.com events', () => {
  for (const url of [
    'https://us.atgtickets.com/events/wicked-in-concert/orpheum-theatre/',
    'https://www.tickets.com/venues/nissan-stadium/4F9',
    'https://mlb.tickets.com/?agency=MLB_MPV',
    'https://www.telecharge.com/The-Outsiders-Tickets',
    'https://tickets.com.evil.example/events/64A384',
    'not a url',
    '',
  ]) {
    assert.equal(isTicketscomUrl(url), false, url);
  }
});

test('a row is tickets.com by its Source, or by its URL', () => {
  assert.equal(isTicketscomEvent({ Source: 'ticketscom' }), true);
  assert.equal(isTicketscomEvent({ URL: EVENT }), true);
  assert.equal(isTicketscomEvent({ Source: 'atg', URL: 'https://us.atgtickets.com/events/a/b/' }), false);
  assert.equal(isTicketscomEvent(null), false);
});
