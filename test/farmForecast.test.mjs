import test from 'node:test';
import assert from 'node:assert/strict';
import { jarRole, forecast, reasons, staleReason } from '../lib/farmForecast.js';

const now = Date.UTC(2026, 10, 15, 12);
const inMin = (m) => new Date(now + m * 60_000);
const jar = (o = {}) => ({ status: 'healthy', mintedAt: inMin(-60), expiresAt: inMin(240), ...o });

test('jarRole: what the scraper can still do with a jar', () => {
  assert.equal(jarRole(jar(), now), 'ready');
  assert.equal(jarRole(jar({ leaseUntil: inMin(5) }), now), 'working');
  assert.equal(jarRole(jar({ expiresAt: inMin(20) }), now), 'ending');
  assert.equal(jarRole(jar({ expiresAt: inMin(-1) }), now), null);
  assert.equal(jarRole(jar({ status: 'dead' }), now), null);
  const ips = Array.from({ length: 8 }, (_, i) => `p${i}`);
  assert.equal(jarRole(jar({ ips, ipsMint: inMin(-60) }), now), 'spent');
  // the address list belongs to the previous token in this slot — does not count
  assert.equal(jarRole(jar({ ips, ipsMint: inMin(-400) }), now), 'ready');
  // a spent jar still held by a page keeps working
  assert.equal(jarRole(jar({ ips, ipsMint: inMin(-60), leaseUntil: inMin(5) }), now), 'working');
});

const set = (count, min, alive = true) => Array.from({ length: count }, () => ({ exp: +inMin(min), alive }));

test('forecast: surplus now, short later', () => {
  // 10 units, 6 needed: +4 spare today, but 6 of them run out in 40 minutes
  const units = [...set(6, 40), ...set(4, 280)];
  const stopped = forecast({ units, needed: 6, now });
  assert.equal(stopped.outlook, 'falling');
  assert.equal(stopped.shortInMin, 40);

  // same pool, workers able to make 6 an hour: holds, but only because they keep going
  const fed = forecast({ units, needed: 6, mintRate: 6, lifeMin: 100, now });
  assert.equal(fed.outlook, 'depends');
  assert.equal(fed.runwayMin, 40);
  assert.ok(fed.points.every((p) => p.expected <= 10), 'only replaces what exists — never more than the slots');
});

test('forecast: a quiet worker\'s units are not replaced by another worker', () => {
  const units = [...set(10, 60, false), ...set(2, 280)];
  const f = forecast({ units, needed: 6, mintRate: 20, lifeMin: 300, now });
  assert.equal(f.outlook, 'falling');
  assert.equal(f.shortInMin, 60);
});

test('forecast: empty slots on a live worker get filled', () => {
  const f = forecast({ units: set(2, 280), needed: 6, mintRate: 6, lifeMin: 300, emptySlots: 8, now });
  assert.equal(f.outlook, 'short');
  assert.equal(f.settle, 10);
});

test('forecast: a replacement lasts as long as its own worker\'s units', () => {
  // 6 short-lived (43 min) + 6 long-lived (5 h) units, all due soon, workers keeping up
  const units = [
    ...set(6, 20).map((u) => ({ ...u, life: 43 })),
    ...set(6, 20).map((u) => ({ ...u, life: 300 })),
  ];
  const f = forecast({ units, needed: 6, mintRate: 60, now, stepMin: 5 });
  assert.equal(f.outlook, 'depends');
  assert.equal(f.settle, 12, 'both kinds keep being replaced');
  // with no pace to spare the short-lived ones cannot be kept up: 43-min units need 8.4 an hour
  const slow = forecast({ units, needed: 9, mintRate: 4, now, stepMin: 5 });
  assert.equal(slow.outlook, 'falling');
});

test('forecast: how many events stop updating, and when', () => {
  // 10 units keep 50 events each fresh; 400 events need 8. All run out at 40 min, nothing replaces them.
  const f = forecast({ units: set(10, 40, false), needed: 8, events: 400, perUnitStale: 50, now });
  assert.equal(f.staleBelow, 8);
  assert.equal(f.staleIfStopMin, 40);
  assert.equal(f.allStaleIfStopMin, 40);
  assert.equal(f.staleInMin, 40);
  assert.equal(f.stalePeak, 400);
  assert.equal(f.points[0].staleExpected, 0);
});

test('forecast: secure and short', () => {
  assert.equal(forecast({ units: set(10, 299), needed: 6, now, horizonMin: 290 }).outlook, 'secure');
  assert.equal(forecast({ units: set(3, 299), needed: 6, now }).outlook, 'short');
  assert.equal(forecast({ units: [], needed: 0, now }).outlook, 'secure');
});

test('reasons: names what the data shows', () => {
  const f = forecast({ units: set(3, 30, false), needed: 6, now });
  const why = reasons(f, { jarsNeeded: 6, jarsAvailable: 3, jarsFree: 0, jarsSpent: 0 }, [
    { machineId: 'DESKTOP1-aa', minting: false, behind: false, idleMinutes: 90 },
    { machineId: 'DESKTOP2-bb', minting: true, behind: false, idleMinutes: 1 },
  ]);
  assert.match(why[0], /1 worker is switched off or stuck \(Desktop 1\)/);
  assert.ok(why.some((w) => /Only one worker \(Desktop 2\)/.test(w)));
});

test('staleReason: names the side at fault', () => {
  assert.match(staleReason({ jarsAvailable: 3, jarsNeeded: 6, jarsInUse: 3, jarsFree: 0 }), /not enough/);
  assert.match(staleReason({ jarsAvailable: 12, jarsNeeded: 6, jarsInUse: 2, jarsFree: 10 }), /Only 2 of the 6/);
  assert.match(staleReason({ jarsAvailable: 12, jarsNeeded: 6, jarsInUse: 12, jarsFree: 0 }), /waiting for units/);
  assert.match(staleReason({ jarsAvailable: 12, jarsNeeded: 6, jarsInUse: 8, jarsFree: 4 }), /scraper side/);
});
