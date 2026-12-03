import { monitorEventLoopDelay } from 'node:perf_hooks';

/**
 * The portal is one Node process: while any job holds its thread (building a CSV, fitting a model), every page
 * and click waits, which looks like a frozen screen. This writes a log line whenever the thread was held for more
 * than a third of a second in the last half minute, so a slow moment can be matched to the job that ran then.
 * It costs nothing measurable: one timer.
 */
const TIMER_KEY = '__loopWatchTimer__';
const SLOW_MS = 350;

export function startLoopWatch() {
  const g = globalThis as Record<string, unknown>;
  if (g[TIMER_KEY] || process.env.LOOP_WATCH === '0') return;
  const h = monitorEventLoopDelay({ resolution: 20 });
  h.enable();
  g[TIMER_KEY] = setInterval(() => {
    const max = h.max / 1e6, p99 = h.percentile(99) / 1e6;
    h.reset();
    if (max >= SLOW_MS) console.warn(`[slow] the server was unresponsive for up to ${Math.round(max)}ms in the last 30s (99% of the time under ${Math.round(p99)}ms)`);
  }, 30_000);
}
