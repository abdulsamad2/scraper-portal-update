/**
 * How an order's seats behaved before it sold, from the drops recorded on the same event, section and row.
 * Pure: no imports, so the tests share it with lib/dropLink.ts.
 */

const H = 3_600_000;

export interface DropRecord { kind: string; detectedAt: number; goneAt: number | null; oldPrice: number | null; listPrice: number | null }

export interface DropActivity {
  /** The level used in the NLA model and the tables */
  level: 'No drop seen' | 'New seats, under 1 hour before' | 'New seats, 1–48 hours before' | 'Price cut in the 48 hours before' | 'Seats vanished and came back';
  /** Minutes from the latest drop to the sale, or null */
  minutesBefore: number | null;
  /** Drops on these seats in the 48 hours before */
  drops: number;
  /** Times they went gone in the 24 hours before */
  vanishes: number;
  /** The deepest cut in the 48 hours before, %, or null */
  cutPct: number | null;
}

export const ACTIVITY_LEVELS: DropActivity['level'][] = ['No drop seen', 'New seats, under 1 hour before', 'New seats, 1–48 hours before', 'Price cut in the 48 hours before', 'Seats vanished and came back'];

/** A price cut outranks a vanish, which outranks plain new seats: the riskier story wins. */
export function activityLevel(soldAt: number, drops: DropRecord[]): DropActivity {
  const before = drops.filter((d) => d.detectedAt <= soldAt && d.detectedAt >= soldAt - 48 * H);
  const vanishes = drops.filter((d) => d.goneAt != null && d.goneAt <= soldAt && d.goneAt >= soldAt - 24 * H).length;
  const cuts = before.filter((d) => d.kind === 'price_cut');
  const latest = before.reduce<DropRecord | null>((a, d) => (!a || d.detectedAt > a.detectedAt ? d : a), null);
  const minutesBefore = latest ? Math.round((soldAt - latest.detectedAt) / 60_000) : null;
  const cutPct = cuts.reduce<number | null>((m, d) => {
    if (!(Number(d.oldPrice) > 0) || !(Number(d.listPrice) > 0)) return m;
    const p = Math.round((1 - Number(d.listPrice) / Number(d.oldPrice)) * 100);
    return m == null || p > m ? p : m;
  }, null);
  const level: DropActivity['level'] = cuts.length ? 'Price cut in the 48 hours before'
    : vanishes > 0 && before.length > 0 ? 'Seats vanished and came back'
      : !latest ? 'No drop seen'
        : minutesBefore! < 60 ? 'New seats, under 1 hour before' : 'New seats, 1–48 hours before';
  return { level, minutesBefore, drops: before.length, vanishes, cutPct };
}
