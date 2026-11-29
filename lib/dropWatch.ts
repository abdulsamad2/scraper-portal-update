import mongoose from 'mongoose';
import dbConnect from '@/lib/dbConnect';
import { SeatDrop } from '@/models/seatDropModel';
import { DropSettings } from '@/models/dropSettingsModel';
import { DropWatch, DropWatchAlert } from '@/models/dropWatchModel';
import { matches, alertText, bundleText, type DropForWatch, type DropWatch as Watch } from '@/lib/dropWatchRules';
import { sendWhatsApp } from '@/lib/farmAlerts';

/**
 * Alerts for watch areas. Every few seconds: read the drops the scraper recorded in the last few minutes for
 * watched events, and for each one that falls in a watch area save one alert (its id is the drop's, so a drop is
 * announced once). A saved alert shows in the portal straight away (app/dashboard/WatchAlerts); it is also posted
 * to the Discord webhook saved on the Drops page, and, when switched on, sent to WhatsApp.
 * A drop lives a median of six minutes, so the check runs often and the alert goes out before the hold ends.
 */

const EVERY_MS = Number(process.env.DROP_WATCH_EVERY_SEC ?? 10) * 1000;
const LOOK_BACK_MS = 5 * 60_000;
const LEASE_ID = 'drop-watch';

/**
 * WhatsApp is shared with the Coverage alarms and capped at 12 messages an hour and 60 a day so the number is not
 * banned (lib/whatsappSafety). Drop alerts stay well inside that: one message at most every WA_GAP_MIN minutes,
 * carrying every alert since the last, and at most WA_MAX_DAY messages a day.
 */
export const WA_GAP_MIN = Number(process.env.DROP_WATCH_WA_GAP_MIN ?? 10);
export const WA_MAX_DAY = Number(process.env.DROP_WATCH_WA_MAX_DAY ?? 30);
// After a failed send (not linked, capped), wait before trying again
let waRetryAt = 0;

async function whatsAppPass(now: number) {
  if (now < waRetryAt) return;
  const pending = await DropWatchAlert.find({ waAt: null, at: { $gte: new Date(now - 30 * 60_000) } }, { text: 1 }).sort({ at: 1 }).limit(25).lean() as unknown as Array<{ _id: string; text: string }>;
  if (pending.length === 0) return;
  const sentAt = (await DropWatchAlert.distinct('waAt', { waAt: { $gte: new Date(now - 86_400_000) } }) as Date[]).map((d) => new Date(d).getTime());
  if (sentAt.length >= WA_MAX_DAY || sentAt.some((t) => now - t < WA_GAP_MIN * 60_000)) return;
  // The drops switch is its own: it sends even when Coverage alarms are switched off
  const res = await sendWhatsApp(bundleText(pending.map((p) => p.text)), { ignoreEnabled: true }) as { ok: boolean; error?: string };
  if (res.ok) await DropWatchAlert.updateMany({ _id: { $in: pending.map((p) => p._id) } }, { $set: { waAt: new Date(now) } });
  else { waRetryAt = now + 2 * 60_000; console.error('[drop-watch] WhatsApp did not take the alert:', res.error); }
}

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
  const [drops, settings] = await Promise.all([
    SeatDrop.find(
      { eventId: { $in: [...new Set(watches.map((w) => w.eventId))] }, detectedAt: { $gte: new Date(now - LOOK_BACK_MS) } },
      { eventId: 1, event_name: 1, section: 1, row: 1, listPrice: 1, oldPrice: 1, kind: 1, newSeats: 1, tags: 1 },
    ).lean() as unknown as Promise<Array<DropForWatch & { _id: unknown }>>,
    DropSettings.findOne({ key: 'singleton' }, { discordWebhookUrl: 1, watchWhatsApp: 1 }).lean() as unknown as Promise<{ discordWebhookUrl?: string; watchWhatsApp?: boolean } | null>,
  ]);

  let alerts = 0;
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
    const webhook = settings?.discordWebhookUrl;
    if (!webhook) continue;
    const res = await fetch(webhook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: text.slice(0, 1900) }), signal: AbortSignal.timeout(8_000) }).catch(() => null);
    if (res?.ok) await DropWatchAlert.updateOne({ _id: String(d._id) }, { $set: { sent: true } });
    else console.error('[drop-watch] Discord did not take the alert:', res?.status ?? 'no reply');
  }
  if (settings?.watchWhatsApp) await whatsAppPass(now).catch((e) => console.error('[drop-watch] WhatsApp pass failed:', e?.message ?? e));
  return { alerts };
}

const TIMER_KEY = '__dropWatchTimer__';
export function startDropWatch() {
  const g = globalThis as Record<string, unknown>;
  if (g[TIMER_KEY] || process.env.DROP_WATCH === '0') return;
  g[TIMER_KEY] = setInterval(() => { runDropWatch().catch((e) => console.error('[drop-watch] failed:', e?.message ?? e)); }, EVERY_MS);
}
