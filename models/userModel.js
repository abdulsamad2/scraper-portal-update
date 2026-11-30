import mongoose from 'mongoose';

const userSchema = new mongoose.Schema({
  // Always stored lower-case; the unique index is what stops two admins creating the same name at once
  username: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true },
  role: { type: String, enum: ['admin', 'user'], default: 'user' },
  // Section keys from lib/access.ts; ignored for admins, who see everything
  access: { type: [String], default: [] },
  // Action keys from lib/access.ts an admin has taken away; everything else in the user's sections is allowed
  denied: { type: [String], default: [] },
  active: { type: Boolean, default: true },
  // Bumped on any change to password, role, access or active: every older session stops at its next check
  sessionVersion: { type: Number, default: 1 },
  failedLogins: { type: Number, default: 0 },
  lockedUntil: { type: Date, default: null },
  lastLoginAt: { type: Date, default: null },
  createdBy: { type: String, default: null },
  // Two-step sign-in with an authenticator app (lib/totp.ts). Secrets are sealed with AUTH_SECRET.
  totpEnabled: { type: Boolean, default: false },
  totpSecret: { type: String, default: null },
  // A secret being set up, not yet confirmed with a code
  totpPending: { type: String, default: null },
  // The last 30-second step used, so a code works once
  totpLastStep: { type: Number, default: null },
  // Hashes of unused recovery codes
  recoveryCodes: { type: [String], default: [] },
  // Set by an admin: this user must use two-step sign-in, and is walked through setting it up
  require2fa: { type: Boolean, default: false },
  // Found in a data breach at sign-in: they must choose a new password before getting in
  passwordLeaked: { type: Boolean, default: false },
}, { timestamps: true });

// Its own collection: the database already has a `users` collection from an older system
// (different fields, no passwordHash), and sharing it would block the first sign-in.
export const User = mongoose.models.User || mongoose.model('User', userSchema, 'portal_users');

const loginEventSchema = new mongoose.Schema({
  username: { type: String, index: true },
  // login | failed | locked | logout | and admin actions: user-created, user-updated, user-deleted, password-reset
  type: String,
  ok: Boolean,
  detail: String,
  ip: String,
  userAgent: String,
  by: String,
  // History is kept for a year, then MongoDB removes it
  at: { type: Date, default: Date.now, expires: 365 * 24 * 60 * 60 },
}, { collection: 'login_history' });
loginEventSchema.index({ at: -1 });

export const LoginEvent = mongoose.models.LoginEvent || mongoose.model('LoginEvent', loginEventSchema);
