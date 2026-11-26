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
