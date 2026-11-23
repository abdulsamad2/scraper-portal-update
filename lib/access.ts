/**
 * Who may open what. Two roles: an admin sees everything and manages users; a
 * user sees the dashboard home plus the sections an admin has ticked for them.
 *
 * Pure and Edge-safe: middleware.ts decides every request with canAccess(), and
 * the sidebar and the Users screen read the same list, so they cannot disagree.
 */

export type Role = 'admin' | 'user';
export interface Session { username: string; role: Role; access: string[] }

/** A section is its pages and the API routes those pages call. */
export const SECTIONS: Array<{ key: string; label: string; pages: string[]; apis: string[] }> = [
  { key: 'events', label: 'Events', pages: ['/dashboard/events', '/dashboard/list-event', '/dashboard/import-events'], apis: ['/api/events', '/api/ticketmaster', '/api/vividseats'] },
  { key: 'inventory', label: 'Inventory', pages: ['/dashboard/inventory'], apis: [] },
  { key: 'exclusions', label: 'Exclusion rules', pages: ['/dashboard/exclusions'], apis: ['/api/exclusion-rules'] },
  { key: 'orders', label: 'Orders and purchase accounts', pages: ['/dashboard/orders'], apis: ['/api/orders', '/api/accounts'] },
  { key: 'export', label: 'Export and auto-stop', pages: ['/dashboard/export-csv'], apis: ['/api/export-csv', '/api/generate-csv', '/api/download-csv', '/api/csv-status', '/api/csv-scheduler', '/api/auto-delete', '/api/danger-upload-csv'] },
  { key: 'scorecard', label: 'Scorecard', pages: ['/dashboard/scorecard'], apis: [] },
  { key: 'drops', label: 'Drops', pages: ['/dashboard/drops'], apis: [] },
  { key: 'coverage', label: 'Coverage', pages: ['/dashboard/coverage'], apis: [] },
  { key: 'proxies', label: 'Proxies', pages: ['/dashboard/proxies'], apis: [] },
];
export const SECTION_KEYS = SECTIONS.map((s) => s.key);

const ADMIN_ONLY = ['/dashboard/admin', '/api/users'];
const under = (pathname: string, prefix: string) => pathname === prefix || pathname.startsWith(prefix + '/');

/** The section a page or API path belongs to, 'admin' for admin-only paths, or null when any signed-in user may use it. */
export function sectionOf(pathname: string): string | null {
  if (ADMIN_ONLY.some((p) => under(pathname, p))) return 'admin';
  return SECTIONS.find((s) => [...s.pages, ...s.apis].some((p) => under(pathname, p)))?.key ?? null;
}

export function canAccess(session: Pick<Session, 'role' | 'access'>, pathname: string, method = 'GET'): boolean {
  if (session.role === 'admin') return true;
  // Feature switches are read by every page, changed only by an admin
  if (under(pathname, '/api/feature-flags')) return method === 'GET';
  // The dashboard home reads this, and the read is what wakes the auto-stop job after a restart
  if (method === 'GET' && pathname === '/api/auto-delete') return true;
  const section = sectionOf(pathname);
  return section === null || (section !== 'admin' && session.access.includes(section));
}

/** Only known section keys, once each. */
export const cleanAccess = (v: unknown): string[] =>
  Array.isArray(v) ? SECTION_KEYS.filter((k) => v.includes(k)) : [];
