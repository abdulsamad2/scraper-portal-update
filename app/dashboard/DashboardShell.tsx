'use client';

import Link from 'next/link';
import WatchAlerts from './WatchAlerts';
import { usePathname, useRouter } from 'next/navigation';
import { canAccess, type Role } from '@/lib/access';
import { useState, useEffect } from 'react';
import {
  LayoutDashboard,
  Calendar,
  Plus,
  Menu,
  Package,
  Download,
  LogOut,
  ShoppingCart,
  X,
  SignalHigh,
  Filter,
  Search,
  Shield,
  Users,
  ChevronsLeft,
  ChevronsRight, Zap,
  Gauge, Trophy, UserRound
} from 'lucide-react';

interface FeatureFlags {
  events: string;
  inventory: string;
  exclusionRules: string;
  importEvents: string;
  addEvent: string;
  orders: string;
  exportCsv: string;
  purchaseAccounts: string;
  proxies: string;
}

const DEFAULT_FLAGS: FeatureFlags = {
  events: 'enabled', inventory: 'enabled', exclusionRules: 'enabled', importEvents: 'enabled',
  addEvent: 'enabled', orders: 'enabled', exportCsv: 'enabled',
  purchaseAccounts: 'enabled', proxies: 'enabled',
};

/** Normalize legacy booleans from DB */
function normalizeFlag(value: unknown): string {
  if (value === true || value === 'enabled') return 'enabled';
  if (value === 'hidden') return 'hidden';
  if (value === false || value === 'disabled') return 'disabled';
  return 'enabled';
}

export interface ShellUser { username: string; role: Role; access: string[]; twoStep?: { enabled: boolean; dueAt: number } }

/**
 * The sidebar and page frame. Who is signed in and which features are on arrive from the server
 * (layout.tsx), so the first paint already shows only the pages this person may open.
 */
const DashboardShell = ({ children, initialMe, initialFlags }: { children: React.ReactNode; initialMe: ShellUser; initialFlags?: Partial<FeatureFlags> }) => {
  const pathname = usePathname();
  const router = useRouter();
  // Only matters under the lg width, where the menu is a drawer over the page: it starts closed so a phone shows the page, not the menu
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [flags, setFlags] = useState<FeatureFlags>({ ...DEFAULT_FLAGS, ...initialFlags });
  const [me, setMe] = useState<ShellUser>(initialMe);
  const isAdmin = me?.role === 'admin';

  // Auto-collapse on small desktop widths (< xl). User manual toggle persists in localStorage and wins.
  useEffect(() => {
    const stored = localStorage.getItem('sidebarCollapsed_v2');
    if (stored !== null) {
      setIsCollapsed(stored === '1');
      return;
    }
    // Auto-collapse on anything narrower than a wide desktop so wide tables
    // (events page) don't truncate the Event Name column.
    const apply = () => setIsCollapsed(window.innerWidth < 1536 && window.innerWidth >= 1024);
    apply();
    window.addEventListener('resize', apply);
    return () => window.removeEventListener('resize', apply);
  }, []);

  const toggleCollapsed = () => {
    setIsCollapsed(prev => {
      const next = !prev;
      localStorage.setItem('sidebarCollapsed_v2', next ? '1' : '0');
      return next;
    });
  };

  useEffect(() => {
    fetch('/api/feature-flags')
      .then(res => res.json())
      .then(data => {
        if (data.success && data.flags) {
          const merged = { ...DEFAULT_FLAGS };
          for (const key of Object.keys(DEFAULT_FLAGS) as (keyof FeatureFlags)[]) {
            if (data.flags[key] !== undefined) {
              merged[key] = normalizeFlag(data.flags[key]);
            }
          }
          setFlags(merged);
        }
      })
      .catch(() => {});

    // Who am I, as the database has me now. Each call also renews the session, so an open
    // tab stays signed in; a 401 means access was removed or changed, and we go to the login page.
    const whoAmI = () => fetch('/api/auth/me')
      .then(res => {
        if (res.status === 401) { router.push('/login'); return null; }
        return res.ok ? res.json() : null;
      })
      .then(data => { if (data?.role) setMe(data); })
      .catch(() => {});
    whoAmI();
    // Sessions last 30 minutes; renewing every 5 keeps an open tab signed in and picks up changes an admin makes
    const renew = setInterval(whoAmI, 5 * 60_000);
    return () => clearInterval(renew);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Even if the API call fails, redirect to login
    }
    router.push('/login');
    router.refresh();
  };

  const allNavItems = [
    {
      path: '/dashboard',
      label: 'Dashboard',
      icon: <LayoutDashboard className="w-5 h-5" />,
      flagKey: null, // always visible
    },
    {
      path: '/dashboard/events',
      label: 'Events',
      icon: <Calendar className="w-5 h-5" />,
      flagKey: 'events' as keyof FeatureFlags,
    },
    {
      path: '/dashboard/inventory',
      label: 'Inventory',
      icon: <Package className="w-5 h-5" />,
      flagKey: 'inventory' as keyof FeatureFlags,
    },
    {
      path: '/dashboard/exclusions',
      label: 'Exclusion Rules',
      icon: <Filter className="w-5 h-5" />,
      flagKey: 'exclusionRules' as keyof FeatureFlags,
    },
    {
      path: '/dashboard/import-events',
      label: 'Import Events',
      icon: <Search className="w-5 h-5" />,
      flagKey: 'importEvents' as keyof FeatureFlags,
    },
    {
      path: '/dashboard/list-event',
      label: 'Add Event',
      icon: <Plus className="w-5 h-5" />,
      flagKey: 'addEvent' as keyof FeatureFlags,
    },
    {
      path: '/dashboard/orders',
      label: 'Orders',
      icon: <ShoppingCart className="w-5 h-5" />,
      flagKey: 'orders' as keyof FeatureFlags,
    },
    {
      path: '/dashboard/orders/accounts',
      label: 'Accounts',
      icon: <Users className="w-5 h-5" />,
      flagKey: 'purchaseAccounts' as keyof FeatureFlags,
    },
    {
      path: '/dashboard/export-csv',
      label: 'Export CSV',
      icon: <Download className="w-5 h-5" />,
      flagKey: 'exportCsv' as keyof FeatureFlags,
    },
    {
      path: '/dashboard/scorecard',
      label: 'Scorecard',
      icon: <Trophy className="w-5 h-5" />,
    },
    {
      path: '/dashboard/drops',
      label: 'Seat Drops',
      icon: <Zap className="w-5 h-5" />,
    },
    {
      path: '/dashboard/proxies',
      label: 'Proxies',
      icon: <SignalHigh className="w-5 h-5" />,
      flagKey: 'proxies' as keyof FeatureFlags,
    },
    {
      path: '/dashboard/coverage',
      label: 'Coverage',
      icon: <Gauge className="w-5 h-5" />,
    },
  ];

  const navItems = allNavItems.filter(item => (!item.flagKey || flags[item.flagKey] === 'enabled') && canAccess(me, item.path));

  const comingSoonItems = flags.proxies === 'enabled' ? [] : [
    {
      label: 'Proxies',
      icon: <SignalHigh className="w-5 h-5" />,
      description: 'Manage Proxies'
    },
  ];

  return (
    <div className="flex h-dvh overflow-hidden bg-gradient-to-br from-slate-50 to-slate-100">
      {/* Sidebar */}
      <aside className={`bg-white ${isCollapsed ? 'lg:w-16' : 'lg:w-64'} w-64 max-w-[90vw] h-dvh shadow-xl transition-all duration-300 ease-in-out border-r border-slate-200 overflow-hidden ${
        isSidebarOpen ? 'translate-x-0' : '-translate-x-full'
      } fixed lg:relative lg:translate-x-0 z-50 flex flex-col`}>

        {/* Logo + collapse toggle */}
        <div className={`flex items-center justify-between gap-2 ${isCollapsed ? 'lg:px-2' : 'px-5'} py-4 border-b border-slate-100 shrink-0`}>
          <div className={`flex items-center gap-3 min-w-0 ${isCollapsed ? 'lg:hidden' : ''}`}>
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-purple-500 to-indigo-600 flex items-center justify-center shadow-md shadow-purple-200 shrink-0">
              <Package className="w-4 h-4 text-white" />
            </div>
            <span className="text-base font-bold text-slate-800 truncate">TMC Portal</span>
          </div>
          {/* Desktop collapse toggle */}
          <button
            onClick={toggleCollapsed}
            title={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className={`hidden lg:flex items-center justify-center p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-700 transition-colors ${isCollapsed ? 'lg:mx-auto' : ''}`}
          >
            {isCollapsed ? <ChevronsRight className="w-4 h-4" /> : <ChevronsLeft className="w-4 h-4" />}
          </button>
          {/* Mobile close */}
          <button onClick={() => setIsSidebarOpen(false)} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 transition-colors lg:hidden">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Nav */}
        <div className={`flex-1 overflow-y-auto overscroll-contain ${isCollapsed ? 'lg:px-2' : 'px-3'} py-4 min-h-0`}>
          <p className={`text-[10px] font-bold text-slate-400 uppercase tracking-widest px-2 mb-2 ${isCollapsed ? 'lg:hidden' : ''}`}>Menu</p>
          <nav className="space-y-0.5">
            {navItems.map((item) => {
              const active = pathname === item.path || (
                item.path !== '/dashboard' &&
                pathname.startsWith(item.path) &&
                !navItems.some(other => other.path !== item.path && other.path.startsWith(item.path) && pathname.startsWith(other.path))
              );
              return (
                <Link
                  key={item.path}
                  href={item.path}
                  title={isCollapsed ? item.label : undefined}
                  className={`flex items-center gap-3 ${isCollapsed ? 'lg:justify-center lg:px-2' : 'px-3'} py-2.5 rounded-xl transition-all duration-150 group ${
                    active
                      ? 'bg-gradient-to-r from-purple-600 to-indigo-600 text-white shadow-md shadow-purple-200'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                  }`}
                >
                  <span className={`shrink-0 transition-transform duration-150 ${active ? '' : 'group-hover:scale-105'}`}>
                    {item.icon}
                  </span>
                  <span className={`font-medium text-sm truncate flex-1 ${isCollapsed ? 'lg:hidden' : ''}`}>{item.label}</span>
                </Link>
              );
            })}
          </nav>

          {comingSoonItems.length > 0 && !isCollapsed && (
            <div className="mt-5 pt-4 border-t border-slate-100">
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest px-2 mb-2">Coming Soon</p>
              {comingSoonItems.map((item, index) => (
                <div key={index} className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-slate-300 cursor-not-allowed">
                  <span className="shrink-0">{item.icon}</span>
                  <span className="font-medium text-sm truncate flex-1">{item.label}</span>
                  <span className="text-[10px] font-semibold bg-amber-50 text-amber-500 border border-amber-200 px-2 py-0.5 rounded-full">Soon</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className={`${isCollapsed ? 'lg:px-2' : 'px-3'} py-4 border-t border-slate-100 shrink-0`}>
          <Link
            href="/dashboard/account"
            title={isCollapsed ? 'Account & security' : undefined}
            className={`flex items-center gap-3 ${isCollapsed ? 'lg:justify-center lg:px-2' : 'px-3'} py-2.5 rounded-xl w-full transition-colors mb-1 ${
              pathname === '/dashboard/account' ? 'bg-slate-900 text-white' : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <UserRound className="w-5 h-5 shrink-0" />
            <span className={`font-medium text-sm truncate ${isCollapsed ? 'lg:hidden' : ''}`}>{me ? me.username : 'Account'}</span>
          </Link>
          {isAdmin && (
            <Link
              href="/dashboard/admin"
              title={isCollapsed ? 'Admin' : undefined}
              className={`flex items-center gap-3 ${isCollapsed ? 'lg:justify-center lg:px-2' : 'px-3'} py-2.5 rounded-xl w-full transition-colors mb-1 ${
                pathname === '/dashboard/admin'
                  ? 'bg-gradient-to-r from-red-600 to-rose-600 text-white shadow-md'
                  : 'text-slate-400 hover:text-red-600 hover:bg-red-50'
              }`}
            >
              <Shield className="w-5 h-5 shrink-0" />
              <span className={`font-medium text-sm ${isCollapsed ? 'lg:hidden' : ''}`}>Admin</span>
            </Link>
          )}
          <button
            onClick={handleLogout}
            title={isCollapsed ? 'Logout' : undefined}
            className={`flex items-center gap-3 ${isCollapsed ? 'lg:justify-center lg:px-2' : 'px-3'} py-2.5 rounded-xl w-full text-slate-500 hover:text-red-600 hover:bg-red-50 transition-colors`}
          >
            <LogOut className="w-5 h-5 shrink-0" />
            <span className={`font-medium text-sm ${isCollapsed ? 'lg:hidden' : ''}`}>Logout</span>
          </button>
          <p className={`text-[10px] text-slate-300 text-center mt-3 ${isCollapsed ? 'lg:hidden' : ''}`}>Made in dark mode 🌙</p>
        </div>
      </aside>

      {/* Mobile Overlay */}
      {isSidebarOpen && (
        <div className="fixed inset-0 bg-black/50 z-40 lg:hidden" onClick={() => setIsSidebarOpen(false)} />
      )}

      {/* Mobile Menu Button */}
      <button
        onClick={() => setIsSidebarOpen(true)}
        className={`fixed top-4 left-4 z-30 p-2 bg-white rounded-lg shadow-lg lg:hidden transition-transform duration-300 ${
          isSidebarOpen ? 'scale-0' : 'scale-100'
        }`}
      >
        <Menu className="w-5 h-5" />
      </button>

      {/* Main Content */}
      <main className="flex-1 min-h-0 overflow-x-hidden overflow-y-auto overscroll-contain main-content">
        <div className="p-6 lg:p-8 min-w-0">
          {me.twoStep && !me.twoStep.enabled && (
            <div role="status" className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-amber-50 ring-1 ring-amber-200 px-4 py-3 text-sm text-amber-900">
              <span>
                <b>Set up two-step sign-in.</b> From {new Date(me.twoStep.dueAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} you will need a code from an authenticator app to sign in.
              </span>
              {pathname !== '/dashboard/account' && <Link href="/dashboard/account" className="font-semibold text-amber-900 underline underline-offset-2 hover:text-amber-950">Set it up now</Link>}
            </div>
          )}
          {children}
        </div>
      </main>
      <WatchAlerts />
    </div>
  );
};

export default DashboardShell;
