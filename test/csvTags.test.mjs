// Tests for the CSV tag rules in lib/csvTags (add / remove / exclude on the
// Export CSV page). The module is pure, so it imports directly.
//
// Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeTag,
  normalizeTagList,
  normalizeTagLists,
  buildCsvTagRules,
  applyCsvTagRules,
  hasExcludedTag,
  MAX_CSV_TAGS,
  MAX_CSV_TAG_LEN,
} from '../lib/csvTags.ts';

test('normalizeTag uppercases, trims and strips characters that would split the column', () => {
  assert.equal(normalizeTag('  resale   broker '), 'RESALE BROKER');
  assert.equal(normalizeTag('a,b"c\r\nd'), 'A B C D');
  assert.equal(normalizeTag('x'.repeat(80)).length, MAX_CSV_TAG_LEN);
});

test('normalizeTagList drops non-strings, blanks and duplicates, and caps the list', () => {
  assert.deepEqual(normalizeTagList(['vip', 'VIP ', '', 3, null, ' ']), ['VIP']);
  assert.deepEqual(normalizeTagList('VIP'), []);
  assert.deepEqual(normalizeTagList(undefined), []);
  const many = Array.from({ length: 80 }, (_, i) => `t${i}`);
  assert.equal(normalizeTagList(many).length, MAX_CSV_TAGS);
});

test('normalizeTagLists keeps each tag in its strongest list: exclude, then add, then remove', () => {
  const lists = normalizeTagLists({
    csvTagsAdd: ['pts', 'both', 'x'],
    csvTagsRemove: ['both', 'standard', 'x'],
    csvTagsExclude: ['x', 'resale fan'],
  });
  assert.deepEqual(lists, {
    csvTagsAdd: ['PTS', 'BOTH'],
    csvTagsRemove: ['STANDARD'],
    csvTagsExclude: ['X', 'RESALE FAN'],
  });
  assert.deepEqual(normalizeTagLists(null), { csvTagsAdd: [], csvTagsRemove: [], csvTagsExclude: [] });
});

test('no rules leaves the tags column unchanged', () => {
  const rules = buildCsvTagRules({});
  assert.equal(applyCsvTagRules(['RESALE BROKER'], rules), 'RESALE BROKER');
  assert.equal(hasExcludedTag(['RESALE BROKER'], rules), false);
});

test('remove strips a tag, add appends once, and the row may end up blank', () => {
  const rules = buildCsvTagRules({ csvTagsAdd: ['pts'], csvTagsRemove: ['standard'] });
  assert.equal(applyCsvTagRules(['STANDARD'], rules), 'PTS');
  assert.equal(applyCsvTagRules(['VIP', 'PTS'], rules), 'VIP,PTS');
  assert.equal(applyCsvTagRules(['STANDARD'], buildCsvTagRules({ csvTagsRemove: ['standard'] })), '');
});

test('exclude matches whole tags on the database tags, not the rewritten column', () => {
  const rules = buildCsvTagRules({ csvTagsExclude: ['resale'], csvTagsAdd: ['vip'] });
  assert.equal(hasExcludedTag(['RESALE'], rules), true);
  assert.equal(hasExcludedTag(['RESALE BROKER'], rules), false);
  // An added tag never excludes a row.
  assert.equal(hasExcludedTag(['STANDARD'], buildCsvTagRules({ csvTagsExclude: ['vip'], csvTagsAdd: ['vip'] })), false);
});

test('a tag saved in both add and remove ends up added', () => {
  const rules = buildCsvTagRules({ csvTagsAdd: ['vip'], csvTagsRemove: ['vip'] });
  assert.equal(applyCsvTagRules(['VIP'], rules), 'VIP');
  assert.equal(applyCsvTagRules(['STANDARD'], rules), 'STANDARD,VIP');
});
