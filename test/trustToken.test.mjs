import test from 'node:test';
import assert from 'node:assert/strict';
process.env.AUTH_SECRET = 'test-only-secret';
const { SignJWT } = await import('jose');
const { jwtVerify } = await import('jose');
const { createTrustToken, trustTokenFits, TRUST_DAYS } = await import('../lib/trustToken.ts');
const key = new TextEncoder().encode('test-only-secret');

const u = { username: 'sam', sv: 3 };

test('a code is remembered for seven days, for that user and session version only', async () => {
  const t = await createTrustToken(u);
  assert.equal(await trustTokenFits(t, u), true);
  assert.equal(await trustTokenFits(t, { username: 'other', sv: 3 }), false);
  assert.equal(await trustTokenFits(t, { username: 'sam', sv: 4 }), false); // password reset, admin edit
  assert.equal(await trustTokenFits(undefined, u), false);
  const { payload: p } = await jwtVerify(t, key);
  assert.equal(p.exp - p.iat, TRUST_DAYS * 86400);
  assert.equal(p.username, undefined); // cannot pass as a session
});

test('an expired one, or a session token, does not count', async () => {
  const old = await new SignJWT({ trust: 'sam', sv: 3 }).setProtectedHeader({ alg: 'HS256' })
    .setExpirationTime(Math.floor(Date.now() / 1000) - 60).sign(key);
  assert.equal(await trustTokenFits(old, u), false);
  const session = await new SignJWT({ username: 'sam', role: 'user', sv: 3 }).setProtectedHeader({ alg: 'HS256' }).setExpirationTime('30m').sign(key);
  assert.equal(await trustTokenFits(session, u), false);
});
