// Pre-upload re-check (lib/inventoryRecheck). Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { changedEvents, dropStaleRows } from '../lib/inventoryRecheck.ts';

test('changedEvents: moved, deleted and unversioned rosters are re-checked; unknown versions are not', () => {
  const before = new Map([['a', 1], ['b', 2], ['c', 5], ['d', undefined]]);
  const after = new Map([['a', 1], ['b', 3], ['d', undefined]]);
  const got = changedEvents(['a', 'b', 'c', 'd', 'ev1'], before, after);
  assert.deepEqual([...got].sort(), ['b', 'c', 'ev1']);
});

test('dropStaleRows: only rows of changed events whose _id is gone are dropped', () => {
  const rows = [
    { event_id: 'a', doc_id: '1' }, // unchanged event: kept even if gone
    { event_id: 'b', doc_id: '2' }, // changed, still live
    { event_id: 'b', doc_id: '3' }, // changed, sold or repriced
    { event_id: 'b' },              // changed, no id: cannot vouch for it
  ];
  const { kept, dropped } = dropStaleRows(rows, new Set(['b']), new Set(['2']));
  assert.deepEqual(kept, [rows[0], rows[1]]);
  assert.equal(dropped, 2);
});

test('dropStaleRows: nothing changed returns the same array', () => {
  const rows = [{ event_id: 'a', doc_id: '1' }];
  assert.equal(dropStaleRows(rows, new Set(), new Set()).kept, rows);
});
