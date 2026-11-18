import { loadScorecardData } from '@/lib/scorecardData';
import { scoreEvents, sortRows, filterRows, periodOf, toCsv, type ScoreSort } from '@/lib/scorecard';

export const dynamic = 'force-dynamic';

/** The scorecard table as a CSV, with the same period, filters and sort as the page. Under /dashboard, so it needs a session. */
export async function GET(request: Request) {
  const p = new URL(request.url).searchParams;
  const data = await loadScorecardData();
  const days = periodOf(p.get('days'));
  const rows = scoreEvents(data.events, data.listingsByMappingId, data.orders, Date.now(), days);
  const sorted = sortRows(filterRows(rows, { status: p.get('status'), type: p.get('type'), q: p.get('q'), advice: p.get('advice') }, days), (p.get('sort') as ScoreSort) || 'revenue');
  return new Response(toCsv(sorted), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="event-scorecard-${new Date().toISOString().slice(0, 10)}.csv"`,
    },
  });
}
