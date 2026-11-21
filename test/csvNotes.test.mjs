// Tests for the internal-notes rules in lib/csvNotes (add / remove on the
// Export CSV page). The module is pure, so it imports directly.
//
// Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  parseNotes,
  normalizeNoteList,
  normalizeNoteLists,
  buildCsvNoteRules,
  applyCsvNoteRules,
  defaultInternalNotes,
  MAX_CSV_NOTES,
  MAX_CSV_NOTE_LEN,
} from '../lib/csvNotes.ts';

test('defaults match the notes the export always wrote', () => {
  const none = buildCsvNoteRules({});
  assert.equal(applyCsvNoteRules(defaultInternalNotes(false), none), '-tnow -tmplus');
  assert.equal(applyCsvNoteRules(defaultInternalNotes(true), none), '-tnow -tmplus -geek');
});

test('parseNotes splits on spaces and commas, strips quotes and drops duplicates ignoring case', () => {
  assert.deepEqual(parseNotes('  -vivid  -stubhub,-VIVID "-x"\n-y '), ['-vivid', '-stubhub', '-x', '-y']);
  assert.equal(parseNotes('a'.repeat(80))[0].length, MAX_CSV_NOTE_LEN);
  assert.deepEqual(parseNotes('   '), []);
});

test('normalizeNoteList drops non-strings and caps the list', () => {
  assert.deepEqual(normalizeNoteList(['-a', 3, null, '-A', '-b -c']), ['-a', '-b', '-c']);
  assert.deepEqual(normalizeNoteList('-a'), []);
  assert.equal(normalizeNoteList(Array.from({ length: 80 }, (_, i) => `-n${i}`)).length, MAX_CSV_NOTES);
});

test('a note in both lists stays only in add', () => {
  assert.deepEqual(normalizeNoteLists({ csvNotesAdd: ['-geek'], csvNotesRemove: ['-GEEK', '-tnow'] }),
    { csvNotesAdd: ['-geek'], csvNotesRemove: ['-tnow'] });
  assert.deepEqual(normalizeNoteLists(null), { csvNotesAdd: [], csvNotesRemove: [] });
});

test('remove strips defaults ignoring case, add appends once', () => {
  const rules = buildCsvNoteRules({ csvNotesAdd: ['-vivid', '-TNOW'], csvNotesRemove: ['-GEEK', '-tmplus'] });
  assert.equal(applyCsvNoteRules(defaultInternalNotes(false), rules), '-tnow -vivid');
  assert.equal(applyCsvNoteRules(defaultInternalNotes(true), rules), '-tnow -vivid');
});

test('removing every default leaves the column blank', () => {
  const rules = buildCsvNoteRules({ csvNotesRemove: ['-tnow', '-tmplus', '-geek'] });
  assert.equal(applyCsvNoteRules(defaultInternalNotes(true), rules), '');
});

test('adding -geek turns it on for every event', () => {
  const rules = buildCsvNoteRules({ csvNotesAdd: ['-geek'] });
  assert.equal(applyCsvNoteRules(defaultInternalNotes(false), rules), '-tnow -tmplus -geek');
  assert.equal(applyCsvNoteRules(defaultInternalNotes(true), rules), '-tnow -tmplus -geek');
});

test('event notes: -gotick when quiet, then page rules, then the event\'s own lists', async () => {
  const { eventInternalNotes, buildCsvNoteRules } = await import('../lib/csvNotes.ts');
  const page = buildCsvNoteRules({ csvNotesAdd: ['-vip'], csvNotesRemove: ['-tmplus'] });
  assert.equal(eventInternalNotes(false, false, page), '-tnow -vip');
  assert.equal(eventInternalNotes(true, true, page), '-tnow -geek -gotick -vip');
  // event says never -gotick, always -hold
  assert.equal(eventInternalNotes(true, true, page, buildCsvNoteRules({ csvNotesAdd: ['-hold'], csvNotesRemove: ['-GOTICK'] })), '-tnow -geek -vip -hold');
  // event forces -gotick and brings back -tmplus the page removed
  assert.equal(eventInternalNotes(false, false, page, buildCsvNoteRules({ csvNotesAdd: ['-gotick', '-tmplus'] })), '-tnow -vip -gotick -tmplus');
});

test('hasGoNote: -gotick as a whole token, any case; -go alone does not count', async () => {
  const { hasGoNote } = await import('../lib/csvNotes.ts');
  assert.equal(hasGoNote('-tnow -GOTICK -vip'), true);
  assert.equal(hasGoNote('-tnow -go'), false);
  assert.equal(hasGoNote('-goticket'), false);
  assert.equal(hasGoNote(undefined), false);
});
