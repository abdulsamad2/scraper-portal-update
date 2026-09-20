// Tests for ATG URL handling in lib/atg.
//
// parseAtgUrl is a contract shared with the ATG scraper (atg-scraper/lib/atgApi.js):
// both sides must store the same canonical URL for the same show, or the
// scraper will not recognise the rows the portal writes.
//
// Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';

import { canonicalAtgUrl, isAtgEvent, isAtgUrl, parseAtgUrl } from '../lib/atg.ts';

const SHOW = 'https://us.atgtickets.com/events/wicked-in-concert/orpheum-theatre/';
const TICKET = 'https://us.atgtickets.com/events/wicked-in-concert/orpheum-theatre/tickets/AD101873-0054-4BD5-B627-9B8CE6D8C03B';

test('a show URL parses to its slugs, with no performance', () => {
  assert.deepEqual(parseAtgUrl(SHOW), { titleSlug: 'wicked-in-concert', venueSlug: 'orpheum-theatre', performanceId: null });
});

test('a ticket URL also names its performance', () => {
  assert.equal(parseAtgUrl(TICKET).performanceId, 'AD101873-0054-4BD5-B627-9B8CE6D8C03B');
  assert.equal(parseAtgUrl(TICKET.toLowerCase()).performanceId, 'AD101873-0054-4BD5-B627-9B8CE6D8C03B');
});

test('every spelling of a show stores under one canonical URL', () => {
  for (const url of [
    SHOW,
    SHOW.slice(0, -1),
    `${SHOW}calendar/`,
    TICKET,
    'https://us.atgtickets.com/shows/wicked-in-concert/orpheum-theatre/',
    'https://uscentral.atgtickets.com/events/Wicked-In-Concert/Orpheum-Theatre/?utm_source=x',
    `  ${SHOW}  `,
  ]) {
    assert.equal(canonicalAtgUrl(url), SHOW, url);
  }
});

test('other sites and malformed paths are not ATG', () => {
  for (const url of [
    'https://www.tickets.com/events/foo/bar/',
    'https://www.telecharge.com/The-Outsiders-Tickets',
    'https://www.ticketmaster.com/event/1D00612FD2F54A8B',
    'https://atgtickets.com.evil.example/events/a/b/',
    'https://us.atgtickets.com/venues/orpheum-theatre/',
    'https://us.atgtickets.com/events/wicked-in-concert/',
    'not a url',
    '',
  ]) {
    assert.equal(isAtgUrl(url), false, url);
  }
});

test('a row is ATG by its Source, or by its URL', () => {
  assert.equal(isAtgEvent({ Source: 'atg' }), true);
  assert.equal(isAtgEvent({ URL: SHOW }), true);
  assert.equal(isAtgEvent({ Source: 'telecharge', URL: 'https://www.telecharge.com/X-Tickets' }), false);
  assert.equal(isAtgEvent(null), false);
});
