import mongoose from 'mongoose';
import dbConnect from '@/lib/dbConnect';
import { SeatDrop } from '@/models/seatDropModel';
import { DropSettings } from '@/models/dropSettingsModel';
import { DropWatch, DropWatchAlert } from '@/models/dropWatchModel';
import { matches, alertText, type DropForWatch, type DropWatch as Watch } from '@/lib/dropWatchRules';

/**
 * Alerts for watch areas. Every few seconds: read the drops the scraper recorded in the last few minutes for
 * watched events, and for each one that falls in a watch area send one Discord message (the webhook saved on the
 * Drops page). A drop lives a median of six minutes, so the check runs often and the alert goes out before the
 * hold ends. Each drop is announced once: its id is the alert's key.
 */

const EVERY_MS = Number(process.env.DROP_WATCH_EVERY_SEC ?? 10) * 1000;
const LOOK_BACK_MS = 5 * 60_000;
const LEASE_ID = 'drop-watch';

export async function runDropWatch(): Promise<{ skipped?: string; alerts: number }> {
  await dbConnect();
  const now = Date.now();
  try {
    await mongoose.connection.db!.collection<{ _id: string; until: Date }>('job_leases').findOneAndUpdate(
      { _id: LEASE_ID, until: { $lt: new Date(now) } }, { $set: { until: new Date(now + EVERY_MS - 2_000) } }, { upsert: true });
  } catch (e: unknown) {
    if ((e as { code?: number })?.code === 11000) return { skipped: 'another process has it', alerts: 0 };
    throw e;
  }
  const watches = await DropWatch.find({ isActive: true }).lean() as unknown as Array<Watch & { _id: unknown; eventName?: string }>;
  if (watches.length === 0) return { alerts: 0 };
  const drops = await SeatDrop.find(
    { eventId: { $in: [...new Set(watches.map((w) => w.eventId))] }, detectedAt: { $gte: new Date(now - LOOK_BACK_MS) } },
    { eventId: 1, event_name: 1, section: 1, row: 1, listPrice: 1, oldPrice: 1, kind: 1, newSeats: 1, tags: 1 },
  ).lean() as unknown as Array<DropForWatch & { _id: unknown }>;

  let alerts = 0, webhook: string | undefined;
  for (const d of drops) {
    const w = watches.find((x) => matches(d, x));
    if (!w) continue;
    const text = alertText(d, w.eventName);
    try {
      await DropWatchAlert.create({ _id: String(d._id), watchId: String(w._id), eventId: d.eventId, text });
    } catch (e: unknown) {
      if ((e as { code?: number })?.code === 11000) continue; // already announced
      throw e;
    }
    alerts++;
    webhook ??= (await DropSettings.findOne({ key: 'singleton' }, { discordWebhookUrl: 1 }).lean() as { discordWebhookUrl?: string } | null)?.discordWebhookUrl || '';
    if (!webhook) continue;
    const res = await fetch(webhook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: text.slice(0, 1900) }), signal: AbortSignal.timeout(8_000) }).catch(() => null);
    if (res?.ok) await DropWatchAlert.updateOne({ _id: String(d._id) }, { $set: { sent: true } });
    else console.error('[drop-watch] Discord did not take the alert:', res?.status ?? 'no reply');
  }
  return { alerts };
}

const TIMER_KEY = '__dropWatchTimer__';
export function startDropWatch() {
  const g = globalThis as Record<string, unknown>;
  if (g[TIMER_KEY] || process.env.DROP_WATCH === '0') return;
  g[TIMER_KEY] = setInterval(() => { runDropWatch().catch((e) => console.error('[drop-watch] failed:', e?.message ?? e)); }, EVERY_MS);
}
