import Link from 'next/link';
import type { Period } from '@/lib/scorecard';
import { fetchDropJoinsPage } from '@/lib/dropJoins';
import { marketLabel } from '@/lib/nlaData';
import { Section, StatStrip, Explain, Tag, Choices, Journey, num, pct, focusRing } from './ui';
import type { OrdersParams } from './page';

/** The permanent list of held drops and price cuts that went on sale, and what became of each. */

const REASONS: Array<[string, string]> = [['new_seats', 'New seats'], ['price_cut', 'Price cut'], ['returned', 'Came back'], ['undercut', 'Far under its section']];
const REASON_LABEL = Object.fromEntries(REASONS);
const REASON_HINT: Record<string, string> = {
  new_seats: 'Seats that just appeared on Ticketmaster',
  price_cut: 'A listing whose price fell sharply at once',
  returned: 'Seats that vanished and came back',
  undercut: 'A new listing far cheaper than the rest of its section',
};
const REASON_TONE: Record<string, 'sky' | 'amber' | 'violet' | 'rose'> = { new_seats: 'sky', price_cut: 'amber', returned: 'violet', undercut: 'rose' };
const OUTCOME: Record<string, { label: string; tone: 'teal' | 'rose' | 'sky' | 'slate' }> = {
  sold: { label: 'Sold and filled', tone: 'teal' }, nla: { label: 'Not filled (NLA)', tone: 'rose' }, open: { label: 'Order in progress', tone: 'sky' }, none: { label: 'No order yet', tone: 'slate' },
};
const time = (iso?: string | null) => (iso ? new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) : '');
const day = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' }) : '');
const gap = (a?: string | null, b?: string | null) => (a && b ? (new Date(b).getTime() - new Date(a).getTime()) / 60_000 : null);

export default async function DropsTab({ period, reason, outcome, page, href }: { period: Period; reason: string; outcome: string; page: number; href: (p: Partial<OrdersParams>) => string }) {
  const { rows, total, pages, capped, totals } = await fetchDropJoinsPage({ from: period.from, reason: reason || undefined, outcome: outcome || undefined, page });
  const sum = totals.reduce((a, t) => ({ joined: a.joined + t.joined, sold: a.sold + t.sold, nla: a.nla + t.nla, open: a.open + t.open }), { joined: 0, sold: 0, nla: 0, open: 0 });

  return (
    <div className="space-y-8">
      <Explain title="How a drop goes on sale">
        When new seats appear on Ticketmaster, or a price falls sharply, we do not sell it straight away: Ticketmaster often
        takes those seats back within minutes. We hold it back first. If it is still there afterwards, it joins our listings
        and goes on sale. Every one that went on sale is kept here, with what happened next.
      </Explain>

      <StatStrip items={[
        { label: 'Went on sale after a hold', value: num(sum.joined), note: period.label },
        { label: 'Got an order', value: num(sum.sold + sum.nla + sum.open), note: `${pct(sum.sold + sum.nla + sum.open, sum.joined)} of them` },
        { label: 'Sold and filled', value: num(sum.sold), tone: 'teal' },
        { label: 'Not filled (NLA)', value: num(sum.nla), tone: sum.nla ? 'rose' : undefined, note: sum.sold + sum.nla ? `${pct(sum.nla, sum.sold + sum.nla)} of finished orders on them` : undefined },
      ]} />

      <Section title="By why it was held" intro="Pick one to see only those below.">
        {totals.length === 0 ? <p className="text-sm text-slate-400">No held drops went on sale in this period yet.</p> : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {totals.map((t) => {
              const on = reason === t.reason;
              return (
                <Link key={t.reason} href={href({ reason: on ? '' : t.reason, page: undefined })} aria-current={on ? 'true' : undefined}
                  className={`rounded-lg p-4 ring-1 transition-colors ${focusRing} ${on ? 'bg-slate-900 text-white ring-slate-900' : 'ring-slate-200 hover:ring-slate-400'}`}>
                  <span className={on ? 'text-sm font-semibold' : ''}>{on ? REASON_LABEL[t.reason] : <Tag tone={REASON_TONE[t.reason] ?? 'slate'}>{REASON_LABEL[t.reason] ?? t.reason}</Tag>}</span>
                  <p className={`mt-1 text-xs ${on ? 'text-slate-300' : 'text-slate-500'}`}>{REASON_HINT[t.reason]}</p>
                  <p className="mt-3 text-2xl font-semibold tabular-nums">{num(t.joined)}</p>
                  <p className={`text-sm ${on ? 'text-slate-200' : 'text-slate-600'}`}>
                    went on sale; {num(t.sold)} sold, <span className={t.nla && !on ? 'font-medium text-rose-600' : ''}>{num(t.nla)} not filled</span>
                  </p>
                </Link>
              );
            })}
          </div>
        )}
      </Section>

      <Section
        title="Every drop that went on sale"
        intro={capped ? 'Newest first. Only the newest 5,000 in this period are searched; choose a shorter period to go further back.' : 'Newest first. Each row shows when we saw it, how long we held it, when it went on sale, and the result.'}
        flush
      >
        <div className="flex flex-wrap gap-x-6 gap-y-2 border-b border-slate-100 px-5 py-4">
          <Choices label="Kind" value={reason} href={(v: string) => href({ reason: v, page: undefined })} options={[['', 'All'], ...REASONS]} />
          <Choices label="Result" value={outcome} href={(v: string) => href({ outcome: v, page: undefined })} options={[['', 'Any'], ['sold', 'Sold'], ['nla', 'Not filled'], ['open', 'In progress'], ['none', 'No order']]} />
        </div>
        {rows.length === 0 ? <p className="px-5 py-10 text-center text-sm text-slate-400">No drops match these choices.</p> : (
          <ul className="divide-y divide-slate-100">
            {rows.map((j) => {
              const live = (j.markets ?? []).filter((m) => m.state === 'live' && m.lagMin != null).sort((a, b) => a.lagMin! - b.lagMin!);
              const o = OUTCOME[j.outcome];
              const stops: Parameters<typeof Journey>[0]['stops'] = [
                { label: 'Seen', at: time(j.detectedAt ?? j.heldAt), tone: 'amber' },
                { label: 'On sale', at: time(j.joinedAt), gap: gap(j.detectedAt ?? j.heldAt, j.joinedAt), tone: 'violet' },
              ];
              if (live.length) stops.push({ label: `Live on ${live.length}`, at: marketLabel(live[0].market), gap: live[0].lagMin, tone: 'sky' });
              if (j.firstOrderAt) stops.push({ label: j.outcome === 'nla' ? 'Ordered, not filled' : 'Ordered', at: time(j.firstOrderAt), gap: gap(j.joinedAt, j.firstOrderAt), tone: j.outcome === 'nla' ? 'rose' : 'teal' });
              return (
                <li key={j.id} className={`grid items-center gap-4 px-5 py-4 lg:grid-cols-[minmax(0,1fr)_25rem_10rem] ${j.outcome === 'nla' ? 'bg-rose-50/40' : ''}`}>
                  <div className="min-w-0">
                    <Link href={`/dashboard/drops/listing/${j.inventoryId}`} className={`block truncate font-medium text-slate-900 hover:text-violet-700 hover:underline ${focusRing}`}>{j.event_name || 'Event'}</Link>
                    <p className="mt-0.5 text-sm text-slate-500">Section {j.section}, row {j.row}, {j.quantity ?? '?'} seats{j.event_date ? `, event ${j.event_date}` : ''}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <Tag tone={REASON_TONE[j.reason ?? ''] ?? 'slate'}>{REASON_LABEL[j.reason ?? ''] ?? j.reason}{j.cutPct != null ? `, ${j.cutPct}% cheaper` : ''}</Tag>
                      {j.joinedPrice != null && <span className="text-xs tabular-nums text-slate-500">${j.joinedPrice.toFixed(2)} each</span>}
                      <span className="text-xs text-slate-400">{day(j.joinedAt)}</span>
                    </div>
                  </div>
                  <div className="overflow-x-auto"><Journey stops={stops} /></div>
                  <div className="flex flex-col items-start gap-1 lg:items-end">
                    <Tag tone={o.tone}>{o.label}</Tag>
                    {j.orderId && <Link href={`/dashboard/orders/${encodeURIComponent(j.orderId)}`} className={`text-xs font-medium text-violet-700 hover:underline ${focusRing}`}>Open the order</Link>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {pages > 1 && (
          <div className="flex items-center justify-between border-t border-slate-100 px-5 py-3 text-sm">
            <span className="text-slate-500">{num(total)} drops, page {page} of {pages}</span>
            <div className="flex gap-2">
              {page > 1 && <Link href={href({ page: String(page - 1) })} className={`rounded-md px-3 py-1.5 ring-1 ring-slate-200 hover:bg-slate-50 ${focusRing}`}>Newer</Link>}
              {page < pages && <Link href={href({ page: String(page + 1) })} className={`rounded-md px-3 py-1.5 ring-1 ring-slate-200 hover:bg-slate-50 ${focusRing}`}>Older</Link>}
            </div>
          </div>
        )}
      </Section>
    </div>
  );
}
