import mongoose from "mongoose";
import {
  TICKETSCOM_SOURCE,
  TICKETSCOM_EVENTS_COLLECTION,
  TICKETSCOM_GROUPS_COLLECTION,
  TICKETSCOM_LOOKUPS_COLLECTION,
} from "@/lib/ticketscom";

/**
 * tickets.com events — the roster the tickets.com scraper (~/ticketscom-scraper)
 * reads. A mirror of that project's models/ticketscomModels.js; keep them in step.
 *
 * The document matches the Ticketmaster Event field for field, so the dashboard
 * and CSV export read it like any other event. One row = one tickets.com event,
 * keyed by its URL.
 *
 * Portal-owned: URL, inHandDate, Skip_Scraping, Zone, markup, adjustments,
 * include toggles, eventType, mapping_id, and optionally Event_Name.
 * Scraper-owned: Event_ID, Event_DateTime (kept in step with the site), Venue,
 * Available_Seats, Last_Updated, metadata, ticketscom.
 */
const tcEventSchema = new mongoose.Schema(
  {
    URL: { type: String, required: true, unique: true },
    Event_DateTime: { type: Date },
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
    Source: { type: String, default: TICKETSCOM_SOURCE, index: true },
    ticketscom: {
      eventCode: String,
      eventId: Number,
      startsAt: Date,
      venue: String,
      city: String,
      state: String,
      resolvedAt: Date,
      status: { type: String, enum: ["pending", "active", "unresolved", "not_on_sale", "error"], default: "pending" },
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

tcEventSchema.index({ Source: 1, Skip_Scraping: 1 });

/**
 * Inventory produced by the tickets.com scraper. READ ONLY from the portal: a
 * listing is retired only when the scraper deletes the row AND sends the matching
 * SeatScouts delete. To drop an event's inventory, pause or delete its row.
 */
const tcGroupSchema = new mongoose.Schema(
  {},
  { strict: false, collection: TICKETSCOM_GROUPS_COLLECTION, autoIndex: false }
);

export const TcEvent =
  mongoose.models.TcEvent ||
  mongoose.model("TcEvent", tcEventSchema, TICKETSCOM_EVENTS_COLLECTION);

export const TcConsecutiveGroup =
  mongoose.models.TcConsecutiveGroup ||
  mongoose.model("TcConsecutiveGroup", tcGroupSchema, TICKETSCOM_GROUPS_COLLECTION);

/**
 * A request to check an event URL. The portal inserts {URL, status: "pending"};
 * the running scraper writes back `event` (status "done") or `error`. Mongo
 * expires the rows.
 */
const tcLookupSchema = new mongoose.Schema(
  {
    URL: { type: String, required: true },
    status: { type: String, default: "pending" },
  },
  { strict: false, timestamps: true, collection: TICKETSCOM_LOOKUPS_COLLECTION, autoIndex: false }
);

export const TcLookup =
  mongoose.models.TcLookup ||
  mongoose.model("TcLookup", tcLookupSchema, TICKETSCOM_LOOKUPS_COLLECTION);
