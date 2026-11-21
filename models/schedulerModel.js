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
  // The CSV run lock (lib/csvRunLock.ts). Held in Mongo, not memory, because
  // every PM2 worker runs its own scheduler interval and only one generation
  // may run at a time across all of them.
  csvRun: {
    running: { type: Boolean, default: false },
    token: { type: String, default: null },
    source: { type: String, default: null },
    startedAt: { type: Date, default: null },
    heartbeatAt: { type: Date, default: null },
    lastScheduledStartAt: { type: Date, default: null },
  },
  // The most recent finished runs, newest last, for the average shown on the
  // Export CSV page. Capped by the $slice in lib/csvRunLock.ts.
  csvRunHistory: [{
    _id: false,
    source: String,
    status: { type: String, enum: ['success', 'failed', 'empty'] },
    startedAt: Date,
    finishedAt: Date,
    durationMs: Number,
    generationMs: Number,
    uploadMs: Number,
    recordCount: Number,
    goHeldCount: Number, // of recordCount, listings sent with -gotick (kept off GoTickets)
    error: String,
  }],
  // Internal-notes rules applied on top of the default CSV notes (see lib/csvNotes.ts).
  csvNotesAdd: { type: [String], default: [] },
  csvNotesRemove: { type: [String], default: [] },
  // Add -go to events with no GoTickets sale in 14+ days (lib/scorecard.ts goQuietEvents)
  goQuietNote: { type: Boolean, default: false },
  // Which events get -go: a lib/goRule.ts group. Unset: the default rule (14 days active, no GoTickets sale in 14 days)
  goRule: { type: mongoose.Schema.Types.Mixed },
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