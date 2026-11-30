import { headers } from 'next/headers';
import { userFromCookies } from '@/lib/users';
import { cleanAccess, canDo, deniedMessage } from '@/lib/access';

/**
 * Server actions are reachable from any page: Next finds an action by its id, whatever URL the
 * request is sent to, so the page check in middleware.ts does not cover them. Each action file
 * calls this first with the sections whose pages use it.
 *
 * It checks only real action calls (a request carrying Next's action header). The same functions
 * called from inside the server (a page rendering, an API route, the scheduler) are already behind
 * the page and API checks, and the scheduler has no user at all, so those pass.
 *
 * One request runs one action, and that action is what the caller is being let in to do. When it
 * goes on to call another guarded function as part of its own work (stopping an event clears that
 * event's listings), the inner guard must not ask again for a different section: it used to, which
 * refused a user with Events access the moment they started or stopped an event. So once a request
 * has been let in, later guards in the same request pass.
 *
 * @param sections the access keys that may call these actions; admins always may. An empty list
 *   means admins only; null means any signed-in user.
 * @param action a key from lib/access ACTIONS: the kind of change this is. A user who has the
 *   section but has had this action taken away is refused.
 */
const letIn = new WeakSet<object>();

export async function guardAction(sections: string[] | null, action?: string): Promise<void> {
  let h: Awaited<ReturnType<typeof headers>>;
  try { h = await headers(); } catch { return; } // no request: an internal call
  if (!h.get('next-action')) return;
  if (letIn.has(h)) return; // an inner call made by the action this request was let in for
  const user = await userFromCookies();
  if (!user) throw new Error('Not signed in');
  if (user.role !== 'admin' && sections !== null) {
    const access = cleanAccess(user.access);
    if (!sections.some((s) => access.includes(s))) throw new Error('You do not have access to this.');
    if (action && !canDo(user, action)) throw new Error(deniedMessage(action));
  }
  letIn.add(h);
}

/**
 * For an action that does different kinds of change depending on what it is sent (updating an event can be a
 * start, a stop, or an edit): the message to give back when the signed-in user may not do this kind, or null
 * when they may. Always checked, wherever in the request it is called. Internal calls and admins pass.
 */
export async function refusal(action: string): Promise<string | null> {
  let isActionCall = false;
  try { isActionCall = !!(await headers()).get('next-action'); } catch { return null; }
  if (!isActionCall) return null;
  const user = await userFromCookies();
  if (!user) return 'Not signed in';
  return canDo(user, action) ? null : deniedMessage(action);
}
