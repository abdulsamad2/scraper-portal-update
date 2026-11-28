// The server-side result cache (lib/serverCache). Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { cached, clearCache } from '../lib/serverCache.ts';

test('a result is reused until it expires, and concurrent callers share one computation', async () => {
  clearCache();
  let runs = 0;
  const work = async () => { runs++; return runs; };
  const [a, b] = await Promise.all([cached('k', 1000, work, 0), cached('k', 1000, work, 10)]);
  assert.deepEqual([a, b, runs], [1, 1, 1]);
  assert.equal(await cached('k', 1000, work, 500), 1, 'still fresh');
  assert.equal(await cached('k', 1000, work, 2000), 2, 'expired, computed again');
});

test('a failure is not kept', async () => {
  clearCache();
  await assert.rejects(cached('bad', 1000, async () => { throw new Error('db down'); }, 0));
  assert.equal(await cached('bad', 1000, async () => 'ok', 1), 'ok');
});
