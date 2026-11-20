import { loadScorecardData } from '@/lib/scorecardData';
import { scoreEvents, sortRows, filterRows, toCsv, periodOf, forMarket, VIEWS, SORTS, type ScoreSort, type ScoreView } from '@/lib/scorecard';

export const dynamic = 'force-dynamic';

/** The scorecard table as a CSV, with the same period, tab, search and sort as the page. Under /dashboard, so it needs a session. */
export async function GET(request: Request) {
  const p = new URL(request.url).searchParams;
  const view = (VIEWS as string[]).includes(p.get('view') ?? '') ? (p.get('view') as ScoreView) : 'all';
  const sort = (SORTS as string[]).includes(p.get('sort') ?? '') ? (p.get('sort') as ScoreSort) : 'sales';
  const data = await loadScorecardData();
  const rows = sortRows(filterRows(scoreEvents(data.events, data.listingsByMappingId, forMarket(data.orders, p.get('market')), Date.now(), periodOf(p.get('period'))), { view, q: p.get('q'), age: p.get('age'), category: p.get('category') }), sort);
  return new Response(toCsv(rows), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="event-scorecard-${new Date().toISOString().slice(0, 10)}.csv"`,
    },
  });
}
