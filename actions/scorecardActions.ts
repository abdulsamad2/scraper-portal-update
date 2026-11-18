'use server';

import { loadScorecardData } from '@/lib/scorecardData';
import { scoreEvents, summarize, sortRows, byType, byTiming, insights, RECENT_DAYS } from '@/lib/scorecard';

/** The scorecard in brief, for the dashboard: the headline numbers, the best events and what stands out. */
export async function getScorecardGlimpse() {
  const data = await loadScorecardData();
  const rows = scoreEvents(data.events, data.listingsByMappingId, data.orders);
  const summary = summarize(rows);
  const recent = data.orders.filter((o) => o.order_date && new Date(o.order_date).getTime() >= Date.now() - RECENT_DAYS * 86_400_000);
  const listingsBy = (status: string) => rows.filter((r) => r.status === status).reduce((n, r) => n + r.listings, 0);

  return {
    days: RECENT_DAYS,
    summary,
    listings: { selling: listingsBy('selling'), quiet: listingsBy('quiet'), never: listingsBy('never'), fresh: listingsBy('new') },
    top: sortRows(rows, 'recent').filter((r) => r.revenueRecent > 0).slice(0, 5).map((r) => ({
      id: r.id, name: r.name, type: r.type, daysOut: r.daysOut, orders: r.ordersRecent, revenue: r.revenueRecent,
    })),
    findings: insights(rows, byType(rows), byTiming(rows, recent)).slice(0, 2),
    ordersSyncedAt: data.ordersSyncedAt,
  };
}
