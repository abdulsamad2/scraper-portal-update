import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/dbConnect';
import { User, LoginEvent } from '@/models/userModel';
import { requireAdmin, record, type UserDoc } from '@/lib/users';
import { hashPassword, newPasswordProblem, USERNAME_RE } from '@/lib/password';
import { cleanAccess, cleanDenied, SECTIONS, ACTIONS } from '@/lib/access';

export const dynamic = 'force-dynamic';

/** User management. Admins only: middleware checks the cookie, requireAdmin re-checks against the database. */

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const roleOf = (v: unknown) => (v === 'admin' ? 'admin' : 'user');
const activeAdmins = () => User.countDocuments({ role: 'admin', active: true });

export async function GET(request: NextRequest) {
  const admin = await requireAdmin(request);
  if (admin instanceof NextResponse) return admin;
  await dbConnect();
  const [users, history] = await Promise.all([
    User.find({}, { passwordHash: 0, totpSecret: 0, totpPending: 0, totpLastStep: 0, recoveryCodes: 0, __v: 0 }).sort({ role: 1, username: 1 }).lean(),
    LoginEvent.find({}, { __v: 0 }).sort({ at: -1 }).limit(200).lean(),
  ]);
  return NextResponse.json({ me: admin.username, users, history, sections: SECTIONS.map(({ key, label, description }) => ({ key, label, description, actions: ACTIONS.filter((a) => a.section === key).map((a) => ({ key: a.key, label: a.label })) })) });
}

export async function POST(request: NextRequest) {
  const admin = await requireAdmin(request);
  if (admin instanceof NextResponse) return admin;
  const body = await request.json().catch(() => ({}));
  const username = typeof body.username === 'string' ? body.username.toLowerCase().trim() : '';
  if (!USERNAME_RE.test(username)) return bad('Username: 3 to 32 characters, letters, numbers, dot, dash or underscore.');
  const problem = await newPasswordProblem(body.password, username);
  if (problem) return bad(problem);
  try {
    await User.create({ username, passwordHash: await hashPassword(body.password), role: roleOf(body.role), access: cleanAccess(body.access), denied: cleanDenied(body.denied), require2fa: body.require2fa === true, createdBy: admin.username });
  } catch (e: unknown) {
    if ((e as { code?: number })?.code === 11000) return bad('That username is taken.', 409);
    throw e;
  }
  await record(request, { username, type: 'user-created', ok: true, detail: roleOf(body.role), by: admin.username });
  return NextResponse.json({ success: true });
}

export async function PATCH(request: NextRequest) {
  const admin = await requireAdmin(request);
  if (admin instanceof NextResponse) return admin;
  const body = await request.json().catch(() => ({}));
  const target = await User.findOne({ username: String(body.username ?? '').toLowerCase().trim() }).lean() as unknown as UserDoc | null;
  if (!target) return bad('No such user.', 404);

  const set: Record<string, unknown> = {};
  const notes: string[] = [];
  if (body.role !== undefined && roleOf(body.role) !== target.role) { set.role = roleOf(body.role); notes.push(`role ${set.role}`); }
  if (body.access !== undefined) { set.access = cleanAccess(body.access); notes.push(`access: ${(set.access as string[]).join(', ') || 'none'}`); }
  if (body.denied !== undefined && cleanDenied(body.denied).join() !== cleanDenied(target.denied).join()) {
    set.denied = cleanDenied(body.denied);
    notes.push(`not allowed to: ${(set.denied as string[]).map((k) => ACTIONS.find((a) => a.key === k)?.can).join(', ') || 'nothing taken away'}`);
  }
  if (typeof body.active === 'boolean' && body.active !== target.active) { set.active = body.active; notes.push(body.active ? 'access restored' : 'access removed'); }
  if (body.unlock === true) { set.failedLogins = 0; set.lockedUntil = null; notes.push('unlocked'); }
  if (typeof body.require2fa === 'boolean' && body.require2fa !== !!target.require2fa) {
    set.require2fa = body.require2fa;
    notes.push(body.require2fa ? 'two-step sign-in required' : 'two-step sign-in no longer required');
  }
  // For a lost phone: the user signs in with their password and, if required, sets up a new app
  if (body.reset2fa === true) {
    Object.assign(set, { totpEnabled: false, totpSecret: null, totpPending: null, totpLastStep: null, recoveryCodes: [] });
    notes.push('two-step sign-in reset');
  }
  if (body.password !== undefined) {
    const problem = await newPasswordProblem(body.password, target.username);
    if (problem) return bad(problem);
    set.passwordHash = await hashPassword(body.password);
    set.failedLogins = 0; set.lockedUntil = null; set.passwordLeaked = false;
    notes.push('password reset');
  }
  if (notes.length === 0) return NextResponse.json({ success: true });

  // Someone must always be able to manage users, and nobody locks themselves out by mistake
  const losesAdmin = target.role === 'admin' && target.active && (set.role === 'user' || set.active === false);
  if (losesAdmin && target.username === admin.username) return bad('You cannot remove your own admin access. Ask another admin.');
  if (losesAdmin && (await activeAdmins()) <= 1) return bad('This is the only admin. Make another admin first.');

  // Every existing session of this user ends at its next check
  await User.updateOne({ _id: target._id }, { $set: set, $inc: { sessionVersion: 1 } });
  await record(request, { username: target.username, type: set.passwordHash ? 'password-reset' : 'user-updated', ok: true, detail: notes.join('; '), by: admin.username });
  return NextResponse.json({ success: true });
}

export async function DELETE(request: NextRequest) {
  const admin = await requireAdmin(request);
  if (admin instanceof NextResponse) return admin;
  const username = (request.nextUrl.searchParams.get('username') ?? '').toLowerCase().trim();
  const target = await User.findOne({ username }).lean() as unknown as UserDoc | null;
  if (!target) return bad('No such user.', 404);
  if (target.username === admin.username) return bad('You cannot delete your own account.');
  if (target.role === 'admin' && target.active && (await activeAdmins()) <= 1) return bad('This is the only admin. Make another admin first.');
  await User.deleteOne({ _id: target._id });
  await record(request, { username, type: 'user-deleted', ok: true, by: admin.username });
  return NextResponse.json({ success: true });
}
