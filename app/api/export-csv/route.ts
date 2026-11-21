import { NextRequest, NextResponse } from 'next/server';
import { generateInventoryCsv, uploadCsvToSyncService } from '../../../actions/csvActions';
import { requireFeatureFlag } from '@/lib/featureFlags';
import { startCsvRun, busyMessage, type CsvRunStats } from '@/lib/csvRunLock';

// Set maxDuration for this API route to handle large CSV operations
export const maxDuration = 300; // 5 minutes

export async function POST(req: NextRequest) {
  const blocked = await requireFeatureFlag('csvManualExport');
  if (blocked) return blocked;

  // One CSV generation at a time across every worker — see lib/csvRunLock.ts.
  const lock = await startCsvRun('manual-upload');
  if ('busy' in lock) {
    return NextResponse.json({ success: false, message: busyMessage(lock.busy) }, { status: 409 });
  }
  if (!('run' in lock)) {
    return NextResponse.json({ success: false, message: 'A CSV generation is already running. Try again shortly.' }, { status: 409 });
  }
  let runStats: CsvRunStats = { status: 'failed' };

  try {
    const body = await req.json();
    const { eventUpdateFilterMinutes = 0 } = body;
    
    console.log('Starting manual CSV generation and upload...');
    
    // Generate CSV on server side
    const generationStart = Date.now();
    const generateResult = await generateInventoryCsv(eventUpdateFilterMinutes);
    const generationMs = Date.now() - generationStart;
    runStats = { status: 'failed', generationMs, error: generateResult.message };
    
    if (!generateResult.success || !generateResult.csv) {
      console.error('CSV generation failed:', generateResult.message);
      return NextResponse.json({
        success: false,
        message: generateResult.message || 'Failed to generate CSV'
      }, { status: 400 });
    }

    if ((generateResult.recordCount ?? 0) === 0) {
      runStats = { status: 'empty', generationMs, recordCount: 0 };
      console.warn('CSV generation produced zero rows — refusing to upload');
      return NextResponse.json({
        success: false,
        message: 'CSV has 0 records — nothing to upload.'
      }, { status: 400 });
    }

    console.log(`CSV generated successfully: ${generateResult.recordCount} records`);
    
    // Upload CSV directly to sync service (server-side)
    const uploadStart = Date.now();
    const uploadResult = await uploadCsvToSyncService(generateResult.csv);
    runStats = {
      status: uploadResult.success ? 'success' : 'failed',
      generationMs,
      uploadMs: Date.now() - uploadStart,
      recordCount: generateResult.recordCount,
      goHeldCount: generateResult.goHeldCount,
      ...(uploadResult.success ? {} : { error: uploadResult.message }),
    };
    
    if (uploadResult.success) {
      console.log('CSV uploaded to sync service successfully');
      return NextResponse.json({
        success: true,
        message: 'CSV generated and uploaded to sync service successfully',
        recordCount: generateResult.recordCount,
        generationTime: generateResult.generationTime,
        uploadId: uploadResult.uploadId
      });
    } else {
      console.error('CSV upload failed:', uploadResult.message);
      return NextResponse.json({
        success: false,
        message: `CSV generation succeeded but upload failed: ${uploadResult.message}`,
        recordCount: generateResult.recordCount,
        generationTime: generateResult.generationTime
      }, { status: 500 });
    }
  } catch (error) {
    console.error('Error in export CSV API:', error);
    runStats = { ...runStats, status: 'failed', error: error instanceof Error ? error.message : 'Unknown error' };
    return NextResponse.json({ 
      success: false, 
      message: 'Internal server error during CSV export' 
    }, { status: 500 });
  } finally {
    await lock.run.finish(runStats);
  }
}