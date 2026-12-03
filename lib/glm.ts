/**
 * A small generalised linear model for the Order analysis page: logistic (NLA yes/no per order) and Poisson with an
 * exposure offset (orders per event-day against listings on sale). Every feature is categorical; each level is
 * compared with a reference level, so a result reads "this level multiplies the odds / the order rate by x, all
 * other features held equal". Fitted by Newton's method with a light ridge penalty, which keeps rare levels from
 * running off to infinity. Pure: no imports, so the tests and the page share it.
 */

export type Family = 'logistic' | 'poisson';

export interface GlmInput {
  family: Family;
  /** One object per observation: feature name → level */
  x: Array<Record<string, string>>;
  /** Outcome: 0/1 for logistic, a count for Poisson */
  y: number[];
  /** Poisson only: the exposure each count is measured against (e.g. listings on sale) */
  exposure?: number[];
  /** Feature → the level to compare against. Defaults to the most common level. */
  reference?: Record<string, string>;
  /** Levels seen fewer times than this are folded into "Other" */
  minCount?: number;
  ridge?: number;
}

export interface GlmEffect {
  feature: string;
  level: string;
  reference: string;
  n: number;
  /** Outcome total at this level (NLAs, or orders) and its exposure (orders, or listing-days) */
  events: number;
  exposure: number;
  /** exp(coefficient): odds ratio (logistic) or rate ratio (Poisson) against the reference, with a 95% range */
  ratio: number;
  low: number;
  high: number;
  /** The range does not include 1 */
  significant: boolean;
}

export interface GlmFit { effects: GlmEffect[]; baseline: number; n: number; converged: boolean; iterations: number }

/** Solve A·x = b in place by Gaussian elimination with partial pivoting; returns x, or null if A is singular. */
function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      if (f) for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((r, i) => r[n] / r[i]);
}

function invert(A: number[][]): number[][] | null {
  const n = A.length;
  const cols: number[][] = [];
  for (let j = 0; j < n; j++) {
    const e = Array.from({ length: n }, (_, i) => (i === j ? 1 : 0));
    const x = solve(A, e);
    if (!x) return null;
    cols.push(x);
  }
  return Array.from({ length: n }, (_, i) => cols.map((c) => c[i]));
}

export function fitGlm({ family, x, y, exposure, reference = {}, minCount = 20, ridge = 1 }: GlmInput): GlmFit {
  const n = y.length;
  const features = [...new Set(x.flatMap((r) => Object.keys(r)))];
  // Levels per feature, rare ones folded into "Other"
  const levels = new Map<string, string[]>();
  const ref = new Map<string, string>();
  const rows = x.map((r) => ({ ...r }));
  for (const f of features) {
    const count = new Map<string, number>();
    for (const r of rows) count.set(r[f] ?? 'Unknown', (count.get(r[f] ?? 'Unknown') ?? 0) + 1);
    for (const r of rows) if ((count.get(r[f] ?? 'Unknown') ?? 0) < minCount) r[f] = 'Other';
    const kept = new Map<string, number>();
    for (const r of rows) kept.set(r[f] ?? 'Unknown', (kept.get(r[f] ?? 'Unknown') ?? 0) + 1);
    const byCount = [...kept].sort((a, b) => b[1] - a[1]).map(([l]) => l);
    const refLevel = reference[f] && kept.has(reference[f]) ? reference[f] : byCount[0];
    ref.set(f, refLevel);
    levels.set(f, byCount.filter((l) => l !== refLevel));
  }
  // Design: intercept, then one column per non-reference level
  const cols: Array<{ f: string; l: string }> = [];
  for (const f of features) for (const l of levels.get(f)!) cols.push({ f, l });
  const p = cols.length + 1;
  const X = rows.map((r) => [1, ...cols.map((c) => ((r[c.f] ?? 'Unknown') === c.l ? 1 : 0))]);
  const offset = family === 'poisson' ? (exposure ?? y.map(() => 1)).map((e) => Math.log(Math.max(e, 1e-9))) : y.map(() => 0);

  // Start at the overall rate so the first steps are small
  const total = y.reduce((a, b) => a + b, 0);
  const beta = new Array(p).fill(0);
  beta[0] = family === 'logistic'
    ? Math.log(Math.max(total, 0.5) / Math.max(n - total, 0.5))
    : Math.log(Math.max(total, 0.5) / Math.max((exposure ?? []).reduce((a, b) => a + b, 0) || n, 1e-9));

  // The penalised log-likelihood being climbed
  const fitOf = (b: number[]) => {
    let ll = 0;
    for (let i = 0; i < n; i++) {
      const eta = offset[i] + X[i].reduce((a, v, j) => a + v * b[j], 0);
      ll += family === 'logistic' ? y[i] * eta - (eta > 30 ? eta : Math.log1p(Math.exp(eta))) : y[i] * eta - Math.exp(Math.min(eta, 30));
    }
    for (let a = 1; a < p; a++) ll -= (ridge / 2) * b[a] * b[a];
    return ll;
  };
  let H: number[][] = [];
  let converged = false, it = 0;
  let fitNow: number | null = null;
  for (it = 1; it <= 50; it++) {
    const g = new Array(p).fill(0);
    H = Array.from({ length: p }, () => new Array(p).fill(0));
    for (let i = 0; i < n; i++) {
      const eta = offset[i] + X[i].reduce((a, v, j) => a + v * beta[j], 0);
      const mu = family === 'logistic' ? 1 / (1 + Math.exp(-eta)) : Math.exp(Math.min(eta, 30));
      const w = family === 'logistic' ? mu * (1 - mu) : mu;
      const r = y[i] - mu;
      const xi = X[i];
      for (let a = 0; a < p; a++) {
        if (!xi[a]) continue;
        g[a] += xi[a] * r;
        for (let b = 0; b < p; b++) if (xi[b]) H[a][b] += xi[a] * xi[b] * w;
      }
    }
    // Ridge on the level effects, not the intercept
    for (let a = 1; a < p; a++) { g[a] -= ridge * beta[a]; H[a][a] += ridge; }
    const step = solve(H, g);
    if (!step) break;
    // A full Newton step can overshoot when a level is nearly all one outcome, and then never come back:
    // halve it until the fit is no worse than before.
    const before: number = fitNow ?? fitOf(beta);
    let t = 1, after: number = fitOf(beta.map((b, a) => b + step[a]));
    while (t > 1e-4 && !(after >= before)) { t /= 2; after = fitOf(beta.map((b, a) => b + t * step[a])); }
    fitNow = after >= before ? after : null; // the accepted step's fit is the next round's starting point
    let move = 0;
    for (let a = 0; a < p; a++) { beta[a] += t * step[a]; move = Math.max(move, Math.abs(t * step[a])); }
    if (move < 1e-7) { converged = true; break; }
  }
  const cov = invert(H);

  const effects: GlmEffect[] = cols.map((c, k) => {
    const j = k + 1;
    const se = cov ? Math.sqrt(Math.max(cov[j][j], 0)) : NaN;
    const idx = rows.map((r, i) => ((r[c.f] ?? 'Unknown') === c.l ? i : -1)).filter((i) => i >= 0);
    const low = Math.exp(beta[j] - 1.96 * se), high = Math.exp(beta[j] + 1.96 * se);
    return {
      feature: c.f, level: c.l, reference: ref.get(c.f)!, n: idx.length,
      events: idx.reduce((a, i) => a + y[i], 0),
      exposure: idx.reduce((a, i) => a + (family === 'poisson' ? (exposure?.[i] ?? 1) : 1), 0),
      ratio: Math.exp(beta[j]), low, high, significant: Number.isFinite(se) && (low > 1 || high < 1),
    };
  });
  const baseline = family === 'logistic' ? 1 / (1 + Math.exp(-beta[0])) : Math.exp(beta[0]);
  return { effects, baseline, n, converged, iterations: it };
}
