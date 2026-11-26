// Authenticator-app codes (lib/totp). Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.AUTH_SECRET ??= 'test-secret-'.repeat(4);
const { base32Encode, base32Decode, codeAt, matchCode, newSecret, otpauthUri, sealSecret, openSecret, newRecoveryCodes, hashRecovery, stepOf } = await import('../lib/totp.ts');

// RFC 6238 appendix B, SHA-1: the ASCII secret "12345678901234567890"
const RFC = base32Encode(Buffer.from('12345678901234567890'));

test('codes match the RFC 6238 test vectors', () => {
  assert.equal(codeAt(RFC, stepOf(59 * 1000), 8), '94287082');
  assert.equal(codeAt(RFC, stepOf(1111111109 * 1000), 8), '07081804');
  assert.equal(codeAt(RFC, stepOf(1234567890 * 1000), 8), '89005924');
  assert.equal(codeAt(RFC, stepOf(20000000000 * 1000), 8), '65353130');
  assert.equal(codeAt(RFC, stepOf(59 * 1000)), '287082', 'six digits are the last six');
});

test('base32 round-trips and a new secret is 160 bits', () => {
  const b = Buffer.from([0, 1, 2, 250, 251, 252, 253, 254, 255]);
  assert.deepEqual(base32Decode(base32Encode(b)), b);
  assert.equal(base32Decode(newSecret()).length, 20);
  assert.throws(() => base32Decode('not!base32'));
});

test('a code is accepted for its step and one either side, and never twice', () => {
  const s = newSecret(), now = Date.now(), t = stepOf(now);
  assert.equal(matchCode(s, codeAt(s, t), now), t);
  assert.equal(matchCode(s, codeAt(s, t - 1), now), t - 1, 'phone a little behind');
  assert.equal(matchCode(s, codeAt(s, t + 1), now), t + 1, 'phone a little ahead');
  assert.equal(matchCode(s, codeAt(s, t - 3), now), null, 'too old');
  assert.equal(matchCode(s, codeAt(s, t), now, t), null, 'already used');
  assert.equal(matchCode(s, '12345', now), null);
  assert.equal(matchCode(s, 'abcdef', now), null);
  assert.equal(matchCode(s, ` ${codeAt(s, t).slice(0, 3)} ${codeAt(s, t).slice(3)} `, now), t, 'spaces are ignored');
});

test('the secret is sealed, opens only intact, and the app link carries it', () => {
  const s = newSecret();
  const sealed = sealSecret(s);
  assert.ok(!sealed.includes(s));
  assert.equal(openSecret(sealed), s);
  assert.equal(openSecret(sealed.slice(0, -4) + 'AAAA'), null, 'tampered');
  assert.equal(openSecret('junk'), null);
  assert.equal(openSecret(null), null);
  const uri = otpauthUri('Scraper Portal', 'sam', s);
  assert.match(uri, /^otpauth:\/\/totp\/Scraper%20Portal%3Asam\?secret=[A-Z2-7]+&issuer=Scraper%20Portal/);
});

test('recovery codes: ten, distinct, matched by hash whatever the case or dash', () => {
  const { codes, hashes } = newRecoveryCodes();
  assert.equal(new Set(codes).size, 10);
  assert.match(codes[0], /^[0-9a-f]{5}-[0-9a-f]{5}$/);
  assert.equal(hashRecovery(codes[0].toUpperCase().replace('-', ' ')), hashes[0]);
  assert.ok(!hashes.includes(hashRecovery('00000-00000')));
});
