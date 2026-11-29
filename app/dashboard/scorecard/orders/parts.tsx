import type { ReactNode } from 'react';
import { CHANGES, FAMILIES, TYPE_ORDER, lastChange, changeLine, changeGroups, countBy, ticketType, orderFindings, type Group, type InvOrder } from '@/lib/inventoryOutcomes';
import { minutesText } from '@/lib/orderOriginRules';

/**
 * Shared pieces of "Orders and the listings behind them": the Scorecard section and its details page. Written to be
 * read cold: each block is titled with the question it answers, and each row says in words what it means.
 */

export const num = (n: number) => n.toLocaleString('en-US');
export const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
export const pct = (a: number, b: number, digits = 1) => (b ? `${((a / b) * 100).toFixed(digits)}%` : '—');

const TONE = {
  sky: 'bg-sky-50 text-sky-800 ring-sky-200', amber: 'bg-amber-50 text-amber-800 ring-amber-200',
  violet: 'bg-violet-50 text-violet-800 ring-violet-200', slate: 'bg-slate-100 text-slate-700 ring-slate-200',
  teal: 'bg-emerald-50 text-emerald-800 ring-emerald-200', rose: 'bg-rose-50 text-rose-700 ring-rose-200',
};
const BAR = { drop: 'bg-sky-500', changed: 'bg-violet-500', unchanged: 'bg-emerald-500' };
const FINDING = { good: 'bg-emerald-500', warn: 'bg-rose-500', info: 'bg-sky-500' };
const TYPE_WHAT: Record<string, string> = {
  Standard: 'Primary tickets sold by the venue or team.',
  'Resale (fan)': 'Tickets a fan is reselling on Ticketmaster.',
  'Resale (broker)': 'Tickets a broker is reselling on Ticketmaster.',
  'Removed from our CSV before it sold': 'We had already taken the listing down; a marketplace still showed it.',
  'Not recorded': 'Ordered before listing data began, so the type is unknown.',
};

export function Chip({ tone, children }: { tone: keyof typeof TONE; children: ReactNode }) {
  return <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset whitespace-nowrap ${TONE[tone]}`}>{children}</span>;
}

/** The last thing a listing did before it sold: a coloured label and one plain line. */
export function LastChange({ order }: { order: InvOrder }) {
  const key = lastChange(order);
  const c = CHANGES.find((x) => x.key === key);
  if (!c) return <span className="text-sm text-slate-400">Not linked to a listing</span>;
  return (
    <div className="min-w-0">
      <Chip tone={c.tone}>{c.label}</Chip>
      <p className="mt-1 text-sm text-slate-600">{changeLine(order)}</p>
    </div>
  );
}

/** A block titled with the question it answers. */
function Question({ title, sub, children }: { title: string; sub: string; children: ReactNode }) {
  return (
    <div className="rounded-xl ring-1 ring-slate-200 overflow-hidden">
      <div className="bg-slate-50 px-4 sm:px-5 py-3 border-b border-slate-200">
        <h3 className="text-[15px] font-semibold text-slate-900">{title}</h3>
        <p className="mt-0.5 text-xs leading-relaxed text-slate-500">{sub}</p>
      </div>
      {children}
    </div>
  );
}

/** One kind of inventory: its name, what it means in words, a bar for its orders, and the figures. */
function Row({ label, what, orders, total, max, bar, extra, nla, bad }: {
  label: string; what?: string; orders: number; total: number; max: number; bar: string; extra?: ReactNode; nla: number; bad: boolean;
}) {
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 px-4 sm:px-5 py-3 sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_auto]">
      <div className="min-w-0">
        <p className="text-sm font-medium text-slate-900">{label}</p>
        {what && <p className="text-xs leading-snug text-slate-500">{what}</p>}
      </div>
      <div className="order-last col-span-2 flex items-center gap-3 sm:order-none sm:col-span-1">
        <div className="h-2.5 flex-1 rounded-full bg-slate-100"><div className={`h-full rounded-full ${bar}`} style={{ width: `${(orders / max) * 100}%`, minWidth: orders ? 4 : 0 }} /></div>
        <span className="w-28 shrink-0 text-right text-sm tabular-nums"><span className="font-semibold text-slate-900">{num(orders)}</span> <span className="text-slate-500">{orders === 1 ? 'order' : 'orders'}</span> <span className="text-xs text-slate-400">{pct(orders, total, 0)}</span></span>
      </div>
      <div className="text-right text-xs leading-relaxed text-slate-500 sm:w-40">
        {extra}
        <span className={`block ${bad ? 'font-semibold text-rose-600' : nla ? 'text-slate-700' : 'text-slate-400'}`}>{nla ? `${num(nla)} NLA, ${pct(nla, orders)}` : 'No NLA'}</span>
      </div>
    </li>
  );
}

/**
 * The whole answer, shared by the Scorecard section and the details page so both always read the same: what the
 * numbers cover, the short answer in sentences, then which inventory brings orders, by how it came to be on sale
 * and by ticket type, and where the NLAs come from.
 */
export function Patterns({ orders, since, compact }: { orders: InvOrder[]; since?: Date | null; compact?: boolean }) {
  const nlaAll = orders.filter((o) => o.status === 'rejected').length;
  const rate = orders.length ? nlaAll / orders.length : 0;
  const linked = orders.filter((o) => lastChange(o));
  const groups = changeGroups(linked);
  const byKey = new Map(groups.map((g) => [g.key, g]));
  const types = countBy(orders, ticketType, TYPE_ORDER);
  const findings = orderFindings(orders);
  const day = since ? new Date(since).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' }) : null;
  const isBad = (g: Group) => g.nla >= 3 && rate > 0 && g.nla / g.orders >= rate * 2;
  const maxChange = Math.max(1, ...groups.map((g) => g.orders)), // "Not recorded" is most orders until listing data builds up; scaling to it would flatten every real type
    maxType = Math.max(1, ...types.filter((g) => g.key !== 'Not recorded').map((g) => g.orders));
  // Where the NLAs are: every group that has any, most first
  const sources = [...types, ...groups].filter((g) => g.nla > 0).sort((a, b) => b.nla - a.nla);

  // The Scorecard shows only the short answer; the breakdown has its own page
  if (compact) {
    return (
      <div className="space-y-4">
        {findings.length > 0 ? (
          <ul className="space-y-2.5">
            {findings.map((f) => (
              <li key={f.text} className="flex gap-3 text-[15px] leading-relaxed text-slate-800">
                <span className={`mt-2 h-2 w-2 shrink-0 rounded-full ${FINDING[f.tone]}`} aria-hidden />{f.text}
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-slate-500">Not enough orders in this period to say which listings bring orders.</p>}
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900 ring-1 ring-amber-200">
          {day
            ? <>Listing data starts on <span className="font-semibold">{day}</span>: {num(linked.length)} of {num(orders.length)} orders in this period are linked to the listing they sold from. Older orders have no listing data.</>
            : <>No order is linked to a listing yet. Linking starts with the first order that arrives after the recorder is live.</>}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* What the numbers cover, said before the numbers */}
      <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-relaxed text-amber-900">
        {day ? (
          <>
            <span className="font-semibold">Listing data starts on {day}.</span>{' '}
            {num(linked.length)} of {num(orders.length)} orders in this period ({pct(linked.length, orders.length, 0)}) are linked to the listing they sold from. Orders before {day} have no listing data, so anything below about how a listing came to be on sale covers only those {num(linked.length)} orders.
          </>
        ) : (
          <><span className="font-semibold">No order is linked to a listing yet.</span> Linking starts with the first order that arrives after the recorder is live; orders before that have no listing data.</>
        )}
        <span className="mt-1 block text-xs text-amber-800">How it works: every CSV build records each listing it sends, with its price and when it last changed. When an order arrives, it is matched to that record by listing id.</span>
      </div>

      {findings.length > 0 && (
        <div className="rounded-xl bg-slate-900 px-5 py-4 text-white">
          <h3 className="text-xs font-semibold text-slate-300">The short answer</h3>
          <ul className="mt-2.5 space-y-2.5">
            {findings.map((f) => (
              <li key={f.text} className="flex gap-3 text-[15px] leading-relaxed">
                <span className={`mt-2 h-2 w-2 shrink-0 rounded-full ${FINDING[f.tone]}`} aria-hidden />{f.text}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="grid gap-5 xl:grid-cols-5">
        <div className="xl:col-span-3">
          <Question title="Which inventory brings orders?" sub={`By how the listing came to be on sale. Counted over the ${num(linked.length)} orders linked to a listing. "Sold after" is the middle value: half the orders came sooner.`}>
            {linked.length === 0 ? (
              <p className="px-5 py-8 text-center text-sm text-slate-500">No orders are linked to a listing yet, so there is nothing to show here.</p>
            ) : FAMILIES.map((f) => {
              const mine = CHANGES.filter((c) => c.family === f.key);
              const n = mine.reduce((a, c) => a + (byKey.get(c.key)?.orders ?? 0), 0);
              return (
                <div key={f.key} className="border-b border-slate-100 last:border-b-0">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-0.5 px-4 sm:px-5 pt-3.5">
                    <div className="min-w-0">
                      <h4 className="flex items-center gap-2 text-sm font-semibold text-slate-900"><span className={`h-2.5 w-2.5 rounded-full ${BAR[f.key]}`} aria-hidden />{f.label}</h4>
                      <p className="text-xs leading-relaxed text-slate-500">{f.what}</p>
                    </div>
                    <p className="text-sm tabular-nums text-slate-700"><span className="text-lg font-semibold text-slate-900">{pct(n, linked.length, 0)}</span> of linked orders ({num(n)})</p>
                  </div>
                  <ul className="divide-y divide-slate-100">
                    {mine.filter((c) => byKey.has(c.key)).map((c) => {
                      const g = byKey.get(c.key)!;
                      return (
                        <Row key={c.key} label={c.label.replace(/^Drop: /, '').replace(/^No change, /, '').replace(/^./, (x) => x.toUpperCase())} what={c.what}
                          orders={g.orders} total={linked.length} max={maxChange} bar={BAR[f.key]} nla={g.nla} bad={isBad(g)}
                          extra={<>
                            {g.soldAfter != null && <span className="block">Sold after <span className="font-medium text-slate-800">{minutesText(g.soldAfter)}</span></span>}
                            {g.cut != null && <span className="block">Typical cut <span className="font-medium text-slate-800">{g.cut}%</span></span>}
                          </>} />
                      );
                    })}
                    {n === 0 && <li className="px-4 sm:px-5 py-3 text-sm text-slate-400">No orders from this kind in the period.</li>}
                  </ul>
                </div>
              );
            })}
          </Question>
        </div>

        <div className="space-y-5 xl:col-span-2">
          <Question title="Which ticket type brings orders?" sub="Every order in the period. The type is known only for linked or tagged orders.">
            <ul className="divide-y divide-slate-100">
              {types.map((g) => <Row key={g.key} label={g.label} what={TYPE_WHAT[g.key]} orders={g.orders} total={orders.length} max={Math.max(maxType, g.orders)} bar={g.key === 'Not recorded' ? 'bg-slate-300' : 'bg-indigo-500'} nla={g.nla} bad={isBad(g)} />)}
            </ul>
          </Question>

          <Question title="Where do the NLAs come from?" sub={`${num(nlaAll)} of ${num(orders.length)} orders could not be filled (${pct(nlaAll, orders.length)}). Red means at least twice that rate.`}>
            {sources.length === 0 ? (
              <p className="px-5 py-6 text-center text-sm text-slate-500">No order in this period ended as NLA.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {sources.map((g) => (
                  <li key={g.key} className="flex items-center justify-between gap-4 px-4 sm:px-5 py-2.5 text-sm">
                    <span className="min-w-0 text-slate-800">{g.label}</span>
                    <span className="shrink-0 tabular-nums text-slate-600">{num(g.nla)} of {num(g.orders)} <span className={`ml-1 font-semibold ${isBad(g) ? 'text-rose-600' : 'text-slate-900'}`}>{pct(g.nla, g.orders)}</span></span>
                  </li>
                ))}
              </ul>
            )}
          </Question>
        </div>
      </div>
    </div>
  );
}
