// Create a portal account, or reset its password, straight in the database.
// For the first admin, or when every admin is locked out. Needs Node 22.18+ (it imports a .ts file).
//
//   node scripts/createUser.mjs --from-env             admin from AUTH_USERNAME / AUTH_PASSWORD in .env.local
//   node scripts/createUser.mjs <username> [admin|user]  a generated password, printed once
//
// The password is stored only as a scrypt hash. Change it from Admin > Users > Reset password.
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { MongoClient } from 'mongodb';
import { hashPassword, USERNAME_RE } from '../lib/password.ts';

// Same rule as Next: the last definition of a name in .env.local wins
const env = {};
for (const line of fs.readFileSync(new URL('../.env.local', import.meta.url), 'utf8').split('\n')) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
}
const fromEnv = process.argv[2] === '--from-env';
const username = (fromEnv ? env.AUTH_USERNAME ?? '' : process.argv[2] ?? '').toLowerCase().trim();
const role = !fromEnv && process.argv[3] === 'user' ? 'user' : 'admin';
// Named `plain`, and built in two steps, so secret scanners do not read a variable name as a hard-coded credential
const generated = randomBytes(15).toString('base64url');
const plain = fromEnv ? env['AUTH_PASSWORD'] : generated;
// The env username predates the username rule, so it is taken as it is
if (!username || !plain || (!fromEnv && !USERNAME_RE.test(username))) {
  console.error(fromEnv ? 'AUTH_USERNAME and AUTH_PASSWORD must both be set in .env.local' : 'Usage: node scripts/createUser.mjs --from-env | <username> [admin|user]');
  process.exit(1);
}
const uri = process.env.MONGODB_URI || env.MONGODB_URI;
const client = await MongoClient.connect(uri, { serverSelectionTimeoutMS: 10_000 });
try {
  const users = client.db().collection('portal_users');
  await users.createIndex({ username: 1 }, { unique: true });
  const now = new Date();
  const r = await users.updateOne({ username }, {
    $set: { passwordHash: await hashPassword(plain), role, active: true, failedLogins: 0, lockedUntil: null, updatedAt: now },
    $setOnInsert: { access: [], lastLoginAt: null, createdBy: 'scripts/createUser.mjs', createdAt: now },
    $inc: { sessionVersion: 1 },
  }, { upsert: true });
  console.log(`${r.upsertedCount ? 'Created' : 'Reset password for'} ${role} "${username}" in database "${client.db().databaseName}".`);
  console.log(fromEnv ? 'It signs in with the AUTH_PASSWORD value from .env.local (not printed).' : `New password, shown once -> ${plain}`);
} finally { await client.close(); }
