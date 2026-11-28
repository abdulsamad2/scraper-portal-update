import mongoose from "mongoose";

/**
 * DropJoin — a listing the drop hold kept out of the CSV, and when it finally shipped.
 *
 * Written only by the portal's CSV build (lib/dropJoins.ts). The scraper deletes a drop
 * once it matures, so without this nothing remembers which listings came in through a
 * hold. inventoryId is the CSV inventory_id, which SeatScouts hands back on an order as
 * custom_inventory_id — that is how a sale or an NLA is traced back to its drop.
 */
const dropJoinSchema = new mongoose.Schema(
  {
    inventoryId: { type: Number, required: true },
    // Same seats across reprices (lib/orderOriginRules blockKey): links a later version's order back here
    blockKey: { type: String },
    mapping_id: { type: String },
    event_name: { type: String },
    event_date: { type: String },
    section: { type: String },
    row: { type: String },
    seats: { type: String },
    quantity: { type: Number },
    // new_seats | price_cut | returned (went gone and came back) | undercut (far under its section)
    reason: { type: String },
    // % under the price it was cut from (price_cut) or its section's cheapest settled listing (undercut)
    cutPct: { type: Number },
    // When the tracker saw the drop; for seats that came back, when they last went gone
    detectedAt: { type: Date },
    heldAt: { type: Date, required: true },
    heldPrice: { type: Number },
    // The inventory as it was held: our cost, face value, tags and when its row was created
    cost: { type: Number },
    facePrice: { type: Number },
    tags: { type: String },
    listedAt: { type: Date },
    joinedAt: { type: Date, default: null },
    joinedPrice: { type: Number },
  },
  { collection: "drop_joins" }
);

dropJoinSchema.index({ inventoryId: 1, joinedAt: 1 });
dropJoinSchema.index({ joinedAt: -1 });
dropJoinSchema.index({ blockKey: 1, heldAt: -1 });
// Kept for good: it is the record of where held inventory went. A few thousand rows a day.

export const DropJoin =
  mongoose.models.DropJoin || mongoose.model("DropJoin", dropJoinSchema);
