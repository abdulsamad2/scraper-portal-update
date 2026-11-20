'use server';

import { loadScorecardData } from '@/lib/scorecardData';
import { scoreEvents, summarize, sortRows, RECENT_DAYS } from '@/lib/scorecard';

/** The scorecard in brief, for the dashboard: the totals, the best sellers and the longest never-sold. */
export async function getScorecardGlimpse() {
  const data = await loadScorecardData();
  const rows = scoreEvents(data.events, data.listingsByMappingId, data.orders);
  const pick = (r: (typeof rows)[number]) => ({ id: r.id, name: r.name, orders: r.orders, revenue: r.revenue, daysActive: r.daysActive, listings: r.listings });
  return {
    days: RECENT_DAYS,
    summary: summarize(rows),
    top: sortRows(rows.filter((r) => r.orders > 0), 'sales').slice(0, 5).map(pick),
    neverSold: sortRows(rows.filter((r) => r.status === 'never' || r.status === 'dead'), 'listedLongest').slice(0, 5).map(pick),
  };
}
