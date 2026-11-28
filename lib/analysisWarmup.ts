import { periodOf } from '@/lib/scorecard';
import { loadNlaOrders } from '@/lib/nlaData';
import { nlaDrivers, orderDrivers } from '@/lib/drivers';
import { syncSpeedStats } from '@/lib/syncSpeed';

/**
 * Order analysis is computed on the server ahead of time: every 4½ minutes, just inside the 5-minute cache life,
 * the page's default view (three months, all marketplaces) is worked out again, so nobody opening the page waits
 * for the orders to load and the models to fit. Other periods and marketplaces are computed on first view and
 * kept five minutes.
 */

const EVERY_MS = 270_000;
const TIMER_KEY = '__analysisWarmupTimer__';

export async function warmAnalysis(): Promise<number> {
  const t0 = Date.now();
  const p = periodOf('3m');
  await Promise.all([loadNlaOrders({ from: p.from, to: p.to }), nlaDrivers(p.from, p.to), orderDrivers(p.from), syncSpeedStats(30)]);
  return Date.now() - t0;
}

export function startAnalysisWarmup() {
  const g = globalThis as Record<string, unknown>;
  if (g[TIMER_KEY] || process.env.ANALYSIS_WARMUP === '0') return;
  const run = () => { warmAnalysis().catch((e) => console.error('[analysis-warmup] failed:', e?.message ?? e)); };
  setTimeout(run, 2 * 60_000);
  g[TIMER_KEY] = setInterval(run, EVERY_MS);
}
