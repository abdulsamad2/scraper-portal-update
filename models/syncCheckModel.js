import mongoose from "mongoose";

/**
 * SyncCheck — one sampled listing followed onto the marketplaces after an upload (lib/syncSpeed.ts).
 *
 * kind "add": a listing version our build shipped for the first time, timed from that build to when
 * SeatScouts took it in (ingestedAt) and to when each marketplace confirmed it (markets[].at).
 * kind "remove": a listing our build stopped shipping, timed to when each marketplace shows it deleted,
 * or to when SeatScouts no longer returns it at all (goneAt, an upper bound: a sold-out record is dropped whole).
 */
const syncCheckSchema = new mongoose.Schema(
  {
    inventoryId: { type: Number, required: true },
    kind: { type: String, enum: ["add", "remove"], required: true },
    // The build that shipped (add) or stopped shipping (remove) it
    at: { type: Date, required: true },
    // Set when this check follows a drop that just joined the CSV
    drop: { type: Boolean, default: false },
    ingestedAt: { type: Date, default: null },
    goneAt: { type: Date, default: null },
    markets: [
      {
        _id: false,
        market: String,
        // live | removed | pending | excluded | error | feed (a file feed with no confirmation time)
        state: String,
        at: Date,
        lagMin: Number,
        error: String,
      },
    ],
    attempts: { type: Number, default: 0 },
    nextAt: { type: Date, required: true },
    done: { type: Boolean, default: false },
    createdAt: { type: Date, default: Date.now },
  },
  { collection: "sync_checks" }
);

syncCheckSchema.index({ done: 1, nextAt: 1 });
syncCheckSchema.index({ inventoryId: 1, kind: 1 });
syncCheckSchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 86400, name: "sync_check_ttl" });

export const SyncCheck = mongoose.models.SyncCheck || mongoose.model("SyncCheck", syncCheckSchema);
