/**
 * Who may open what. Two roles: an admin sees everything and manages users; a
 * user sees the dashboard home plus the sections an admin has ticked for them.
 *
 * Pure and Edge-safe: middleware.ts decides every request with canAccess(), and
 * the sidebar and the Users screen read the same list, so they cannot disagree.
 */

export type Role = 'admin' | 'user';
export interface Session { username: string; role: Role; access: string[]; /** Actions an admin has taken away from this user */ denied?: string[] }

/** A section is its pages and the API routes those pages call. */
export const SECTIONS: Array<{ key: string; label: string; description: string; pages: string[]; apis: string[] }> = [
  { key: 'events', label: 'Events', description: 'See, add, import and edit events', pages: ['/dashboard/events', '/dashboard/list-event', '/dashboard/import-events'], apis: ['/api/events', '/api/ticketmaster', '/api/vividseats'] },
  { key: 'inventory', label: 'Inventory', description: 'Browse every listing we hold', pages: ['/dashboard/inventory'], apis: [] },
  { key: 'exclusions', label: 'Exclusion rules', description: 'Sections and rows kept off sale', pages: ['/dashboard/exclusions'], apis: ['/api/exclusion-rules'] },
  { key: 'orders', label: 'Orders and purchase accounts', description: 'Handle orders, deliveries and buying accounts', pages: ['/dashboard/orders'], apis: ['/api/orders', '/api/accounts'] },
  { key: 'export', label: 'Export and auto-stop', description: 'What is sent to Automatiq and when; can change what is on sale', pages: ['/dashboard/export-csv'], apis: ['/api/export-csv', '/api/generate-csv', '/api/download-csv', '/api/csv-status', '/api/csv-scheduler', '/api/auto-delete', '/api/danger-upload-csv'] },
  { key: 'scorecard', label: 'Scorecard', description: 'Sales, revenue and marketplace results', pages: ['/dashboard/scorecard'], apis: [] },
  { key: 'drops', label: 'Drops', description: 'New seats and price cuts as they appear', pages: ['/dashboard/drops'], apis: ['/api/drops'] },
  { key: 'coverage', label: 'Coverage', description: 'How well events are being scraped', pages: ['/dashboard/coverage'], apis: ['/api/coverage'] },
  { key: 'proxies', label: 'Proxies', description: 'Scraper network settings', pages: ['/dashboard/proxies'], apis: [] },
];
export const SECTION_KEYS = SECTIONS.map((s) => s.key);

/**
 * What a user may change inside a section they can open. A section lets a user see its pages; each action here
 * is a kind of change an admin can leave with them or take away. A user has every action of their sections unless
 * it is on their `denied` list, so a new action never locks out people who could already do it.
 */
export const ACTIONS: Array<{ key: string; section: string; label: string; can: string }> = [
  { key: 'events.add', section: 'events', label: 'Add and import events', can: 'add or import events' },
  { key: 'events.startStop', section: 'events', label: 'Start and stop events', can: 'start or stop events' },
  { key: 'events.edit', section: 'events', label: 'Edit events: details, markup and CSV settings', can: 'edit events' },
  { key: 'events.delete', section: 'events', label: 'Delete events', can: 'delete events' },
  { key: 'inventory.change', section: 'inventory', label: 'Change or delete listings', can: 'change or delete listings' },
  { key: 'exclusions.edit', section: 'exclusions', label: 'Add, change and remove exclusion rules', can: 'change exclusion rules' },
  { key: 'orders.manage', section: 'orders', label: 'Acknowledge, flag and update orders', can: 'change orders' },
  { key: 'export.run', section: 'export', label: 'Build and send the CSV; change the schedule and auto-stop', can: 'run or change the export' },
  { key: 'drops.settings', section: 'drops', label: 'Change hold, price-cut and alert settings; manage watch areas', can: 'change drop settings' },
  { key: 'proxies.edit', section: 'proxies', label: 'Add, change and remove proxies', can: 'change proxies' },
];
export const ACTION_KEYS = ACTIONS.map((a) => a.key);
/** Only known action keys, once each. */
export const cleanDenied = (v: unknown): string[] => (Array.isArray(v) ? ACTION_KEYS.filter((k) => v.includes(k)) : []);
/** May this user do this kind of change? Admins always may. Having the section is checked separately. */
export const canDo = (session: Pick<Session, 'role' | 'denied'>, action: string): boolean =>
  session.role === 'admin' || !cleanDenied(session.denied).includes(action);
/** Why not, in words, for the person who was refused. */
export const deniedMessage = (action: string) => `You do not have permission to ${ACTIONS.find((a) => a.key === action)?.can ?? 'do this'}. Ask an admin.`;
// Changes made through an API route (not a server action) and the action that covers them
const API_WRITE: Record<string, string> = { orders: 'orders.manage', export: 'export.run' };

const ADMIN_ONLY = ['/dashboard/admin', '/api/users'];
/** The only pages outside a section that every signed-in user may open. */
const OPEN_TO_ALL = ['/dashboard', '/dashboard/account'];
const under = (pathname: string, prefix: string) => pathname === prefix || pathname.startsWith(prefix + '/');

/** The section a page or API path belongs to, 'admin' for admin-only paths, or null when any signed-in user may use it. */
export function sectionOf(pathname: string): string | null {
  if (ADMIN_ONLY.some((p) => under(pathname, p))) return 'admin';
  return SECTIONS.find((s) => [...s.pages, ...s.apis].some((p) => under(pathname, p)))?.key ?? null;
}

export function canAccess(session: Pick<Session, 'role' | 'access' | 'denied'>, pathname: string, method = 'GET'): boolean {
  if (session.role === 'admin') return true;
  // Feature switches are read by every page, changed only by an admin
  if (under(pathname, '/api/feature-flags')) return method === 'GET';
  // The dashboard home reads this, and the read is what wakes the auto-stop job after a restart
  if (method === 'GET' && pathname === '/api/auto-delete') return true;
  // Coverage can be seen; starting, stopping and cleaning up the scraper machines is for admins
  if (under(pathname, '/api/coverage') && method !== 'GET') return false;
  const section = sectionOf(pathname);
  // Deny by default: a page or API not listed in a section is admin-only, so one added later and forgotten here is not open to everyone
  if (section === null) return OPEN_TO_ALL.includes(pathname.replace(/\/$/, ''));
  if (section === 'admin' || !session.access.includes(section)) return false;
  // A change through one of the section's API routes needs the section's action too
  const write = method !== 'GET' && method !== 'HEAD' && under(pathname, '/api') ? API_WRITE[section] : null;
  return !write || canDo(session, write);
}

/** Only known section keys, once each. */
export const cleanAccess = (v: unknown): string[] =>
  Array.isArray(v) ? SECTION_KEYS.filter((k) => v.includes(k)) : [];

/**
 * Two-step sign-in is mandatory for every account once it is a week old (owner's rule, 2026-11-27).
 * Until then it is optional, unless an admin requires it now. An account with no creation date
 * is treated as past its week.
 */
export const TWO_STEP_GRACE_DAYS = 7;
export const twoStepDueAt = (createdAt: string | Date | null | undefined): number =>
  createdAt ? new Date(createdAt).getTime() + TWO_STEP_GRACE_DAYS * 86_400_000 : 0;
export const mustUseTwoStep = (u: { require2fa?: boolean; createdAt?: string | Date | null }, now = Date.now()): boolean =>
  !!u.require2fa || now >= twoStepDueAt(u.createdAt);
