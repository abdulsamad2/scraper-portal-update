// Sign-in limits (lib/rateLimit) and the cap on password checks running at once (lib/password). Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { overLimit, clearLimit, clientIp } from '../lib/rateLimit.ts';
import { hashPassword, verifyPassword, PasswordBusy } from '../lib/password.ts';

test('a key is allowed up to its limit, then refused until the window passes', () => {
  const t = 1_000_000;
  for (let i = 0; i < 3; i++) assert.equal(overLimit('t:a', 3, 1000, t), false);
  assert.equal(overLimit('t:a', 3, 1000, t), true);
  assert.equal(overLimit('t:a', 3, 1000, t + 1001), false);
  overLimit('t:b', 1, 1000, t); assert.equal(overLimit('t:b', 1, 1000, t), true);
  clearLimit('t:b'); assert.equal(overLimit('t:b', 1, 1000, t), false);
});

test('the client address is the one the nearest proxy added, not what the client wrote first', () => {
  const req = (h) => new Request('http://x/', { headers: h });
  assert.equal(clientIp(req({ 'x-forwarded-for': '6.6.6.6, 1.2.3.4' })), '1.2.3.4');
  assert.equal(clientIp(req({})), 'unknown');
  process.env.TRUSTED_IP_HEADER = 'x-real-ip';
  assert.equal(clientIp(req({ 'x-forwarded-for': '6.6.6.6', 'x-real-ip': '9.9.9.9' })), '9.9.9.9');
  delete process.env.TRUSTED_IP_HEADER;
});

test('a flood of password checks is turned away instead of running the server out of memory', async () => {
  const stored = await hashPassword('river-stone-password');
  const all = await Promise.allSettled(Array.from({ length: 60 }, () => verifyPassword('wrong-password-x', stored)));
  const busy = all.filter((r) => r.status === 'rejected' && r.reason instanceof PasswordBusy).length;
  assert.ok(busy >= 60 - 4 - 32, `${busy} turned away`);
  assert.ok(all.every((r) => r.status === 'rejected' || r.value === false));
  // and once the flood is over, checks work again
  assert.equal(await verifyPassword('river-stone-password', stored), true);
});

test('a leaked password is found by the first 5 hash characters only; an unreachable service lets it through', async () => {
  const { timesLeaked, newPasswordProblem } = await import('../lib/password.ts');
  // sha1('password') = 5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8
  let asked = '';
  const fake = async (url) => { asked = url; return new Response('0018A45C4D1DEF81644B54AB7F969B88D65:1\r\n1E4C9B93F3F0682250B6CF8331B7EE68FD8:9659365\r\n'); };
  assert.equal(await timesLeaked('password', fake), 9659365);
  assert.equal(asked, 'https://api.pwnedpasswords.com/range/5BAA6');
  assert.equal(await timesLeaked('not-in-the-list', fake), 0);
  assert.equal(await timesLeaked('password', async () => { throw new Error('offline'); }), null);
  assert.equal(await timesLeaked('password', async () => new Response('', { status: 503 })), null);
  assert.match((await newPasswordProblem('short')) ?? '', /at least/);
});
