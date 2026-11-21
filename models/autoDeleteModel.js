import mongoose from 'mongoose';

const autoDeleteSettingsSchema = new mongoose.Schema({
  isEnabled: {
    type: Boolean,
    default: false
  },
  stopBeforeMinutes: {
    type: Number,
    min: 0,
    max: 10080, // 7 days max in minutes
    default: 120 // 120 minutes (2 hours) before event time (e.g., 7pm event -> stop/delete at 5pm)
  },
  lowSeatThreshold: {
    type: Number,
    min: 0,
    max: 1000,
    default: 20 // Stop event & clear inventory when total seats <= this number (0 = disabled)
  },
  scheduleIntervalMinutes: {
    type: Number,
    min: 1,
    max: 1440,
    default: 15 // Run every 15 minutes (check frequently for pre-event deletions)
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
  totalEventsDeleted: {
    type: Number,
    default: 0
  },
  lastRunStats: {
    eventsChecked: {
      type: Number,
      default: 0
    },
    eventsDeleted: {
      type: Number,
      default: 0
    },
    eventsStopped: {
      type: Number,
      default: 0
    },
    deletedEventIds: [{
      type: String
    }],
    errors: [{
      type: String
    }]
  },
  // Post-event hard-delete: permanently remove events N hours after they pass
  postEventDeleteEnabled: {
    type: Boolean,
    default: false
  },
  postEventDeleteHoursAfter: {
    type: Number,
    min: 1,
    max: 168, // max 7 days
    default: 12
  },

  // Last 4 events deleted by auto-delete (for dashboard display)
  lastDeletedEvents: [{
    eventId: String,
    eventName: String,
    venue: String,
    eventDateTime: Date,
    deletedAt: Date,
    detectedTimezone: String,        // IANA timezone e.g. "America/New_York"
    timezoneAbbr: String,            // Short abbr e.g. "ET"
    localTimeAtDeletion: String,     // Local time at event location when deleted
    pktTimeAtDeletion: String,       // Pakistan Standard Time when deleted
    reason: String,                  // 'event-passed' | 'low-seat' (older records: unset = event-passed)
    seatsLeft: Number,               // low-seat only: seats on hand when stopped
  }],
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
autoDeleteSettingsSchema.statics.getSettings = async function() {
  let settings = await this.findOne();
  if (!settings) {
    settings = await this.create({
      isEnabled: false,
      stopBeforeMinutes: 120,
      scheduleIntervalMinutes: 15
    });
  }
  return settings;
};

autoDeleteSettingsSchema.statics.updateSettings = async function(updates) {
  const settings = await this.getSettings();
  Object.assign(settings, updates, { updatedAt: new Date() });
  return await settings.save();
};

const AutoDeleteSettings = mongoose.models.AutoDeleteSettings || mongoose.model('AutoDeleteSettings', autoDeleteSettingsSchema);

export { AutoDeleteSettings };