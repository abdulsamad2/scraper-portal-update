import mongoose from "mongoose";

/**
 * ListingVersion — one version of a listing the CSV shipped.
 *
 * Every change to a listing (price, seats) replaces its inventory row with a new one under a new
 * inventory id, and a sold row is gone before its order reaches the portal. So the CSV build keeps
 * this log (lib/orderOrigin.ts): when an order arrives, its custom_inventory_id finds the version
 * it was placed on, and blockKey finds the versions of the same seats before it.
 */
const listingVersionSchema = new mongoose.Schema(
  {
    inventoryId: { type: Number, required: true, unique: true },
    blockKey: { type: String, required: true },
    mapping_id: { type: String },
    price: { type: Number },
    quantity: { type: Number },
    // Listing tags (STANDARD / RESALE FAN / RESALE BROKER), for the ticket type on an order's origin
    tags: { type: String },
    // The inventory row's createdAt: when this version appeared
    listedAt: { type: Date },
    // First build that shipped it
    shippedAt: { type: Date },
    // First build that no longer shipped it: Sync takes it off every marketplace from that upload on. Cleared if it comes back.
    removedAt: { type: Date, default: null },
    // Last build that shipped it. Live listings are touched daily, so only replaced versions age out.
    loggedAt: { type: Date, required: true },
  },
  { collection: "listing_versions" }
);

listingVersionSchema.index({ blockKey: 1, listedAt: -1 });
listingVersionSchema.index({ loggedAt: 1 }, { expireAfterSeconds: 3 * 86400, name: "listing_version_ttl" });

export const ListingVersion =
  mongoose.models.ListingVersion || mongoose.model("ListingVersion", listingVersionSchema);
