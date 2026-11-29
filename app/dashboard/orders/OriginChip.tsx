import { orderRisk } from '@/lib/orderOriginRules';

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
// A code with no description here is shown as it reads, underscores as spaces, without repeating itself
export const nlaReasonText = (r?: string | null) => (!r ? 'No reason given' : NLA_REASONS[r] ? `${NLA_REASONS[r]} (${r})` : r.replace(/_/g, ' '));
