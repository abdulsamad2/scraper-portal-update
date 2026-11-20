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
