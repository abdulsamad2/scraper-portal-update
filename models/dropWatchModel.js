import mongoose from "mongoose";

/**
 * DropWatch — an area an admin wants alerted the moment a drop or price cut lands in it: an event, optionally
 * narrowed to a section, a row, a top price and a kind of drop. Matching is in lib/dropWatchRules, the job that
 * sends the alerts in lib/dropWatch.
 */
const dropWatchSchema = new mongoose.Schema(
  {
    eventId: { type: String, required: true, index: true },
    eventName: { type: String, default: "" },
    section: { type: String, default: null, trim: true },
    row: { type: String, default: null, trim: true },
    maxPrice: { type: Number, default: null, min: 0 },
    kind: { type: String, enum: ["any", "new_seats", "price_cut"], default: "any" },
    isActive: { type: Boolean, default: true },
    createdBy: { type: String },
  },
  { timestamps: true, collection: "drop_watches" }
);

/**
 * DropWatchAlert — one alert sent, keyed by the drop it was for. The key is what stops two server processes, or
 * two passes over the same minute, announcing one drop twice. Kept 30 days as the page's "recent alerts".
 */
const dropWatchAlertSchema = new mongoose.Schema(
  {
    _id: { type: String }, // the drop's own id
    watchId: { type: String },
    eventId: { type: String },
    text: { type: String },
    sent: { type: Boolean, default: false },
    // Set when the alert went out in a WhatsApp message; alerts close together share one message and one waAt
    waAt: { type: Date, default: null },
    at: { type: Date, default: Date.now, expires: 30 * 86400 },
  },
  { collection: "drop_watch_alerts" }
);

export const DropWatch = mongoose.models.DropWatch || mongoose.model("DropWatch", dropWatchSchema);
export const DropWatchAlert = mongoose.models.DropWatchAlert || mongoose.model("DropWatchAlert", dropWatchAlertSchema);
