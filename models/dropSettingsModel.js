import mongoose from "mongoose";

/**
 * DropSettings — how long a seat drop is held out of the CSV.
 *
 * MIRROR of models/dropSettingsModel.js in the playwright scraper. A single
 * document pinned to a fixed key, read by both sides so they cannot disagree
 * about when a drop becomes ordinary inventory: the scraper deletes the record,
 * this portal stops withholding the listing.
 */
const dropSettingsSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, default: "singleton" },
    holdMinutes: { type: Number, required: true, default: 45, min: 1, max: 1440 },
    // A listing whose price falls by this % or more between two scrapes is held
    // like a drop ("price cut"). 0 = off. Read by the scraper, which detects it.
    priceDropPct: { type: Number, default: 35, min: 0, max: 95 },
    // Only cuts at least this deep are announced on Discord.
    priceDropAlertPct: { type: Number, default: 50, min: 0, max: 95 },
    // Discord webhook the scraper announces price cuts on. Empty = no alerts.
    discordWebhookUrl: { type: String, default: "" },
    // Portal only: the share of a price-cut or undercut drop's cut kept as extra margin when it is listed
    // (lib/cutKeep). 0 = off: the whole cut is passed on, as before.
    cutKeepPct: { type: Number, default: 0, min: 0, max: 75 },
    // Portal only: also send watch-area alerts to the WhatsApp numbers set up on the Coverage page.
    watchWhatsApp: { type: Boolean, default: false },
    updatedBy: { type: String },
  },
  { timestamps: true, collection: "drop_settings" }
);

export const DropSettings =
  mongoose.models.DropSettings || mongoose.model("DropSettings", dropSettingsSchema);
