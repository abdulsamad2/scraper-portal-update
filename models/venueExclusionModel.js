import mongoose from "mongoose";

/**
 * A section, or some of its rows, never listed at a venue: at every event there, or only at events of one category (and sub category)
 * or whose name contains some text. Matching lives in lib/venueExclusionRules.
 */
const venueExclusionSchema = new mongoose.Schema({
  venue: { type: String, required: true, trim: true },
  category: { type: String, default: null },
  subCategory: { type: String, default: null, trim: true },
  nameContains: { type: String, default: null, trim: true },
  section: { type: String, required: true, trim: true },
  excludeEntireSection: { type: Boolean, default: false },
  excludedRows: [{ type: String }],
  note: { type: String, default: '' },
  isActive: { type: Boolean, default: true },
  createdBy: { type: String, default: 'system' },
}, { timestamps: true, collection: 'venue_exclusions' });

venueExclusionSchema.index({ venue: 1, isActive: 1 });

export const VenueExclusion = mongoose.models.VenueExclusion || mongoose.model("VenueExclusion", venueExclusionSchema);
