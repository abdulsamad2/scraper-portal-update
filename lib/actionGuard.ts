import { headers } from 'next/headers';
import { userFromCookies } from '@/lib/users';
import { cleanAccess } from '@/lib/access';

/**
 * Server actions are reachable from any page: Next finds an action by its id, whatever URL the
 * request is sent to, so the page check in middleware.ts does not cover them. Each action file
 * calls this first with the sections whose pages use it.
 *
 * It checks only real action calls (a request carrying Next's action header). The same functions
 * called from inside the server (a page rendering, an API route, the scheduler) are already behind
 * the page and API checks, and the scheduler has no user at all, so those pass.
 *
 * @param sections the access keys that may call these actions; admins always may. An empty list
 *   means admins only; null means any signed-in user.
 */
export async function guardAction(sections: string[] | null): Promise<void> {
  let isActionCall = false;
  try { isActionCall = !!(await headers()).get('next-action'); } catch { return; } // no request: an internal call
  if (!isActionCall) return;
  const user = await userFromCookies();
  if (!user) throw new Error('Not signed in');
  if (user.role === 'admin' || sections === null) return;
  const access = cleanAccess(user.access);
  if (!sections.some((s) => access.includes(s))) throw new Error('You do not have access to this.');
}
