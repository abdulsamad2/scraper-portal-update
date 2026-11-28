import { SOURCE_LABEL, minutesText, orderRisk, type OrderOrigin } from '@/lib/orderOriginRules';

/** One line under an order's seats: where its listing came from and how long before the sale it last changed. */

const TONE: Record<string, string> = {
  drop: 'bg-rose-50 text-rose-800 ring-rose-200',
  price_cut: 'bg-amber-50 text-amber-800 ring-amber-200',
  price_raise: 'bg-sky-50 text-sky-800 ring-sky-200',
  changed: 'bg-slate-50 text-slate-700 ring-slate-200',
  unchanged: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  unknown: 'bg-slate-50 text-slate-500 ring-slate-200',
};

const money = (n?: number | null) => (n == null ? '—' : `$${n.toFixed(2)}`);

export default function OriginChip({ origin }: { origin?: OrderOrigin | null }) {
  if (!origin) return null; // orders from before the log started
  const tone = TONE[origin.source.startsWith('drop_') ? 'drop' : origin.source] ?? TONE.unknown;
  const cut = origin.drop?.cutPct != null ? -origin.drop.cutPct : origin.changePct;
  const parts: string[] = [SOURCE_LABEL[origin.source]];
  if (cut != null && cut !== 0 && origin.source !== 'unchanged') parts[0] += ` ${cut > 0 ? '+' : '−'}${Math.abs(cut)}%`;
  if (origin.drop?.heldMin != null) parts.push(`held ${minutesText(origin.drop.heldMin)}`);
  if (origin.minutesListed != null) parts.push(origin.source === 'unchanged' ? `for ${minutesText(origin.minutesListed)}` : `${minutesText(origin.minutesListed)} before sale`);
  if ((origin.versions24h ?? 0) > 2) parts.push(`${origin.versions24h} changes in 24h`);
  if (origin.depth != null) parts.push(origin.depth === 0 ? 'no other seats in section' : `${origin.depth} other in section`);

  const detail = [
    origin.listedAt && `This version listed ${new Date(origin.listedAt).toLocaleString()}`,
    origin.prevPrice != null && `Price ${money(origin.prevPrice)} → ${money(origin.price)}${origin.prevListedAt ? ` (previous version from ${new Date(origin.prevListedAt).toLocaleString()})` : ''}`,
    origin.drop && `Held by the drop hold from ${new Date(origin.drop.heldAt).toLocaleString()}${origin.drop.joinedAt ? `, joined the CSV ${new Date(origin.drop.joinedAt).toLocaleString()}` : ''}`,
    origin.versions24h != null && `${origin.versions24h} version(s) of these seats in the 24h before the order`,
    origin.ticketType && `Ticket type: ${origin.ticketType}`,
    origin.depth != null && `${origin.depth} other listing(s) in the section with enough seats when the order arrived`,
    !origin.found && 'The listing this order sold on is not in the shipped-listing log',
  ].filter(Boolean).join('\n');

  return (
    <div className={`mt-1.5 inline-flex max-w-full items-center rounded px-1.5 py-0.5 text-[11px] font-medium ring-1 ${tone}`} title={detail}>
      <span className="truncate">{parts.join(' · ')}</span>
    </div>
  );
}

/** A flag on open orders more likely than most to end as an NLA, with why on hover. Buy these first. */
export function RiskBadge({ order }: { order: Parameters<typeof orderRisk>[0] }) {
  const { level, reasons } = orderRisk(order);
  if (!level) return null;
  return (
    <span
      className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold ${level === 'high' ? 'bg-rose-600 text-white' : 'bg-amber-100 text-amber-800'}`}
      title={`Higher NLA risk: ${reasons.join(', ')}`}
    >
      {level === 'high' ? 'NLA risk: high' : 'NLA risk'}
    </span>
  );
}

// SeatScouts' error_reason codes, described as they read; SeatScouts does not document them
const NLA_REASONS: Record<string, string> = {
  custom_inventory: 'Rejected on CSV inventory',
  inventory_unknown: 'SeatScouts did not know the listing',
  inventory_not_found: 'Listing not found',
  cant_find_order_seats: 'Seats on the order could not be found',
  quantity_unequal: 'Quantity did not match',
};
/** The rejection reason in plain words, keeping the raw code for searching. */
export const nlaReasonText = (r?: string | null) => (r ? `${NLA_REASONS[r] ?? r} (${r})` : 'No reason given');
