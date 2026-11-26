import { redirect } from 'next/navigation';
import DashboardShell from './DashboardShell';
import { userFromCookies, sessionOf } from '@/lib/users';
import { readFlagStates } from '@/lib/featureFlags';
import { mustUseTwoStep, twoStepDueAt } from '@/lib/access';

export const dynamic = 'force-dynamic';

/**
 * Every dashboard page passes through here on the server. The signed-in user is read from the
 * database, not only from the cookie, so a removed, deleted or changed account is turned away at
 * once; and the sidebar is drawn with only the pages this person may open.
 */
export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const [user, flags] = await Promise.all([userFromCookies(), readFlagStates()]);
  // The logout route clears the stale cookie; sending them straight to /login would bounce back here
  if (!user) redirect('/api/auth/logout?next=/login');
  const { username, role, access } = sessionOf(user);
  const twoStep = { enabled: !!user.totpEnabled, dueAt: mustUseTwoStep(user) ? Date.now() : twoStepDueAt((user as { createdAt?: Date }).createdAt) };
  return <DashboardShell initialMe={{ username, role, access, twoStep }} initialFlags={flags}>{children}</DashboardShell>;
}
