import Link from 'next/link';
import { Suspense } from 'react';
import { periodOf, monthKey } from '@/lib/scorecard';
import { marketLabel } from '@/lib/nlaData';
import OverviewTab from './OverviewTab';
import DropsTab from './DropsTab';
import NlaTab from './NlaTab';
import SpeedTab from './SpeedTab';
import SellsTab from './SellsTab';
import InventoryTab from './InventoryTab';
import { Choices, focusRing } from './ui';

/**
 * Order analysis: where orders come from, which held drops and price cuts went on sale and what became of them,
 * which orders end as NLA, and how fast marketplaces pick up our uploads. One page under the Scorecard, rendered on
 * the server; tab, period, market and filters live in the URL.
 */

export const dynamic = 'force-dynamic';

export type OrdersParams = { tab?: string; period?: string; market?: string; reason?: string; outcome?: string; page?: string; inv?: string };

const TABS: Array<[string, string, string]> = [
  ['overview', 'Summary', 'The answer in a few lines'],
  ['inventory', 'Inventory', 'Which inventory sells and which fails'],
  ['nla', 'Why orders fail', 'What causes NLA'],
  ['sells', 'What sells', 'What makes listings sell'],
  ['drops', 'Drops on sale', 'Held seats and price cuts that went on sale'],
  ['speed', 'Marketplace speed', 'How fast listings go live and come down'],
];
const MARKETS = ['viagogo', 'seatgeek', 'gametime', 'vividseats', 'go_tickets', 'tickpick', 'automatiq_b2b', 'ticket_network_spec'];

export default async function OrderAnalysisPage({ searchParams }: { searchParams: Promise<OrdersParams> }) {
  const sp = await searchParams;
  const now = Date.now();
  const tab = TABS.some(([k]) => k === sp.tab) ? sp.tab! : 'overview';
  // The models need a few months of orders to tell causes apart, so the page opens on three months
  const period = periodOf(sp.period ?? '3m', now);
  const market = (sp.market ?? '').trim();
  const href = (patch: Partial<OrdersParams>) => {
    const q = new URLSearchParams();
    const m: OrdersParams = { tab, period: period.key, market, ...patch };
    for (const [k, v] of Object.entries(m)) if (v) q.set(k, String(v));
    return `/dashboard/scorecard/orders?${q}`;
  };

  const periods: Array<[string, string]> = [[monthKey(now), 'This month'], ['30d', 'Last 30 days'], ['3m', '3 months'], ['6m', '6 months'], ['all', 'All time']];
  const showMarket = tab === 'overview' || tab === 'nla' || tab === 'inventory';

  return (
    <div className="w-full space-y-8 px-4 py-6 sm:px-8 xl:px-12">
      <header className="space-y-5">
        <div>
          <nav aria-label="Breadcrumb" className="text-sm text-slate-500">
            <Link href="/dashboard/scorecard" className={`hover:text-slate-900 ${focusRing}`}>Scorecard</Link>
            <span aria-hidden className="mx-2 text-slate-300">/</span>
            <span className="text-slate-700">Order analysis</span>
          </nav>
          <h1 className="mt-2 text-[28px] font-semibold tracking-tight text-slate-900">Order analysis</h1>
          <p className="mt-1 max-w-2xl text-[15px] leading-relaxed text-slate-500">
            Where our orders come from, what happened to seats we held back before selling, and which orders we could not fill.
          </p>
        </div>

        <div className="space-y-2">
          <Choices label="Period" value={period.key} href={(v) => href({ period: v, page: undefined })} options={periods} />
          {showMarket && <Choices label="Marketplace" value={market} href={(v) => href({ market: v })} options={[['', 'All'], ...MARKETS.map((m) => [m, marketLabel(m)] as [string, string])]} />}
        </div>

        <nav aria-label="Sections" className="flex gap-6 overflow-x-auto border-b border-slate-200">
          {TABS.map(([k, label, hint]) => (
            <Link key={k} href={href({ tab: k, page: undefined, reason: undefined, outcome: undefined, inv: undefined })} aria-current={tab === k ? 'page' : undefined}
              className={`-mb-px whitespace-nowrap border-b-2 pb-3 pt-1 ${focusRing} ${tab === k ? 'border-violet-600 text-slate-900' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>
              <span className="block text-sm font-semibold">{label}</span>
              <span className="hidden text-xs font-normal text-slate-400 sm:block">{hint}</span>
            </Link>
          ))}
        </nav>
      </header>

      <Suspense key={`${tab}-${period.key}-${market}-${sp.reason}-${sp.outcome}-${sp.page}-${sp.inv}`} fallback={<div className="h-96 rounded-xl bg-slate-100 motion-safe:animate-pulse" aria-label="Loading" />}>
        {tab === 'overview' && <OverviewTab period={period} market={market} href={href} />}
        {tab === 'drops' && <DropsTab period={period} reason={sp.reason ?? ''} outcome={sp.outcome ?? ''} page={Math.max(1, Number(sp.page) || 1)} href={href} />}
        {tab === 'nla' && <NlaTab period={period} market={market} />}
        {tab === 'speed' && <SpeedTab period={period} />}
        {tab === 'sells' && <SellsTab period={period} />}
        {tab === 'inventory' && <InventoryTab period={period} market={market} inv={sp.inv ?? ''} outcome={sp.outcome ?? ''} href={href} />}
      </Suspense>
    </div>
  );
}
