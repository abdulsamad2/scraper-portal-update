// Reading a listing's state on each marketplace after an upload (lib/syncSpeedRules readMarkets). Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readMarkets } from '../lib/syncSpeedRules.ts';

const at = new Date('2026-11-28T10:00:00Z');

test('an add is live once a marketplace confirms it after the build; older confirmations do not count', () => {
  const m = readMarkets('add', at, [
    { exchange: 'viagogo', synced_at: '2026-11-28T10:02:30', last_operation: 'add' },
    { exchange: 'tickpick', synced_at: '2026-11-27T09:00:00', last_operation: 'add' },
    { exchange: 'vividseats', csv_line: 'Y,...' },
    { exchange: 'seatgeek', excluded: true },
    { exchange: 'go_tickets', error: ['Listing price exceeds the maximum'] },
  ]);
  assert.deepEqual(m.map((x) => [x.market, x.state, x.lagMin ?? null]), [
    ['viagogo', 'live', 2.5], ['tickpick', 'pending', null], ['vividseats', 'feed', null], ['seatgeek', 'excluded', null], ['go_tickets', 'error', null],
  ]);
});

test('a removal counts only a delete confirmed after the build', () => {
  const m = readMarkets('remove', at, [
    { exchange: 'gametime', synced_at: '2026-11-28T10:06:00', last_operation: 'delete' },
    { exchange: 'viagogo', synced_at: '2026-11-28T10:01:00', last_operation: 'update' },
  ]);
  assert.deepEqual(m.map((x) => [x.market, x.state, x.lagMin ?? null]), [['gametime', 'removed', 6], ['viagogo', 'pending', null]]);
});
