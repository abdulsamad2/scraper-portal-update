import test from 'node:test';
import assert from 'node:assert/strict';
import { jarRole, forecast, staleReason } from '../lib/farmForecast.js';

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

test('forecast: surplus now, short later', () => {
  // 10 units, 6 needed: +4 spare today, but 6 of them run out in 40 minutes
  const expiries = [...Array(6).fill(+inMin(40)), ...Array(4).fill(+inMin(280))];
  const stopped = forecast({ expiries, needed: 6, now });
  assert.equal(stopped.outlook, 'falling');
  assert.equal(stopped.shortInMin, 40);
  assert.equal(stopped.expiringNextHour, 6);

  // same pool, farm delivering 6 an hour: holds, but only because of the arrivals
  const fed = forecast({ expiries, needed: 6, arrivalLives: Array(6).fill(100), now });
  assert.equal(fed.outlook, 'depends');
  assert.equal(fed.runwayMin, 40);
  assert.equal(fed.settle, 10);
  assert.equal(fed.points.at(-1).expected, 10, 'levels off at arrivals x life, does not climb');

  // arrivals cancelled out by scraper retirements
  assert.equal(forecast({ expiries, needed: 6, arrivalLives: Array(6).fill(100), retiredLastHour: 6, now }).outlook, 'falling');
});

test('forecast: mixed 43-minute and 5-hour machines', () => {
  // 12 short-lived + 4 long-lived arrivals an hour sustain 12*43/60 + 4*300/60 = 28.6
  const f = forecast({ expiries: [], needed: 0, arrivalLives: [...Array(12).fill(43), ...Array(4).fill(300)], now });
  assert.equal(f.settle, 29);
  assert.equal(f.points.at(-1).expected, 29);
  assert.equal(f.points.find((p) => p.min === 60).expected, 13, 'long-lived units are still building up at 1h');
});

test('forecast: secure and short', () => {
  const fresh = Array(10).fill(+inMin(299));
  assert.equal(forecast({ expiries: fresh, needed: 6, now, horizonMin: 290 }).outlook, 'secure');
  assert.equal(forecast({ expiries: fresh.slice(0, 3), needed: 6, now }).outlook, 'short');
  assert.equal(forecast({ expiries: [], needed: 0, now }).outlook, 'secure');
});

test('staleReason: names the side at fault', () => {
  assert.match(staleReason({ jarsAvailable: 3, jarsNeeded: 6, jarsInUse: 3, jarsFree: 0 }), /not enough/);
  assert.match(staleReason({ jarsAvailable: 12, jarsNeeded: 6, jarsInUse: 2, jarsFree: 10 }), /Only 2 of the 6/);
  assert.match(staleReason({ jarsAvailable: 12, jarsNeeded: 6, jarsInUse: 12, jarsFree: 0 }), /waiting for units/);
  assert.match(staleReason({ jarsAvailable: 12, jarsNeeded: 6, jarsInUse: 8, jarsFree: 4 }), /scraper side/);
});
