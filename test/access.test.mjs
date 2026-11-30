// Who may open what, and password hashing (lib/access, lib/password). Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { canAccess, sectionOf, cleanAccess, SECTIONS } from '../lib/access.ts';
import { hashPassword, verifyPassword, passwordProblem, USERNAME_RE } from '../lib/password.ts';

const user = (access) => ({ role: 'user', access });
const admin = { role: 'admin', access: [] };

test('an admin opens everything; a user only the dashboard home and what was ticked', () => {
  for (const p of ['/dashboard', '/dashboard/admin', '/api/users', '/dashboard/orders/accounts', '/api/danger-upload-csv']) assert.equal(canAccess(admin, p, 'POST'), true, p);
  const u = user(['orders']);
  assert.equal(canAccess(u, '/dashboard'), true);
  assert.equal(canAccess(u, '/dashboard/orders/accounts'), true);
  assert.equal(canAccess(u, '/api/orders/poll'), true);
  assert.equal(canAccess(u, '/api/accounts/sync'), true);
  assert.equal(canAccess(u, '/dashboard/export-csv'), false);
  assert.equal(canAccess(u, '/api/danger-upload-csv', 'POST'), false, 'the upload route follows the export section');
  assert.equal(sectionOf('/dashboard/ordersX'), null, 'a prefix match needs a path boundary: this is not the orders section');
  assert.equal(canAccess(u, '/dashboard/ordersX'), false, 'and a page in no section is admin-only');
  assert.equal(canAccess(u, '/api/something-new'), false, 'deny by default');
  assert.equal(canAccess(admin, '/api/something-new'), true);
  assert.equal(canAccess(u, '/dashboard/account'), true, 'everyone has their own account page');
  assert.equal(canAccess(user(['coverage']), '/api/coverage', 'GET'), true, 'coverage can be seen');
  assert.equal(canAccess(user(['coverage']), '/api/coverage', 'POST'), false, 'but not started, stopped or cleaned up');
  assert.equal(canAccess(user(['events']), '/api/coverage', 'GET'), false);
  assert.equal(canAccess(user([]), '/dashboard/orders'), false);
  assert.equal(canAccess(user([]), '/api/auto-delete', 'GET'), true, 'the dashboard home wakes the auto-stop job');
  assert.equal(canAccess(user([]), '/api/auto-delete', 'POST'), false, 'but only the export section may change it');
});

test('user management and the admin page are never open to a user, whatever their list says', () => {
  for (const p of ['/dashboard/admin', '/api/users', '/api/users/anything']) {
    assert.equal(sectionOf(p), 'admin');
    assert.equal(canAccess(user(SECTIONS.map((s) => s.key).concat('admin')), p), false, p);
  }
  assert.equal(canAccess(user([]), '/api/feature-flags', 'GET'), true, 'every page reads the switches');
  assert.equal(canAccess(user([]), '/api/feature-flags', 'PUT'), false, 'only an admin changes them');
});

test('access lists keep only known sections', () => {
  assert.deepEqual(cleanAccess(['orders', 'admin', 'nope', 'orders', 7]), ['orders']);
  assert.deepEqual(cleanAccess('orders'), []);
});

test('passwords: a hash verifies only its own password, is salted, and junk never matches', async () => {
  const a = await hashPassword('correct horse battery'), b = await hashPassword('correct horse battery');
  assert.notEqual(a, b, 'two hashes of one password differ');
  assert.equal(await verifyPassword('correct horse battery', a), true);
  assert.equal(await verifyPassword('correct horse batterx', a), false);
  for (const junk of ['', null, undefined, 'plain', 'scrypt$1$1$1$$', a.replace('scrypt', 'md5')]) assert.equal(await verifyPassword('x', junk), false);
  assert.ok(!a.includes('correct'));
});

test('password and username rules', () => {
  assert.match(passwordProblem('short'), /at least 10/);
  assert.match(passwordProblem('brian-is-great', 'Brian'), /username/);
  assert.match(passwordProblem('aaaaaaaaaaaa'), /repeated/);
  assert.equal(passwordProblem('a long enough one'), null);
  for (const ok of ['sam', 'a.b-c_9']) assert.ok(USERNAME_RE.test(ok), ok);
  for (const no of ['ab', 'Sam', '.sam', 'sam smith', 'a'.repeat(33)]) assert.ok(!USERNAME_RE.test(no), no);
});

test('Automatiq timestamps are read as UTC whatever zone the machine is in', () => {
  // Copied from lib/orderSync.ts, which imports the database and cannot be loaded in a unit test
  const apiDate = (v) => { const s = String(v ?? '').trim(); return new Date(/Z$|[+-]\d\d:?\d\d$/.test(s) || !/\d\d:\d\d/.test(s) ? s : `${s.replace(' ', 'T')}Z`); };
  assert.equal(apiDate('2026-11-23T20:38:28').toISOString(), '2026-11-23T20:38:28.000Z', 'no zone: UTC, not local time');
  assert.equal(apiDate('2026-11-23 20:38:28').toISOString(), '2026-11-23T20:38:28.000Z');
  assert.equal(apiDate('2026-11-23T20:38:28Z').toISOString(), '2026-11-23T20:38:28.000Z');
  assert.equal(apiDate('2026-11-23T20:38:28+02:00').toISOString(), '2026-11-23T18:38:28.000Z', 'a stated zone is respected');
  assert.equal(apiDate('2026-11-01T00:30:00').getUTCMonth(), 10, 'stays in November on a machine east of UTC');
});

test('two-step sign-in: optional for a week, then mandatory; an admin can require it sooner', async () => {
  const { mustUseTwoStep, twoStepDueAt } = await import('../lib/access.ts');
  const DAY = 86_400_000, now = Date.parse('2026-11-27T12:00:00Z');
  assert.equal(mustUseTwoStep({ createdAt: new Date(now - 6 * DAY) }, now), false, 'six days old');
  assert.equal(mustUseTwoStep({ createdAt: new Date(now - 7 * DAY) }, now), true, 'a week old');
  assert.equal(mustUseTwoStep({ createdAt: new Date(now - DAY), require2fa: true }, now), true, 'required by an admin');
  assert.equal(mustUseTwoStep({}, now), true, 'no creation date: past its week');
  assert.equal(twoStepDueAt('2026-11-20T00:00:00Z'), Date.parse('2026-11-27T00:00:00Z'));
});

test('action permissions: a section gives every change in it unless one is taken away', async () => {
  const { canDo, cleanDenied, deniedMessage, ACTIONS } = await import('../lib/access.ts');
  const admin = { role: 'admin', access: [], denied: ['events.startStop'] };
  const user = { role: 'user', access: ['events', 'orders', 'export'], denied: [] };
  assert.equal(canDo(admin, 'events.startStop'), true, 'nothing can be taken from an admin');
  assert.equal(canDo(user, 'events.startStop'), true, 'allowed until an admin takes it away');
  assert.equal(canDo({ ...user, denied: undefined }, 'events.delete'), true, 'a user saved before this existed keeps everything');
  const limited = { ...user, denied: ['events.delete', 'orders.manage', 'export.run'] };
  assert.equal(canDo(limited, 'events.delete'), false);
  assert.equal(canDo(limited, 'events.startStop'), true, 'taking one away leaves the others');
  assert.deepEqual(cleanDenied(['events.delete', 'made.up', 'events.delete']), ['events.delete'], 'only known actions, once each');
  assert.equal(deniedMessage('events.startStop'), 'You do not have permission to start or stop events. Ask an admin.');
  assert.ok(ACTIONS.every((a) => SECTIONS.some((s) => s.key === a.section)), 'every action belongs to a real section');

  // Changes made through API routes follow the same switch; reading stays open
  assert.equal(canAccess(user, '/api/orders/update-status', 'POST'), true);
  assert.equal(canAccess(limited, '/api/orders/update-status', 'POST'), false);
  assert.equal(canAccess(limited, '/api/orders/poll', 'GET'), true);
  assert.equal(canAccess(limited, '/dashboard/orders'), true, 'the page still opens');
  assert.equal(canAccess(limited, '/api/export-csv', 'POST'), false);
  assert.equal(canAccess(limited, '/api/csv-status', 'GET'), true);
});
