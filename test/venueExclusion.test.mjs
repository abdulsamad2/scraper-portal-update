// Venue-wide exclusions (lib/venueExclusionRules). Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { rulesForEvent, isExcluded, parseRows } from '../lib/venueExclusionRules.ts';

const rule = (o) => ({ venue: 'Madison Square Garden', section: '101', excludeEntireSection: false, excludedRows: [], ...o });

test('a rule applies by venue, then narrows by category, sub category and name', () => {
  const ev = { Venue: '  madison square  garden ', eventType: 'NHL', Event_Name: 'New York Rangers vs. Bruins' };
  assert.equal(rulesForEvent(ev, [rule({})]).length, 1, 'venue matched ignoring case and spaces');
  assert.equal(rulesForEvent(ev, [rule({ category: 'Music' })]).length, 0);
  assert.equal(rulesForEvent(ev, [rule({ category: 'Sports' })]).length, 1, 'no stored category: taken from eventType');
  assert.equal(rulesForEvent(ev, [rule({ category: 'Sports', subCategory: 'nba' })]).length, 0);
  assert.equal(rulesForEvent(ev, [rule({ category: 'Sports', subCategory: 'nhl' })]).length, 1);
  const show = { Venue: 'Madison Square Garden', category: 'Music', subCategory: 'Rock', Event_Name: 'Billy Joel' };
  assert.equal(rulesForEvent(show, [rule({ category: 'Music', subCategory: 'Rock' })]).length, 1);
  assert.equal(rulesForEvent(show, [rule({ category: 'Music', subCategory: 'Pop' })]).length, 0);
  assert.equal(rulesForEvent(show, [rule({ category: 'Concerts' })]).length, 1, 'a rule saved under the old name still applies');
  assert.equal(rulesForEvent(ev, [rule({ nameContains: 'rangers' })]).length, 1);
  assert.equal(rulesForEvent(ev, [rule({ nameContains: 'Knicks' })]).length, 0);
  assert.equal(rulesForEvent(ev, [rule({ isActive: false })]).length, 0, 'paused rules do nothing');
  assert.equal(rulesForEvent({ ...ev, Venue: 'Madison Square Garden, New York, NY' }, [rule({})]).length, 1, 'city suffix ignored');
  assert.equal(rulesForEvent({ Venue: 'Barclays Center' }, [rule({})]).length, 0);
  assert.equal(rulesForEvent({ Venue: '' }, [rule({ venue: '' })]).length, 0, 'an event with no venue never matches');
});

test('a whole section or listed rows are excluded', () => {
  assert.equal(isExcluded('101', 'A', [rule({ excludeEntireSection: true })]), true);
  assert.equal(isExcluded('102', 'A', [rule({ excludeEntireSection: true })]), false);
  assert.equal(isExcluded('101', 'a', [rule({ excludedRows: ['A', 'B'] })]), true, 'row case ignored');
  assert.equal(isExcluded('101', 'C', [rule({ excludedRows: ['A', 'B'] })]), false);
  assert.equal(isExcluded('101', 'A', [rule({ excludedRows: [] })]), false, 'a section with no rows ticked excludes nothing');
});

test('rows typed as a list with number ranges', () => {
  assert.deepEqual(parseRows('a, B 3-5'), ['A', 'B', '3', '4', '5']);
  assert.deepEqual(parseRows('5-3, 4'), ['3', '4', '5']);
  assert.equal(parseRows('1-1000').length, 200);
});

test('an undercut hold covers a drop on the same row that shares a seat', async () => {
  const { undercutFor } = await import('../lib/dropHold.ts');
  const holds = [{ section: '212', row: '13', seats: '9,10,11,12', cutPct: 28 }, { section: '212', row: '14', seats: '1,2', cutPct: 40 }];
  assert.equal(undercutFor({ section: '212', row: '13', newSeats: ['11', '12'] }, holds)?.cutPct, 28, 'the drop is part of the held block');
  assert.equal(undercutFor({ section: ' 212 ', row: '13', newSeats: ['20'] }, holds), null, 'same row, different seats');
  assert.equal(undercutFor({ section: '212', row: '15', newSeats: ['1'] }, holds), null);
  assert.equal(undercutFor({ section: '212', row: '14', newSeats: ['2'] }, []), null);
});
