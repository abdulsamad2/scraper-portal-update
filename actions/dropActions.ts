'use server';
import { guardAction } from '@/lib/actionGuard';

import { revalidatePath } from 'next/cache';
import dbConnect from '@/lib/dbConnect';
import { SeatDrop } from '@/models/seatDropModel';
import { DropSettings } from '@/models/dropSettingsModel';
import { invalidateHoldCache } from '@/lib/drops';
import mongoose from 'mongoose';
import { MAX_KEEP_PCT } from '@/lib/cutKeep';
import { userFromCookies } from '@/lib/users';
import { Event } from '@/models/eventModel';
import { ConsecutiveGroup } from '@/models/seatModel';
import { DropWatch } from '@/models/dropWatchModel';

/**
 * Seat-drop mutations. Reads live in lib/drops.ts and run during the Server
 * Component render — only the writes need to be server actions.
 *
 * Both are driven by plain <form action={...}> submissions, so acknowledging
 * works with JavaScript disabled and needs no client-side fetch.
 */

const PAGE = '/dashboard/drops';

/** Acknowledge one drop — clears the alarm only, never deletes history. */
export async function acknowledgeDrop(formData: FormData) {
  await guardAction(['drops']);
  const id = String(formData.get('id') ?? '');
  if (!id) return;
  await dbConnect();
  try {
    await SeatDrop.updateOne({ _id: id }, { $set: { seen: true } });
    revalidatePath(PAGE);
  } catch (error) {
    console.error('Error acknowledging seat drop:', error);
  }
}

/**
 * Change what counts as a price cut and where cuts are announced. Both are read
 * by the scraper, which does the detecting and the announcing.
 */
export async function setPriceDropSettings(formData: FormData) {
  await guardAction(['drops'], 'drops.settings');
  const pct = Number(formData.get('priceDropPct'));
  const alertPct = Number(formData.get('priceDropAlertPct'));
  const valid = (n: number) => Number.isFinite(n) && n >= 0 && n <= 95;
  if (!valid(pct) || !valid(alertPct)) return;
  // Absent from an older form: leave the saved value alone
  const keepRaw = formData.get('cutKeepPct');
  const keep = keepRaw == null || keepRaw === '' ? null : Number(keepRaw);
  if (keep != null && (!Number.isFinite(keep) || keep < 0 || keep > MAX_KEEP_PCT)) return;
  const webhook = String(formData.get('discordWebhookUrl') ?? '').trim();
  // Only a Discord webhook: the scraper posts to whatever is saved here.
  if (webhook && !/^https:\/\/(discord|discordapp)\.com\/api\/webhooks\/\S+$/.test(webhook)) return;

  await dbConnect();
  try {
    await DropSettings.updateOne(
      { key: 'singleton' },
      { $set: { priceDropPct: Math.round(pct), priceDropAlertPct: Math.round(alertPct), discordWebhookUrl: webhook, ...(keep != null ? { cutKeepPct: Math.round(keep) } : {}) } },
      { upsert: true }
    );
    revalidatePath(PAGE);
  } catch (error) {
    console.error('Error saving price-cut settings:', error);
  }
}

/** Acknowledge every outstanding drop. */
export async function acknowledgeAllDrops() {
  await guardAction(['drops']);
  await dbConnect();
  try {
    await SeatDrop.updateMany({ seen: false }, { $set: { seen: true } });
    revalidatePath(PAGE);
  } catch (error) {
    console.error('Error acknowledging all seat drops:', error);
  }
}

/**
 * Change how long a drop is held out of the CSV.
 *
 * Stored in drop_settings, which the scraper reads too — so this one control
 * moves both halves of the rule at once: when the scraper deletes a matured
 * drop, and when this portal stops withholding its listing.
 */
export async function setDropHoldMinutes(formData: FormData) {
  await guardAction(['drops'], 'drops.settings');
  await dbConnect();
  const raw = Number(formData.get('holdMinutes'));
  if (!Number.isFinite(raw) || raw < 1 || raw > 1440) return;
  const holdMinutes = Math.round(raw);

  try {
    await DropSettings.updateOne(
      { key: 'singleton' },
      { $set: { holdMinutes } },
      { upsert: true }
    );
    invalidateHoldCache(); // so the next render shows it, not the cached value
    revalidatePath(PAGE);
  } catch (error) {
    console.error('Error saving drop hold:', error);
  }
}

/* ───────────────────────────── watch areas ───────────────────────────── */

export interface DropWatchInput { eventId: string; section?: string; row?: string; maxPrice?: number | string | null; kind?: string }

/** Watch an event, or one section, row or price range of it, for drops and price cuts (lib/dropWatch sends the alerts). */
export async function saveDropWatch(input: DropWatchInput): Promise<{ success: boolean; error?: string }> {
  await guardAction(['drops'], 'drops.settings');
  const eventId = String(input.eventId ?? '').trim();
  if (!eventId) return { success: false, error: 'Pick an event.' };
  const price = input.maxPrice === '' || input.maxPrice == null ? null : Number(input.maxPrice);
  if (price != null && (!Number.isFinite(price) || price <= 0 || price > 100000)) return { success: false, error: 'The price must be a number above 0.' };
  const kind = ['new_seats', 'price_cut'].includes(String(input.kind)) ? String(input.kind) : 'any';
  const clean = (v?: string) => String(v ?? '').trim().slice(0, 40) || null;
  await dbConnect();
  const event = await Event.findOne({ Event_ID: eventId }, { Event_Name: 1 }).lean() as { Event_Name?: string } | null;
  if (!event) return { success: false, error: 'That event is not in the portal.' };
  const same = { eventId, section: clean(input.section), row: clean(input.row), maxPrice: price, kind };
  if (await DropWatch.exists(same)) return { success: false, error: 'That area is already being watched.' };
  await DropWatch.create({ eventId, eventName: event.Event_Name ?? '', section: clean(input.section), row: clean(input.row), maxPrice: price, kind, createdBy: (await userFromCookies())?.username });
  revalidatePath(PAGE);
  return { success: true };
}

/** Pause or resume a watch. */
export async function toggleDropWatch(formData: FormData) {
  await guardAction(['drops'], 'drops.settings');
  const id = String(formData.get('id') ?? '');
  if (!mongoose.isValidObjectId(id)) return;
  await dbConnect();
  await DropWatch.updateOne({ _id: id }, [{ $set: { isActive: { $not: '$isActive' } } }]);
  revalidatePath(PAGE);
}

export async function deleteDropWatch(formData: FormData) {
  await guardAction(['drops'], 'drops.settings');
  const id = String(formData.get('id') ?? '');
  if (!mongoose.isValidObjectId(id)) return;
  await dbConnect();
  await DropWatch.deleteOne({ _id: id });
  revalidatePath(PAGE);
}

/** The sections and rows on sale for an event, for the watch form's pickers. */
export async function watchEventSections(eventId: string): Promise<Array<{ section: string; rows: string[] }>> {
  await guardAction(['drops']);
  if (!eventId) return [];
  await dbConnect();
  const rows = await ConsecutiveGroup.aggregate([
    { $match: { eventId: String(eventId) } },
    { $group: { _id: '$inventory.section', rows: { $addToSet: '$inventory.row' } } },
  ]);
  const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
  return rows
    .filter((r: { _id?: string }) => r._id)
    .map((r: { _id: string; rows: string[] }) => ({ section: String(r._id), rows: r.rows.map(String).sort(natural) }))
    .sort((a, b) => natural(a.section, b.section));
}

/** Switch WhatsApp for watch-area alerts on or off. The numbers and the linked session are set on the Coverage page. */
export async function setWatchWhatsApp(formData: FormData) {
  await guardAction(['drops'], 'drops.settings');
  await dbConnect();
  await DropSettings.updateOne({ key: 'singleton' }, { $set: { watchWhatsApp: formData.get('on') === '1' } }, { upsert: true });
  revalidatePath(PAGE);
}
