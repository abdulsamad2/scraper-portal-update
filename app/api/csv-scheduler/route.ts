/* eslint-disable @typescript-eslint/ban-ts-comment */
// Update the import path to match your project structure, e.g.:


// Adjust the path based on your project structure
// Or, if your tsconfig.json has a "paths" alias for "@", ensure it points to the correct directory.
import { getSchedulerSettings, updateSchedulerSettings } from '@/actions/csvActions';
import { generateInventoryCsv, uploadCsvToSyncService } from '@/actions/csvActions';
import { createErrorLog } from '@/actions/errorLogActions';
import { NextRequest, NextResponse } from 'next/server';
import { requireFeatureFlag } from '@/lib/featureFlags';
import { priceGuardSummary } from '@/lib/priceGuardHolds';
import { priceGuardPctFor } from '@/lib/priceGuard';
import { startCsvRun, getCsvRunSummary, CSV_RUN_SOURCE_LABELS, type CsvRunStats } from '@/lib/csvRunLock';

// Scheduler metrics for monitoring
interface SchedulerMetrics {
  totalRuns: number;
  successfulRuns: number;
  failedRuns: number;
  averageGenerationTime: number;
  averageUploadTime: number;
  startTime: number;
  lastError?: string;
}

const schedulerMetrics: SchedulerMetrics = {
  totalRuns: 0,
  successfulRuns: 0,
  failedRuns: 0,
  averageGenerationTime: 0,
  averageUploadTime: 0,
  startTime: Date.now()
};

// Utility function to format uptime
function formatUptime(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  
  if (days > 0) return `${days}d ${hours % 24}h ${minutes % 60}m`;
  if (hours > 0) return `${hours}h ${minutes % 60}m ${seconds % 60}s`;
  if (minutes > 0) return `${minutes}m ${seconds % 60}s`;
  return `${seconds}s`;
}

// ═══════════════════════════════════════════════════════════════════
// Use globalThis to persist state across module re-evaluations.
// Without this, PM2/Next.js can re-import this module and create
// duplicate intervals (the old ones never get cleared).
// ═══════════════════════════════════════════════════════════════════

const CSV_SCHEDULER_KEY = '__csvScheduler__';

interface CsvSchedulerState {
  interval: NodeJS.Timeout | null;
  initialized: boolean;
  running: boolean;
}

function getCsvState(): CsvSchedulerState {
  if (!(globalThis as Record<string, unknown>)[CSV_SCHEDULER_KEY]) {
    (globalThis as Record<string, unknown>)[CSV_SCHEDULER_KEY] = {
      interval: null,
      initialized: false,
      running: false,
    };
  }
  return (globalThis as Record<string, unknown>)[CSV_SCHEDULER_KEY] as CsvSchedulerState;
}

// Initialize scheduler on server start
async function initializeScheduler() {
  const csvState = getCsvState();
  if (csvState.initialized) return;
  csvState.initialized = true;
  
  try {
    const settings = await getSchedulerSettings();
    
    // If scheduler was running before server restart, restart it
    if (settings.isScheduled && settings.scheduleRateMinutes) {
      console.log('🔄 Restoring scheduler from database settings...');
      await startScheduler(settings.scheduleRateMinutes, settings.uploadToSync, settings.eventUpdateFilterMinutes);
    }
  } catch (error) {
    console.error('Failed to initialize scheduler:', error);
    csvState.initialized = false;
  }
}

// Helper function to start the scheduler
// eslint-disable-next-line @typescript-eslint/no-unused-vars
async function startScheduler(intervalMinutes: number, uploadToSync: boolean, eventUpdateFilterMinutes: number = 0) {
  const csvState = getCsvState();
  
  // Stop existing interval if running
  if (csvState.interval) {
    clearInterval(csvState.interval);
    csvState.interval = null;
  }

  // Validate interval
  if (!intervalMinutes || intervalMinutes < 1 || intervalMinutes > 1440) {
    throw new Error('Invalid interval. Must be between 1 and 1440 minutes.');
  }

  // Reset metrics when starting
  schedulerMetrics.totalRuns = 0;
  schedulerMetrics.successfulRuns = 0;
  schedulerMetrics.failedRuns = 0;
  schedulerMetrics.averageGenerationTime = 0;
  schedulerMetrics.averageUploadTime = 0;
  schedulerMetrics.startTime = Date.now();
  schedulerMetrics.lastError = undefined;

  // Create the scheduled interval
  const intervalMs = intervalMinutes * 60 * 1000;
  
  const scheduledTask = async () => {
    const csvSt = getCsvState();
    // Fast path: this worker's own previous run is still going.
    if (csvSt.running) {
      console.log('CSV scheduler: previous run still in progress, skipping...');
      return;
    }

    // The real guard, shared by every PM2 worker: one CSV generation at a time,
    // whether it was started by a scheduler, a manual upload or a download. And
    // at most one scheduled run per period — every worker's interval fires once
    // per period, so the gap stops the others repeating a run that just happened.
    let lock;
    try {
      lock = await startCsvRun('scheduler', { minGapMs: Math.max(intervalMs * 0.9, intervalMs - 60_000) });
    } catch (error) {
      console.error('CSV scheduler: could not take the run lock, skipping this tick:', error);
      return;
    }
    if ('busy' in lock) {
      console.log(
        `CSV scheduler: a ${CSV_RUN_SOURCE_LABELS[lock.busy.source] || lock.busy.source} started at ` +
        `${new Date(lock.busy.startedAt).toISOString()} is still running — skipping this tick`,
      );
      return;
    }
    if ('tooSoon' in lock) {
      // Another worker already ran this period's scheduled export.
      return;
    }
    const run = lock.run;
    csvSt.running = true;
    
    const startTime = Date.now();
    const timestamp = new Date().toISOString();
    let generationTime = 0;
    let uploadTime = 0;
    let runStats: CsvRunStats = { status: 'failed' };
    
    console.log(`[${timestamp}] 🚀 Starting scheduled CSV generation...`);
    
    try {
      // Update metrics
      schedulerMetrics.totalRuns++;
      
      // Get current settings for this run
      const currentSettings = await getSchedulerSettings();
      
      // Update last run time and increment total runs
      await updateSchedulerSettings({
        //@ts-expect-error
        lastRunAt: new Date(),
        nextRunAt: new Date(Date.now() + currentSettings.scheduleRateMinutes * 60 * 1000),
        totalRuns: schedulerMetrics.totalRuns
      });

      // Generate CSV with performance tracking
      const filterLabel = currentSettings.eventUpdateFilterMinutes
        ? `last ${currentSettings.eventUpdateFilterMinutes}min`
        : 'all active events';
      console.log(`[${timestamp}] ⏳ [generate] starting CSV generation (filter: ${filterLabel}, run #${schedulerMetrics.totalRuns})`);
      const generationStart = Date.now();
      const result = await generateInventoryCsv(currentSettings.eventUpdateFilterMinutes || 0);
      generationTime = Date.now() - generationStart;

      if (result.success && result.csv && (result.recordCount ?? 0) > 0) {
        const csvBytes = Buffer.byteLength(result.csv, 'utf8');
        const csvSizeMb = (csvBytes / 1024 / 1024).toFixed(2);
        console.log(
          `[${timestamp}] ✅ [generate] done — ${result.recordCount?.toLocaleString()} records, ` +
          `${csvSizeMb} MB, took ${(generationTime / 1000).toFixed(1)}s`,
        );

        // Upload to sync service if enabled
        if (currentSettings.uploadToSync) {
          console.log(
            `[${timestamp}] ⏳ [upload] sending CSV to sync service ` +
            `(${result.recordCount?.toLocaleString()} records, ${csvSizeMb} MB)…`,
          );
          const uploadStart = Date.now();
          const uploadResult = await uploadCsvToSyncService(result.csv);
          uploadTime = Date.now() - uploadStart;

          runStats = {
            status: uploadResult.success ? 'success' : 'failed',
            generationMs: generationTime,
            uploadMs: uploadTime,
            recordCount: result.recordCount,
            ...(uploadResult.success ? {} : { error: uploadResult.message }),
          };
          if (uploadResult.success) {
            console.log(
              `[${timestamp}] ☁️  [upload] done — sync accepted ${csvSizeMb} MB in ${(uploadTime / 1000).toFixed(1)}s` +
              (uploadResult.uploadId ? ` (uploadId: ${uploadResult.uploadId})` : ''),
            );
            schedulerMetrics.successfulRuns++;
          } else {
            console.error(`[${timestamp}] ❌ [upload] failed after ${(uploadTime / 1000).toFixed(1)}s:`, uploadResult.message);
            schedulerMetrics.failedRuns++;
            schedulerMetrics.lastError = uploadResult.message;
            
            // Log error to database
            await createErrorLog({
              eventUrl: 'CSV_SCHEDULER_UPLOAD',
              errorType: 'DATABASE_ERROR',
              message: uploadResult.message || 'Unknown upload error',
              metadata: {
                operation: 'scheduled_csv_upload',
                timestamp: new Date()
              }
            });
          }
        } else {
          console.log(`[${timestamp}] ⏭️  [upload] skipped — uploadToSync is disabled in scheduler settings`);
          schedulerMetrics.successfulRuns++;
          runStats = { status: 'success', generationMs: generationTime, recordCount: result.recordCount };
        }
        
        // Update performance metrics
        const totalTime = Date.now() - startTime;
        schedulerMetrics.averageGenerationTime = 
          (schedulerMetrics.averageGenerationTime * (schedulerMetrics.totalRuns - 1) + generationTime) / schedulerMetrics.totalRuns;
        schedulerMetrics.averageUploadTime = 
          (schedulerMetrics.averageUploadTime * (schedulerMetrics.totalRuns - 1) + uploadTime) / schedulerMetrics.totalRuns;
        
        console.log(`[${timestamp}] ✅ Scheduled task completed successfully (${totalTime}ms total)`);
      } else if (result.success && (result.recordCount ?? 0) === 0) {
        // Generator said "success" but produced zero rows — treat as a failure
        // and skip the upload. Never push a blank CSV to sync automatically.
        const msg = `Refusing to upload blank CSV from scheduler (0 records generated)`;
        console.warn(`[${timestamp}] ⚠️  [generate] done in ${(generationTime / 1000).toFixed(1)}s but produced 0 records — ${msg}`);
        schedulerMetrics.failedRuns++;
        schedulerMetrics.lastError = msg;
        runStats = { status: 'empty', generationMs: generationTime, recordCount: 0, error: msg };
        await createErrorLog({
          eventUrl: 'CSV_SCHEDULER_GENERATION',
          errorType: 'DATABASE_ERROR',
          message: msg,
          metadata: { operation: 'scheduled_csv_generation', timestamp: new Date() }
        });
      } else {
        console.error(`[${timestamp}] ❌ [generate] failed after ${(generationTime / 1000).toFixed(1)}s:`, result.message);
        runStats = { status: 'failed', generationMs: generationTime, error: result.message };
        schedulerMetrics.failedRuns++;
        schedulerMetrics.lastError = result.message;

        // Log error to database
        await createErrorLog({
          eventUrl: 'CSV_SCHEDULER_GENERATION',
          errorType: 'DATABASE_ERROR',
          message: result.message || 'Unknown generation error',
          metadata: {
            operation: 'scheduled_csv_generation',
            timestamp: new Date()
          }
        });
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      console.error(`[${timestamp}] ❌ Scheduled task failed:`, errorMessage);
      runStats = { status: 'failed', generationMs: generationTime || undefined, error: errorMessage };
      schedulerMetrics.failedRuns++;
      schedulerMetrics.lastError = errorMessage;
      
      // Log error to database
      await createErrorLog({
        eventUrl: 'CSV_SCHEDULER_TASK',
        errorType: 'DATABASE_ERROR',
        message: errorMessage,
        stack: error instanceof Error ? error.stack : undefined,
        metadata: {
          operation: 'scheduled_csv_task',
          timestamp: new Date()
        }
      });
    } finally {
      getCsvState().running = false;
      await run.finish(runStats);
    }
  };
  
  // Set up the interval
  csvState.interval = setInterval(scheduledTask, intervalMs);
  
  console.log(`📅 Scheduler started with ${intervalMinutes} minute interval (${intervalMs}ms)`);
  
  return {
    success: true,
    message: `Scheduler started with ${intervalMinutes} minute interval`,
    nextRun: new Date(Date.now() + intervalMs)
  };
}

// Response interface for better type safety
interface SchedulerResponse {
  success: boolean;
  settings: {
    isRunning: boolean;
    scheduleRateMinutes: number;
    uploadToSync: boolean;
    eventUpdateFilterMinutes: number;
    lastRunAt: Date | null;
    nextRunAt: Date | null;
    totalRuns: number;
    lastCsvGenerated: string | null;
    lowSeatAutoStop: boolean;
    lowSeatThreshold: number;
    minSeatFilter: number;
    minSeatFilterMode: 'row' | 'section';
    dominatedListingsEnabled: boolean;
    priceGuardEnabled: boolean;
    priceGuardPct: number;
    priceGuardStandardPct: number;
  };
  /** What Price Guard is holding now, by event. */
  priceGuard?: Awaited<ReturnType<typeof priceGuardSummary>>;
  /** The run in progress (any worker, any source) and averages over recent runs. */
  csvRuns?: Awaited<ReturnType<typeof getCsvRunSummary>>;
  metrics?: {
    totalRuns: number;
    successfulRuns: number;
    failedRuns: number;
    averageGenerationTime: number;
    averageUploadTime: number;
    startTime: number;
    lastError?: string;
    uptime: number;
    uptimeFormatted: string;
    successRate: string;
    averageGenerationTimeFormatted: string;
    averageUploadTimeFormatted: string;
  };
}

export async function GET(request: Request) {
  try {
    // Initialize scheduler if not already done
    await initializeScheduler();
    
    const { searchParams } = new URL(request.url);
    const includeMetrics = searchParams.get('metrics') === 'true';
    
    const settings = await getSchedulerSettings();
    
    const response: SchedulerResponse = {
      success: true,
      settings: {
        isRunning: !!getCsvState().interval,
        scheduleRateMinutes: settings.scheduleRateMinutes,
        uploadToSync: settings.uploadToSync,
        eventUpdateFilterMinutes: settings.eventUpdateFilterMinutes,
        lastRunAt: settings.lastRunAt,
        nextRunAt: settings.nextRunAt,
        totalRuns: settings.totalRuns,
        lastCsvGenerated: settings.lastCsvGenerated,
        lowSeatAutoStop: settings.lowSeatAutoStop ?? false,
        lowSeatThreshold: settings.lowSeatThreshold ?? 10,
        minSeatFilter: settings.minSeatFilter ?? 0,
        minSeatFilterMode: settings.minSeatFilterMode ?? 'section',
        dominatedListingsEnabled: settings.dominatedListingsEnabled ?? false,
        priceGuardEnabled: settings.priceGuardEnabled ?? true,
        priceGuardPct: priceGuardPctFor(settings.priceGuardPct),
        priceGuardStandardPct: priceGuardPctFor(settings.priceGuardStandardPct),
      },
      priceGuard: await priceGuardSummary().catch(() => undefined),
      csvRuns: await getCsvRunSummary().catch(() => undefined),
    };

    if (includeMetrics) {
       const uptime = schedulerMetrics.startTime ? Date.now() - schedulerMetrics.startTime : 0;
       response.metrics = {
         ...schedulerMetrics,
         uptime,
         uptimeFormatted: formatUptime(uptime),
         successRate: schedulerMetrics.totalRuns > 0 
           ? ((schedulerMetrics.successfulRuns / schedulerMetrics.totalRuns) * 100).toFixed(2) + '%'
           : '0%',
         averageGenerationTimeFormatted: `${Math.round(schedulerMetrics.averageGenerationTime)}ms`,
         averageUploadTimeFormatted: `${Math.round(schedulerMetrics.averageUploadTime)}ms`
       };
     }
    
    return NextResponse.json(response);
  } catch (error) {
    console.error('Error getting scheduler settings:', error);
    return NextResponse.json(
      { success: false, message: 'Failed to get scheduler settings' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const blocked = await requireFeatureFlag('csvScheduler');
  if (blocked) return blocked;

  const body = await req.json();
  const { action } = body;

  // Validate action
  if (!action || !['start', 'stop', 'update-settings'].includes(action)) {
    return NextResponse.json({ message: 'Invalid action. Use "start", "stop", or "update-settings".' }, { status: 400 });
  }

  // Validate and sanitize numeric inputs
  const intervalMinutes = typeof body.intervalMinutes === 'number' ? Math.min(Math.max(body.intervalMinutes, 1), 1440) : undefined;
  const uploadToSync = typeof body.uploadToSync === 'boolean' ? body.uploadToSync : undefined;
  const eventUpdateFilterMinutes = typeof body.eventUpdateFilterMinutes === 'number' ? Math.max(body.eventUpdateFilterMinutes, 0) : 0;

  try {
    if (action === 'start') {
      // Use provided settings or get from database
      let settings;
      if (intervalMinutes && uploadToSync !== undefined) {
        // Update database with new settings
        settings = await updateSchedulerSettings({
          scheduleRateMinutes: intervalMinutes,
          uploadToSync: uploadToSync,
          isScheduled: true,
          eventUpdateFilterMinutes: eventUpdateFilterMinutes || 0,
          nextRunAt: new Date(Date.now() + intervalMinutes * 60 * 1000)
        });
      } else {
        // Use existing settings from database
        settings = await getSchedulerSettings();
        await updateSchedulerSettings({ isScheduled: true });
      }

      // Start the scheduler using the helper function
      const result = await startScheduler(
        settings.scheduleRateMinutes,
        settings.uploadToSync,
        settings.eventUpdateFilterMinutes || 0
      );

      return NextResponse.json(result);
              

      
    } else if (action === 'stop') {
      // Check database state instead of relying on in-memory variable
      const currentSettings = await getSchedulerSettings();
      
      if (currentSettings.isScheduled) {
        // Clear the interval if it exists in memory
        const stopState = getCsvState();
        if (stopState.interval) {
          clearInterval(stopState.interval);
          stopState.interval = null;
        }
        
        // Log final metrics before stopping
        const uptime = Date.now() - schedulerMetrics.startTime;
        const successRate = schedulerMetrics.totalRuns > 0 
          ? ((schedulerMetrics.successfulRuns / schedulerMetrics.totalRuns) * 100).toFixed(2)
          : '0';
        
        console.log(`🛑 CSV scheduler stopped. Final metrics:`);
        console.log(`   Total runs: ${schedulerMetrics.totalRuns}`);
        console.log(`   Success rate: ${successRate}%`);
        console.log(`   Uptime: ${formatUptime(uptime)}`);
        console.log(`   Avg generation time: ${Math.round(schedulerMetrics.averageGenerationTime)}ms`);
        console.log(`   Avg upload time: ${Math.round(schedulerMetrics.averageUploadTime)}ms`);
        
        // Update database to mark scheduler as stopped
        await updateSchedulerSettings({ isScheduled: false });
        
        return NextResponse.json({
          success: true,
          message: 'Scheduler stopped successfully',
          finalMetrics: {
            totalRuns: schedulerMetrics.totalRuns,
            successRate: `${successRate}%`,
            uptime: formatUptime(uptime),
            averageGenerationTime: `${Math.round(schedulerMetrics.averageGenerationTime)}ms`,
            averageUploadTime: `${Math.round(schedulerMetrics.averageUploadTime)}ms`
          }
        });
      } else {
        return NextResponse.json({ message: 'No scheduler is currently running.' }, { status: 400 });
      }
      
    } else if (action === 'update-settings') {
      // Update settings with validated inputs (already sanitized above)
      const updates: {
        scheduleRateMinutes?: number;
        uploadToSync?: boolean;
        eventUpdateFilterMinutes?: number;
        lowSeatAutoStop?: boolean;
        lowSeatThreshold?: number;
        minSeatFilter?: number;
        minSeatFilterMode?: 'row' | 'section';
        dominatedListingsEnabled?: boolean;
        priceGuardEnabled?: boolean;
        priceGuardPct?: number;
        priceGuardStandardPct?: number;
      } = {};
      if (intervalMinutes !== undefined) updates.scheduleRateMinutes = intervalMinutes;
      if (uploadToSync !== undefined) updates.uploadToSync = uploadToSync;
      if (eventUpdateFilterMinutes !== undefined) updates.eventUpdateFilterMinutes = eventUpdateFilterMinutes;
      if (typeof body.lowSeatAutoStop === 'boolean') updates.lowSeatAutoStop = body.lowSeatAutoStop;
      if (typeof body.lowSeatThreshold === 'number') updates.lowSeatThreshold = Math.min(Math.max(body.lowSeatThreshold, 1), 1000);
      if (typeof body.minSeatFilter === 'number') updates.minSeatFilter = Math.min(Math.max(body.minSeatFilter, 0), 100);
      if (body.minSeatFilterMode === 'row' || body.minSeatFilterMode === 'section') updates.minSeatFilterMode = body.minSeatFilterMode;
      if (typeof body.dominatedListingsEnabled === 'boolean') updates.dominatedListingsEnabled = body.dominatedListingsEnabled;
      if (typeof body.priceGuardEnabled === 'boolean') updates.priceGuardEnabled = body.priceGuardEnabled;
      if (typeof body.priceGuardPct === 'number' && Number.isFinite(body.priceGuardPct)) updates.priceGuardPct = Math.min(Math.max(Math.round(body.priceGuardPct), 0), 100);
      if (typeof body.priceGuardStandardPct === 'number' && Number.isFinite(body.priceGuardStandardPct)) updates.priceGuardStandardPct = Math.min(Math.max(Math.round(body.priceGuardStandardPct), 0), 100);

      await updateSchedulerSettings(updates);

      console.log('Scheduler settings updated');
      return NextResponse.json({ message: 'Settings updated successfully.' });
    }
    
  } catch (error) {
    console.error('Error in CSV scheduler API:', error);
    return NextResponse.json({ message: 'Internal server error' }, { status: 500 });
  }
}