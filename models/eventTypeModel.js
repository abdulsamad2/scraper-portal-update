import mongoose from "mongoose";

/**
 * The event types an event can be tagged with (NFL, Broadway, …). Shared by
 * every roster — Ticketmaster, tickets.com, eVenue, Telecharge and ATG all
 * store the type as its name in `eventType`, so a rename has to be cascaded to
 * each of their collections (see actions/eventTypeActions.ts).
 *
 * Seeded with the built-in list on first read (lib/eventTypeStore.ts).
 */
const eventTypeSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, unique: true },
    // A key of EVENT_TYPE_COLORS in lib/eventTypeColors.ts.
    color: { type: String, default: "violet" },
  },
  { timestamps: true, collection: "event_types" }
);

export const EventTypeModel =
  mongoose.models.EventType || mongoose.model("EventType", eventTypeSchema);
