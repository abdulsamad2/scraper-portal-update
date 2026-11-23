import mongoose from 'mongoose';

const userSchema = new mongoose.Schema({
  // Always stored lower-case; the unique index is what stops two admins creating the same name at once
  username: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true },
  role: { type: String, enum: ['admin', 'user'], default: 'user' },
  // Section keys from lib/access.ts; ignored for admins, who see everything
  access: { type: [String], default: [] },
  active: { type: Boolean, default: true },
  // Bumped on any change to password, role, access or active: every older session stops at its next check
  sessionVersion: { type: Number, default: 1 },
  failedLogins: { type: Number, default: 0 },
  lockedUntil: { type: Date, default: null },
  lastLoginAt: { type: Date, default: null },
  createdBy: { type: String, default: null },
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
