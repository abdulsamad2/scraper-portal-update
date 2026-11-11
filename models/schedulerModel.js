import mongoose from 'mongoose';

const schedulerSettingsSchema = new mongoose.Schema({
  scheduleRateMinutes: {
    type: Number,
    required: true,
    min: 1,
    max: 1440,
    default: 60
  },
  uploadToSync: {
    type: Boolean,
    default: false
  },
  isScheduled: {
    type: Boolean,
    default: false
  },
  eventUpdateFilterMinutes: {
    type: Number,
    min: 0,
    max: 10080, // 7 days in minutes
    default: 0
  },
  lastRunAt: {
    type: Date,
    default: null
  },
  nextRunAt: {
    type: Date,
    default: null
  },
  totalRuns: {
    type: Number,
    default: 0
  },
  lastCsvGenerated: {
    type: String,
    default: null
  },
  lastUploadAt: {
    type: Date,
    default: null
  },
  lastUploadStatus: {
    type: String,
    enum: ['success', 'failed', 'cleared', 'clear_failed'],
    default: null
  },
  lastUploadId: {
    type: String,
    default: null
  },
  lastUploadError: {
    type: String,
    default: null
  },
  lastClearAt: {
    type: Date,
    default: null
  },
  lowSeatAutoStop: {
    type: Boolean,
    default: false
  },
  lowSeatThreshold: {
    type: Number,
    min: 1,
    max: 1000,
    default: 10
  },
  minSeatFilter: {
    type: Number,
    min: 0,
    max: 100,
    default: 0
  },
  minSeatFilterMode: {
    type: String,
    enum: ['row', 'section'],
    default: 'section'
  },
  // Global switch for the dominated-listings rule: drop a listing when a seat
  // closer to the field is already on sale at or below its per-seat price.
  // Every event follows this unless its exclusion rules override it.
  dominatedListingsEnabled: {
    type: Boolean,
    default: false
  },
  // On: the dominated-listings rule keeps its listings in the file and only
  // notes them "-go" (off GoTickets). Off: they are left out of the file.
  dominatedListingsGoTicketsOnly: {
    type: Boolean,
    default: false
  },
  // GoTickets takes at most this many listings; the rest export with the
  // "-go" internal note (lib/csvNotes.ts capGoTicketsListings). 0 = no cap.
  goTicketsMaxListings: {
    type: Number,
    min: 0,
    default: 0
  },
  // Global switch for Telecharge: when off, Telecharge events and their
  // inventory are left out of every CSV export, scheduled or manual.
  telechargeCsvEnabled: {
    type: Boolean,
    default: false
  },
  // Global switch for ATG, same rule as Telecharge.
  atgCsvEnabled: {
    type: Boolean,
    default: false
  },
  // Global switch for tickets.com, same rule as Telecharge.
  ticketscomCsvEnabled: {
    type: Boolean,
    default: false
  },
  // Internal-notes rules applied on top of the default CSV notes (see lib/csvNotes.ts).
  csvNotesAdd: { type: [String], default: [] },
  csvNotesRemove: { type: [String], default: [] },
  createdAt: {
    type: Date,
    default: Date.now
  },
  updatedAt: {
    type: Date,
    default: Date.now
  }
}, {
  timestamps: true
});

// Ensure only one settings document exists
schedulerSettingsSchema.statics.getSettings = async function() {
  let settings = await this.findOne();
  if (!settings) {
    settings = await this.create({
      scheduleRateMinutes: 60,
      uploadToSync: false,
      isScheduled: false,
      eventUpdateFilterMinutes: 0
    });
  }
  return settings;
};

schedulerSettingsSchema.statics.updateSettings = async function(updates) {
  const settings = await this.getSettings();
  Object.assign(settings, updates, { updatedAt: new Date() });
  return await settings.save();
};

export const SchedulerSettings = mongoose.models.SchedulerSettings || mongoose.model('SchedulerSettings', schedulerSettingsSchema);