// The model behind the Order analysis drivers (lib/glm). Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { fitGlm } from '../lib/glm.ts';

test('logistic: recovers an odds ratio built into the data', () => {
  // Level B has odds 0.2 (1 in 6), level A odds 0.05 (1 in 21): an odds ratio of 4
  const x = [], y = [];
  for (let i = 0; i < 2100; i++) { x.push({ g: 'A' }); y.push(i % 21 === 0 ? 1 : 0); }
  for (let i = 0; i < 600; i++) { x.push({ g: 'B' }); y.push(i % 6 === 0 ? 1 : 0); }
  const fit = fitGlm({ family: 'logistic', x, y, ridge: 0 });
  assert.ok(fit.converged);
  const b = fit.effects.find((e) => e.level === 'B');
  assert.equal(b.reference, 'A');
  assert.ok(Math.abs(b.ratio - 4) < 0.01, `ratio ${b.ratio}`);
  assert.ok(b.significant && b.low < 4 && b.high > 4);
});

test('logistic: holding a confounder fixed removes a false effect', () => {
  // Market M looks bad only because its orders are late; lateness is what fails
  const x = [], y = [];
  const add = (m, late, n, fails) => { for (let i = 0; i < n; i++) { x.push({ market: m, late }); y.push(i < fails ? 1 : 0); } };
  add('M', 'yes', 800, 80); add('M', 'no', 200, 2);
  add('S', 'yes', 200, 20); add('S', 'no', 800, 8);
  const fit = fitGlm({ family: 'logistic', x, y, reference: { market: 'S', late: 'no' }, ridge: 0 });
  const m = fit.effects.find((e) => e.feature === 'market');
  const late = fit.effects.find((e) => e.feature === 'late');
  assert.ok(Math.abs(m.ratio - 1) < 0.05, `market ratio ${m.ratio}: no effect of its own`);
  assert.ok(late.ratio > 8 && late.significant);
});

test('poisson with exposure: rate ratio per listing, and rare levels fold into Other', () => {
  const x = [], y = [], e = [];
  for (let i = 0; i < 200; i++) { x.push({ type: 'NBA' }); y.push(i % 2); e.push(100); }   // 0.005 per listing
  for (let i = 0; i < 200; i++) { x.push({ type: 'NFL' }); y.push(3); e.push(200); }       // 0.015 per listing
  for (let i = 0; i < 5; i++) { x.push({ type: 'WWE' }); y.push(0); e.push(10); }
  const fit = fitGlm({ family: 'poisson', x, y, exposure: e, ridge: 0 });
  const nfl = fit.effects.find((r) => r.level === 'NFL');
  assert.ok(Math.abs(nfl.ratio - 3) < 0.01, `rate ratio ${nfl.ratio}`);
  assert.ok(fit.effects.some((r) => r.level === 'Other' && r.n === 5));
});
