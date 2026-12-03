import mongoose from 'mongoose';
import dbConnect from '@/lib/dbConnect';
import { cached, forget } from '@/lib/serverCache';
import { openOrderChances } from '@/lib/nlaRisk';
import { sellingOutlook, OUTLOOK_KEY } from '@/lib/sellForecast';
import { markupChanges, gradeNla, gradeSelling, type Markup, type MarkupEvent, type NlaGrade, type SellGrade } from '@/lib/learningRules';

/**
 * What the models need on record to learn more and to be held to account. Server only.
 *
 * markup_history: one record each time an event's markup settings change, whoever changed them (the portal, a
 *   bulk job or the database directly), because it is read off the events themselves every ten minutes. An event
 *   holds only its current markup, so without this the effect of a change can never be measured.
 * model_predictions: what the models said before the outcome was known. The NLA chance of each order when first
 *   seen open, and each event's 7-day forecast once a day. Graded later against what happened.
 */

const EVERY_MS = 10 * 60_000;
const GRADE_DAYS = 60;
const TIMER_KEY = '__learningRecordTimer__';
const ignoreDuplicates = (e: unknown) => { if ((e as { code?: number })?.code !== 11000) throw e; };

async function recordMarkups(now: Date): Promise<number> {
  const db = mongoose.connection.db!, col = db.collection<Markup & { _id: string; mapping_id: string; at: Date }>('markup_history');
  // shortcut: reads the main events collection only; the Tickets.com and eVenue event collections are not recorded yet
  const [events, latest] = await Promise.all([
    db.collection('events').find({}, { projection: { _id: 0, mapping_id: 1, priceIncreasePercentage: 1, standardMarkupAdjustment: 1, resaleMarkupAdjustment: 1, brokerMarkupAdjustment: 1 } }).toArray() as unknown as Promise<MarkupEvent[]>,
    col.aggregate<Markup & { _id: string; at: Date }>([{ $sort: { mapping_id: 1, at: -1 } }, { $group: { _id: '$mapping_id', at: { $first: '$at' }, base: { $first: '$base' }, standard: { $first: '$standard' }, resale: { $first: '$resale' }, broker: { $first: '$broker' } } }], { allowDiskUse: true }).toArray(),
  ]);
  const changes = markupChanges(events, new Map(latest.map((l) => [String(l._id), l])), now);
  if (changes.length) {
    await col.insertMany(changes, { ordered: false }).catch(ignoreDuplicates);
    await col.createIndex({ mapping_id: 1, at: 1 });
  }
  return changes.length;
}

async function recordPredictions(now: Date): Promise<number> {
  const col = mongoose.connection.db!.collection<{ _id: string }>('model_predictions');
  // Worked out afresh here, ahead of the pages: with this run every ten minutes nobody opening the Scorecard waits for it
  forget(OUTLOOK_KEY);
  const [open, fresh] = await Promise.all([openOrderChances().catch(() => []), sellingOutlook()]);
  // Filed under the day the forecast starts from, so it is graded against the same seven days it covers.
  // Written once per day: 2,500 events every ten minutes would be a quarter of a million no-op writes a day.
  const date = fresh?.from ?? '';
  const outlook = fresh && !(await col.findOne({ kind: 'sell', date }, { projection: { _id: 1 } })) ? fresh : null;
  const docs = [
    ...open.map((o) => ({ _id: `nla:${o.order_id}`, kind: 'nla', order_id: o.order_id, at: now, chance: o.chance, level: o.level, learned: o.learned })),
    ...(outlook?.events ?? []).map((e) => ({ _id: `sell:${date}:${e.mappingId}`, kind: 'sell', mapping_id: e.mappingId, date, at: now, next7: e.next7, chance: e.chance, pace: e.pace, verdict: e.verdict })),
  ];
  if (!docs.length) return 0;
  // The first prediction stands: a later look must not overwrite what was said before the outcome
  const r = await col.bulkWrite(docs.map(({ _id, ...d }) => ({ updateOne: { filter: { _id }, update: { $setOnInsert: d }, upsert: true } })), { ordered: false });
  await col.createIndex({ kind: 1, date: 1 });
  await col.createIndex({ kind: 1, at: 1 });
  // Kept half a year: long enough to grade and to study, and the collection stops growing
  await col.createIndex({ at: 1 }, { expireAfterSeconds: 180 * 86_400 });
  return r.upsertedCount;
}

export async function takeLearningRecord(): Promise<{ markups: number; predictions: number }> {
  await dbConnect();
  const now = new Date();
  return { markups: await recordMarkups(now), predictions: await recordPredictions(now) };
}

export interface PredictionRecord { since: string; nla: Record<'high' | 'medium' | 'none', NlaGrade>; selling: SellGrade }
/** How the recorded predictions have turned out so far. Null until there is a record. Never throws. */
export const predictionRecord = (): Promise<PredictionRecord | null> => cached('prediction-record', 15 * 60_000, async () => {
    await dbConnect();
    const db = mongoose.connection.db!, col = db.collection('model_predictions');
    const first = await col.find({}, { projection: { at: 1 } }).sort({ at: 1 }).limit(1).next();
    if (!first) return null;
    // Graded over the last 60 days only, so the read stays the same size however long the record grows
    const from = new Date(Date.now() - GRADE_DAYS * 86_400_000), since = new Date(Math.max(from.getTime(), new Date(first.at).getTime()));
    const [nla, sell, orders] = await Promise.all([
      col.find({ kind: 'nla', at: { $gte: from } }, { projection: { _id: 0, order_id: 1, level: 1 } }).toArray(),
      col.find({ kind: 'sell', date: { $gte: from.toISOString().slice(0, 10) } }, { projection: { _id: 0, mapping_id: 1, date: 1, next7: 1, chance: 1 } }).toArray(),
      db.collection('orders').find({ order_date: { $gte: new Date(since.getTime() - 30 * 86_400_000) } }, { projection: { _id: 0, order_id: 1, status: 1, order_date: 1, pos_event_id: 1 } }).toArray(),
    ]);
    const ordersOn = new Map<string, number>();
    for (const o of orders) { const k = `${new Date(o.order_date).toISOString().slice(0, 10)}:${o.pos_event_id}`; ordersOn.set(k, (ordersOn.get(k) ?? 0) + 1); }
    return {
      since: since.toISOString(),
      nla: gradeNla(nla as unknown as Parameters<typeof gradeNla>[0], new Map(orders.map((o) => [String(o.order_id), String(o.status)]))),
      selling: gradeSelling(sell as unknown as Parameters<typeof gradeSelling>[0], ordersOn, new Date().toISOString().slice(0, 10)),
    };
}).catch((e) => { console.error('[learning-record]', e); return null; });

/** Every ten minutes; the first run shortly after boot. Safe in every server process: each write is keyed so it lands once. */
export function startLearningRecord() {
  const g = globalThis as Record<string, unknown>;
  if (g[TIMER_KEY] || process.env.LEARNING_RECORD === '0') return;
  const run = () => {
    takeLearningRecord()
      .then((r) => { if (r.markups || r.predictions) console.log(`[learning-record] ${r.markups} markup changes, ${r.predictions} new predictions`); })
      .catch((e) => console.error('[learning-record] failed:', e?.message ?? e));
  };
  setTimeout(run, 3 * 60_000);
  g[TIMER_KEY] = setInterval(run, EVERY_MS);
}
