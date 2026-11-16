import mongoose from 'mongoose';

/**
 * The record of what Price Guard kept out of the CSV: one document per listing
 * per stretch it was held. Written by the CSV export (lib/priceGuardHolds); the
 * guard itself never reads it, so losing a record changes nothing about what is
 * listed.
 */
const priceGuardHoldSchema = new mongoose.Schema(
  {
    mappingId: { type: String, required: true },
    inventoryId: { type: Number, required: true },
    eventId: { type: String },   // the event's _id, for linking to its page
    eventName: { type: String },
    section: { type: String },
    row: { type: String },
    quantity: { type: Number },
    price: { type: Number },     // Ticketmaster's per-seat price with fees, at the last run that held it
    reason: { type: String },    // e.g. "13% of section median ($193.60)"
    ticketType: { type: String }, // 'standard' or 'resale'
    middlePrice: { type: Number },  // the section or level middle price it was compared with
    releasePrice: { type: Number }, // it lists again once Ticketmaster shows this or more
    firstHeldAt: { type: Date, required: true },
    lastHeldAt: { type: Date, required: true },
    // null while still held. Set by the first run that judges the event and no
    // longer holds the listing: the price went back to normal, or it left Ticketmaster.
    releasedAt: { type: Date, default: null },
  },
  { collection: 'price_guard_holds' }
);

priceGuardHoldSchema.index({ mappingId: 1, inventoryId: 1, releasedAt: 1 });
priceGuardHoldSchema.index({ lastHeldAt: -1 });
// Finished records are kept 30 days. Open ones have no releasedAt and never expire.
priceGuardHoldSchema.index({ releasedAt: 1 }, { expireAfterSeconds: 30 * 24 * 3600 });

export const PriceGuardHoldRecord =
  mongoose.models.PriceGuardHoldRecord || mongoose.model('PriceGuardHoldRecord', priceGuardHoldSchema);
