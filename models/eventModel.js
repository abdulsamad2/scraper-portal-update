import mongoose from "mongoose";

const eventSchema = new mongoose.Schema(
  {
    mapping_id: {
      type: String,
      required: true,
      unique: true,
    },
    Event_ID: {
      type: String,
      required: true,
      unique: true,
    },
    Event_Name: {
      type: String,
      required: true,
    },
    Event_DateTime: {
      type: Date,
      required: true,
    },
    Venue: String,
    URL: {
      type: String,
      required: true,
    },
    Zone: {
      type: String,
      default: "none",
    },
    Available_Seats: {
      type: Number,
      default: 0,
    },
    Skip_Scraping: {
      type: Boolean,
      default: true,
    },
    // When scraping was last switched on; the scorecard measures an event from here
    scrapingStartedAt: {
      type: Date,
      default: null,
    },
    eventType: {
      type: String,
      enum: ["NFL", "MLB", "NHL", "NBA", "WNBA", "MLS", "College Football", "Tennis", "WWE", "Monster Jam", "Disney", "Other", null],
      default: null,
    },
    // Main category and sub category (lib/eventCategories), filled from the Ticketmaster Discovery API.
    category: { type: String, default: null },
    subCategory: { type: String, default: null, trim: true },
    // Where the two above came from: 'ticketmaster', 'manual' (a person picked) or 'guess' (from the league type)
    categorySource: { type: String, default: null },
    // When Ticketmaster was last asked and did not know the event, so it is not asked again every time
    categoryAskedAt: { type: Date, default: null },
    inHandDate: {
      type: Date,
      default: Date.now,
    },
    priceIncreasePercentage: {
      type: Number,
      default: 25, // Default 25% markup
    },
    standardMarkupAdjustment: {
      type: Number,
      default: 0, // +/- offset on top of scraper default for STANDARD tickets
    },
    resaleMarkupAdjustment: {
      type: Number,
      default: 0, // +/- offset on top of scraper default for RESALE tickets
    },
    brokerMarkupAdjustment: {
      type: Number,
      default: 0, // +/- offset on top of scraper default for BROKER resale tickets (tag includes "broker")
    },
    includeStandardSeats: {
      type: Boolean,
      default: true, // Include STANDARD seats in CSV export
    },
    includeResaleSeats: {
      type: Boolean,
      default: true, // Include RESALE seats in CSV export
    },
    // This event's own internal-notes rules, applied after the Export CSV page's (lib/csvNotes.ts)
    csvNotesAdd: { type: [String], default: undefined },
    csvNotesRemove: { type: [String], default: undefined },
    Last_Updated: {
      type: Date,
      default: Date.now,
    },
    // Bumped whenever this event's listings change (the scraper does it in the
    // same transaction). The CSV build compares it before and after reading so
    // it never re-uploads a row that sold mid-build. See lib/inventoryRecheck.
    // MIRROR of the scraper's models/eventModel.js. No default: undefined means
    // "not tracked yet", which the build treats as unchanged.
    inventoryVersion: { type: Number },
    metadata: {
      lastUpdate: String,
      iterationNumber: Number,
      scrapeStartTime: Date,
      scrapeEndTime: Date,
      inHandDate: Date,
      scrapeDurationSeconds: Number,
      totalRunningTimeMinutes: Number,
      ticketStats: {
        totalTickets: Number,
        ticketCountChange: Number,
        previousTicketCount: Number,
      },
    },
  },
  {
    timestamps: true,
  }
);

// Indexes
eventSchema.index({ URL: 1 }, { unique: true });
eventSchema.index({ Last_Updated: 1 }); // Index for CSV generation filtering
eventSchema.index({ eventType: 1 });
eventSchema.index({ category: 1, subCategory: 1 });

export const Event = mongoose.models.Event || mongoose.model("Event", eventSchema);
