// Keeping part of a cut as margin (lib/cutKeep). Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { keepFactor } from '../lib/cutKeep.ts';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

test('the lift turns a cut into a smaller cut, never into a raise above the old price', () => {
  near(keepFactor(40, 25), 0.7 / 0.6); // 40% under becomes 30% under
  near(keepFactor(50, 50), 1.5); // 50% under becomes 25% under
  // At the old price of 100: cut 40% gives 60, lifted gives 70, still under 100
  assert.ok(60 * keepFactor(40, 25) < 100);
  assert.ok(60 * keepFactor(40, 75) < 100);
});

test('off, missing or nonsense values leave the price alone', () => {
  assert.equal(keepFactor(40, 0), 1);
  assert.equal(keepFactor(0, 25), 1);
  assert.equal(keepFactor(null, 25), 1);
  assert.equal(keepFactor(40, null), 1);
  assert.equal(keepFactor(100, 25), 1);
  assert.equal(keepFactor(-10, 25), 1);
  assert.equal(keepFactor(40, -5), 1);
});

test('the lift is capped', () => {
  assert.equal(keepFactor(90, 75), 2, 'a very deep cut is at most doubled');
  near(keepFactor(40, 100), keepFactor(40, 75)); // never more than 75% kept
});
