import { SOURCE_LABEL, minutesText, type OrderOrigin } from '@/lib/orderOriginRules';

/**
 * An order's listing, step by step: the drop seen, held, joined the CSV, its last change, pulled from the CSV,
 * sold, and what became of the order. Times are the browser's; gaps between steps are shown so the sequence
 * reads at a glance. No hooks: used both in the Orders drawer and on the NLA page.
 */

type Step = { at: string; title: string; detail?: string; tone: 'slate' | 'amber' | 'rose' | 'emerald' | 'sky' };

const DOT: Record<Step['tone'], string> = {
  slate: 'bg-slate-400', amber: 'bg-amber-500', rose: 'bg-rose-500', emerald: 'bg-emerald-500', sky: 'bg-sky-500',
};
const money = (n?: number | null) => (n == null ? '' : `$${n.toFixed(2)}`);
const when = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export function timelineSteps(order: { order_date?: string | Date | null; status?: string; marketplace?: string; reason?: string; origin?: OrderOrigin | null }): Step[] {
  const o = order.origin;
  const steps: Step[] = [];
  if (o?.drop) {
    if (o.drop.detectedAt) steps.push({ at: o.drop.detectedAt, title: o.drop.reason === 'returned' ? 'Seats went gone (then came back)' : `Drop detected: ${SOURCE_LABEL[`drop_${o.drop.reason}` as keyof typeof SOURCE_LABEL] ?? o.drop.reason}`, detail: o.drop.cutPct != null ? `${o.drop.cutPct}% under its reference price` : undefined, tone: 'amber' });
    steps.push({ at: o.drop.heldAt, title: 'Held out of the CSV', detail: o.drop.heldMin != null ? `held ${minutesText(o.drop.heldMin)}` : undefined, tone: 'amber' });
    if (o.drop.joinedAt) steps.push({ at: o.drop.joinedAt, title: 'Joined the CSV', tone: 'sky' });
  }
  if (o?.listedAt) {
    const change = o.prevPrice != null ? `price ${money(o.prevPrice)} → ${money(o.price)}${o.changePct != null ? ` (${o.changePct > 0 ? '+' : ''}${o.changePct}%)` : ''}` : o.price != null ? `at ${money(o.price)}` : undefined;
    steps.push({ at: o.listedAt, title: o.prevPrice != null ? 'Listing changed' : 'Listing created (last change before the sale)', detail: change, tone: o.source === 'price_cut' ? 'amber' : 'slate' });
  }
  if (o?.shippedAt && !o.drop) steps.push({ at: o.shippedAt, title: 'First shipped in the CSV', tone: 'sky' });
  const orderAt = order.order_date ? new Date(order.order_date).toISOString() : null;
  if (o?.pulledMin != null && orderAt) {
    steps.push({ at: new Date(new Date(orderAt).getTime() - o.pulledMin * 60_000).toISOString(), title: 'Pulled from our CSV', detail: `still sold on ${order.marketplace || 'the marketplace'} ${minutesText(o.pulledMin)} later`, tone: 'rose' });
  }
  if (orderAt) {
    steps.push({ at: orderAt, title: `Sold on ${order.marketplace || 'marketplace'}`, detail: o?.depth != null ? `${o.depth} other listing(s) in the section with enough seats` : undefined, tone: 'emerald' });
  }
  steps.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
  if (order.status === 'rejected') steps.push({ at: orderAt ?? '', title: 'NLA: the order was rejected', detail: order.reason || undefined, tone: 'rose' });
  return steps;
}

export default function OrderTimeline({ order, compact = false }: { order: Parameters<typeof timelineSteps>[0]; compact?: boolean }) {
  if (!order.origin) {
    return compact ? null : <p className="text-xs text-gray-400">No listing history: this order came in before listing tracking began.</p>;
  }
  if (!order.origin.found && !compact) {
    return <p className="text-xs text-gray-500">The listing this order sold on was not in the shipped-listing log, so its history is unknown.</p>;
  }
  const steps = timelineSteps(order);
  return (
    <ol className={compact ? 'space-y-0.5' : 'space-y-2'}>
      {steps.map((s, i) => {
        const prev = steps[i - 1];
        const gap = prev && s.at && prev.at ? (new Date(s.at).getTime() - new Date(prev.at).getTime()) / 60_000 : null;
        return (
          <li key={i} className="flex items-start gap-2">
            <span className={`mt-1.5 h-2 w-2 rounded-full shrink-0 ${DOT[s.tone]}`} aria-hidden />
            <div className="min-w-0">
              <div className={`${compact ? 'text-[11px]' : 'text-sm'} text-gray-800`}>
                <span className="font-medium">{s.title}</span>
                {s.at && <span className="text-gray-400"> · {when(s.at)}</span>}
                {gap != null && gap > 0 && <span className="text-gray-400"> (+{minutesText(gap)})</span>}
              </div>
              {s.detail && !compact && <div className="text-xs text-gray-500">{s.detail}</div>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
