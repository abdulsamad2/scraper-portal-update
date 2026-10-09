import mongoose from "mongoose";
import {
  ATG_SOURCE,
  ATG_EVENTS_COLLECTION,
  ATG_GROUPS_COLLECTION,
  ATG_LOOKUPS_COLLECTION,
} from "@/lib/atg";

/**
 * ATG Tickets performances — the roster the ATG scraper (~/atg-scraper) reads.
 * A mirror of that project's models/atgModels.js; keep them in step.
 *
 * The document matches the Ticketmaster Event field for field, so the dashboard
 * and CSV export read it like any other event. One row = one performance: the
 * portal writes URL + Event_DateTime and the scraper resolves the rest.
 *
 * Portal-owned: URL, Event_DateTime, inHandDate, Skip_Scraping, Zone, markup,
 * adjustments, include toggles, eventType, and optionally Event_Name / mapping_id.
 * Scraper-owned: Event_ID, Venue, Available_Seats, Last_Updated, metadata, atg.
 */
const atgEventSchema = new mongoose.Schema(
  {
    URL: { type: String, required: true },
    Event_DateTime: { type: Date, required: true },
    inHandDate: { type: Date, default: Date.now },
    Zone: { type: String, default: "none" },
    Skip_Scraping: { type: Boolean, default: true },
    priceIncreasePercentage: { type: Number, default: 35 },
    // Names live in the event_types collection (see models/eventTypeModel.js),
    // so users can add their own; validated by the portal's actions, not here.
    eventType: {
      type: String,
      default: null,
    },
    standardMarkupAdjustment: { type: Number, default: 0 },
    resaleMarkupAdjustment: { type: Number, default: 0 },
    brokerMarkupAdjustment: { type: Number, default: 0 },
    includeStandardSeats: { type: Boolean, default: true },
    includeResaleSeats: { type: Boolean, default: true },

    // `sparse`: a row the portal just inserted has no Event_ID until the
    // scraper resolves it.
    mapping_id: { type: String, unique: true, sparse: true },
    Event_ID: { type: String, unique: true, sparse: true },
    Event_Name: { type: String },
    Venue: String,

    Available_Seats: { type: Number, default: 0 },
    Last_Updated: { type: Date, default: Date.now },
    Source: { type: String, default: ATG_SOURCE, index: true },
    atg: {
      titleSlug: String,
      venueSlug: String,
      performanceId: String,
      startsAt: Date,
      timeZone: String,
      venue: String,
      resolvedAt: Date,
      status: { type: String, enum: ["pending", "active", "unresolved", "not_on_sale", "unsupported", "error"], default: "pending" },
      lastError: String,
      lastErrorAt: Date,
    },

    metadata: {
      lastUpdate: String,
      iterationNumber: Number,
      scrapeStartTime: Date,
      scrapeEndTime: Date,
      inHandDate: Date,
      scrapeDurationSeconds: Number,
      totalRunningTimeMinutes: Number,
      ticketCount: Number,
      ticketStats: {
        totalTickets: Number,
        ticketCountChange: Number,
        previousTicketCount: Number,
      },
    },
  },
  {
    timestamps: true,
    // The scraper owns the indexes (it runs syncIndexes on start).
    autoIndex: false,
  }
);

atgEventSchema.index({ URL: 1, Event_DateTime: 1 }, { unique: true, name: "atg_url_performance_v1" });
atgEventSchema.index({ Source: 1, Skip_Scraping: 1 });

/**
 * Inventory produced by the ATG scraper. READ ONLY from the portal: a listing is
 * retired only when the scraper deletes the row AND sends the matching
 * SeatScouts delete. To drop an event's inventory, pause or delete its row.
 */
const atgGroupSchema = new mongoose.Schema(
  {},
  { strict: false, collection: ATG_GROUPS_COLLECTION, autoIndex: false }
);

export const AtgEvent =
  mongoose.models.AtgEvent ||
  mongoose.model("AtgEvent", atgEventSchema, ATG_EVENTS_COLLECTION);

export const AtgConsecutiveGroup =
  mongoose.models.AtgConsecutiveGroup ||
  mongoose.model("AtgConsecutiveGroup", atgGroupSchema, ATG_GROUPS_COLLECTION);

/**
 * A request for a show's upcoming performances. The portal inserts
 * {URL, status: "pending"}; the running scraper writes back `show` and
 * `performances` (status "done") or `error`. Mongo expires the rows.
 */
const atgLookupSchema = new mongoose.Schema(
  {
    URL: { type: String, required: true },
    status: { type: String, default: "pending" },
  },
  { strict: false, timestamps: true, collection: ATG_LOOKUPS_COLLECTION, autoIndex: false }
);

export const AtgLookup =
  mongoose.models.AtgLookup ||
  mongoose.model("AtgLookup", atgLookupSchema, ATG_LOOKUPS_COLLECTION);
