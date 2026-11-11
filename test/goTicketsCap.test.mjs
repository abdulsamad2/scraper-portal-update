// The GoTickets listing cap in lib/csvNotes. Pure module, so it imports directly.
// Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';

import { capGoTicketsListings, GO_TICKETS_NOTE } from '../lib/csvNotes.ts';

const row = (event_date, internal_notes = '-tnow -tmplus') => ({ event_date, internal_notes });
const goCount = (rows) => rows.filter(r => r.internal_notes.split(' ').includes(GO_TICKETS_NOTE)).length;

test('off or under the cap: nothing is marked', () => {
  const rows = [row('2026-12-01'), row('2026-12-02')];
  assert.equal(capGoTicketsListings(rows, 0), 0);
  assert.equal(capGoTicketsListings(rows, 2), 0);
  assert.equal(goCount(rows), 0);
});

test('past the cap, the latest events get -go and the soonest keep their spot', () => {
  const rows = [row('2026-12-05'), row('2026-12-01'), row(''), row('2026-12-03'), row('2026-12-01')];
  assert.equal(capGoTicketsListings(rows, 3), 2);
  assert.deepEqual(rows.map(r => r.internal_notes.endsWith(' -go')), [true, false, true, false, false]);
  assert.equal(rows.length, 5); // nothing leaves the file
});

test('a listing already noted -go is not noted twice, and empty notes get just -go', () => {
  const rows = [row('2026-12-01'), row('2026-12-02', '-tnow -GO'), row('2026-12-03', '')];
  capGoTicketsListings(rows, 1);
  assert.equal(rows[1].internal_notes, '-tnow -GO');
  assert.equal(rows[2].internal_notes, '-go');
});

test('listings already noted -go (e.g. dominated, GoTickets only) do not use up the cap', () => {
  const rows = [row('2026-12-01', '-tnow -go'), row('2026-12-02'), row('2026-12-03'), row('2026-12-04', '-go')];
  assert.equal(capGoTicketsListings(rows, 2), 0); // 2 eligible, cap 2
  assert.equal(capGoTicketsListings(rows, 1), 1);
  assert.deepEqual(rows.map(r => r.internal_notes), ['-tnow -go', '-tnow -tmplus', '-tnow -tmplus -go', '-go']);
});

test('120,000 listings capped at 50,000 → exactly 70,000 marked', () => {
  const rows = Array.from({ length: 120_000 }, (_, i) => row(`2026-12-${String(1 + (i % 28)).padStart(2, '0')}`));
  assert.equal(capGoTicketsListings(rows, 50_000), 70_000);
  assert.equal(goCount(rows), 70_000);
  assert.equal(rows.length - goCount(rows), 50_000);
});
