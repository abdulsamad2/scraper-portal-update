// Run: node --test test/ipPlace.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { isPublicIp, placeOf } from '../lib/ipPlace.ts';

test('only a public address says where a machine is', () => {
  for (const ip of ['8.8.8.8', '::ffff:99.88.236.4', '2001:4860:4860::8888', '172.32.0.1']) assert.equal(isPublicIp(ip), true, ip);
  for (const ip of ['', null, 'unknown', '::1', '::ffff:127.0.0.1', '127.0.0.1', '10.1.2.3', '192.168.1.9', '172.16.0.1', '172.31.9.9', '169.254.1.1', 'fd00::1', 'fe80::1', 'evil.com/x'])
    assert.equal(isPublicIp(ip), false, String(ip));
});

test('a place is asked once, and a failed lookup is not an error', async () => {
  let calls = 0;
  const ok = async () => { calls++; return { json: async () => ({ success: true, country: 'United States', country_code: 'US', city: 'Dallas', connection: { isp: 'Example Net' } }) }; };
  assert.deepEqual(await placeOf('8.8.4.4', ok), { country: 'United States', code: 'US', city: 'Dallas', isp: 'Example Net' });
  await placeOf('8.8.4.4', ok);
  assert.equal(calls, 1);
  assert.equal(await placeOf('1.1.1.1', async () => { throw new Error('down'); }), null);
  assert.equal(await placeOf('127.0.0.1', async () => { throw new Error('must not be asked'); }), null);
});
