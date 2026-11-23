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
  assert.equal(canAccess(u, '/dashboard/ordersX'), true, 'a prefix match needs a path boundary: this is not the orders section');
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
