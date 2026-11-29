import mongoose from "mongoose";

const orderSchema = new mongoose.Schema(
  {
    // SeatScouts API fields
    sync_id: Number, // SeatScouts internal ID (used for confirm/reject API)
    order_id: {
      type: String,
      required: true,
      unique: true,
    },
    external_id: String,
    event_name: String,
    venue: String,
    city: String,
    state: String,
    country: String,
    occurs_at: Date,
    section: String,
    row: String,
    low_seat: Number,
    high_seat: Number,
    quantity: Number,
    status: String,
    delivery: String,
    marketplace: String,
    total: Number,
    unit_price: Number,
    order_date: Date,
    transfer_count: Number,
    pos_event_id: String,
    pos_inventory_id: String,
    // Our listing's inventoryId: joins a sale to the listing it came from
    custom_inventory_id: String,
    markup_type: String,
    markup_amount: Number,
    // When Automatiq last changed this order (status, delivery, …)
    sync_updated_at: Date,
    pos_invoice_id: String,
    from_csv: Boolean,
    last_seen_internal_notes: String,
    public_notes: String,
    reason: String, // delivery problem reason
    in_hand_date: Date,
    inventory_tags: String,

    // Customer / transfer info (from SeatScouts detail)
    customer_name: String,
    customer_email: String,
    customer_phone: String,
    transfer_to_email: String,

    // Local enrichment
    acknowledged: {
      type: Boolean,
      default: false,
    },
    acknowledgedAt: Date,
    confirmedAt: Date,
    portalEventId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Event",
    },
    ticketmasterUrl: String,

    // Issue flagging
    hasIssue: {
      type: Boolean,
      default: false,
    },
    issueNote: {
      type: String,
      default: '',
    },
    issueFlaggedAt: Date,

    // Where the listing came from and what it did before the sale (lib/orderOriginRules OrderOrigin).
    // Set once when the order is first seen; the listing row is gone soon after.
    origin: mongoose.Schema.Types.Mixed,
    // In our portal / in SeatScouts sync when the order arrived (lib/orderCheck)
    check: mongoose.Schema.Types.Mixed,
  },
  {
    timestamps: true,
  }
);

// Indexes
orderSchema.index({ status: 1 });
orderSchema.index({ acknowledged: 1 });
orderSchema.index({ order_date: -1 });
orderSchema.index({ occurs_at: -1 });
orderSchema.index({ event_name: 1 });
orderSchema.index({ status: 1, order_date: -1 });
orderSchema.index({ hasIssue: 1, status: 1 });
orderSchema.index({ confirmedAt: 1, order_date: 1, status: 1 });
orderSchema.index({ marketplace: 1 });
orderSchema.index({ sync_id: 1 });
orderSchema.index({ custom_inventory_id: 1 });
orderSchema.index({ 'origin.blockKey': 1 });
orderSchema.index({ marketplace: 1, order_date: -1 });

export const Order =
  mongoose.models.Order || mongoose.model("Order", orderSchema);
