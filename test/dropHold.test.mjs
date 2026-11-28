// Export holds that do not rely on the drop tracker (lib/dropHold). Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { returnHoldMs, heldAfterGone, isUndercut } from '../lib/dropHold.ts';

const MIN = 60_000;

test('seats that went gone are held for an hour, longer each time they flap, up to the cap', () => {
  assert.equal(returnHoldMs(1, 60, 360), 60 * MIN);
  assert.equal(returnHoldMs(3, 60, 360), 180 * MIN);
  assert.equal(returnHoldMs(10, 60, 360), 360 * MIN, 'capped');
  assert.equal(returnHoldMs(0, 60, 360), 0);
  assert.equal(returnHoldMs(5, 0, 360), 0, '0 minutes switches the hold off');
  const now = 1_000 * MIN;
  assert.equal(heldAfterGone(1, now - 59 * MIN, now, 60, 360), true, 'back 59 minutes after vanishing: still held');
  assert.equal(heldAfterGone(1, now - 61 * MIN, now, 60, 360), false, 'quiet for over an hour: ordinary inventory again');
  assert.equal(heldAfterGone(4, now - 200 * MIN, now, 60, 360), true, 'vanished four times: held four hours');
});

test('a new price is an undercut only when well below a settled price in its section', () => {
  assert.equal(isUndercut(66.1, 189.3, 25), true, 'the 23 Nov case');
  assert.equal(isUndercut(150, 189.3, 25), false, '21% lower: an ordinary reprice');
  assert.equal(isUndercut(141.9, 189.3, 25), true, 'just past 25%');
  assert.equal(isUndercut(66.1, null, 25), false, 'nothing settled to compare with');
  assert.equal(isUndercut(66.1, 0, 25), false);
  assert.equal(isUndercut(0, 189.3, 25), false);
  assert.equal(isUndercut(66.1, 189.3, 0), false, '0 switches it off');
});

test('only listings that share a seat with a held block are taken off Sync', async () => {
  // The pure matcher is copied here: lib/dropPurge.ts imports the database, which a unit test must not load
  const src = (await import('node:fs')).readFileSync(new URL('../lib/dropPurge.ts', import.meta.url), 'utf8');
  assert.match(src, /seatsOf\(r\)\.some\(\(s\) => set\.has\(s\)\)/, 'matching is by seat, within one event, section and row');
  assert.match(src, /if \(!settings\?\.uploadToSync \|\| !settings\?\.isScheduled\) return/, 'does nothing while automatic uploads are off');
  assert.match(src, /process\.env\.DROP_PURGE === '0'/, 'can be switched off');
});

test('drops search: every word narrows; a number is a section or row, exactly', async () => {
  const { dropSearchClauses } = await import('../lib/dropHold.ts');
  assert.deepEqual(dropSearchClauses('  '), []);
  const c = dropSearchClauses('raiders 527 17');
  assert.equal(c.length, 3, 'three words, three conditions that must all hold');
  assert.deepEqual(c[0].$or.map((x) => Object.keys(x)[0]), ['joinedName', 'joinedVenue', 'section', 'row', 'eventId']);
  assert.deepEqual(c[1].$or, [{ section: { $regex: '^527$', $options: 'i' } }, { row: { $regex: '^527$', $options: 'i' } }]);
  assert.ok(new RegExp(c[2].$or[1].row.$regex, 'i').test('17') && !new RegExp(c[2].$or[0].section.$regex, 'i').test('117'), '17 is row 17, not section 117');
  assert.deepEqual(dropSearchClauses('GA')[0].$or.map((x) => Object.keys(x)[0]), ['section', 'row'], 'a short code is a section or row');
  assert.equal(dropSearchClauses('a.b(c')[0].$or[0].joinedName.$regex, 'a\\.b\\(c', 'typed punctuation is not a pattern');
});

test('a cut is measured against the price it came from', async () => {
  const { cutPct } = await import('../lib/dropHold.ts');
  assert.equal(cutPct(60, 100), 40);
  assert.equal(cutPct(100, 100), 0);
  assert.equal(cutPct(null, 100), null);
  assert.equal(cutPct(50, 0), null);
});

test('an NLA on a joined drop outranks a sale; no orders is none', async () => {
  const { joinOutcome } = await import('../lib/dropHold.ts');
  assert.equal(joinOutcome([{ status: 'delivered' }, { status: 'rejected' }]), 'nla');
  assert.equal(joinOutcome([{ status: 'delivered' }]), 'sold');
  assert.equal(joinOutcome([{ status: 'invoiced' }]), 'open');
  assert.equal(joinOutcome([]), 'none');
});
