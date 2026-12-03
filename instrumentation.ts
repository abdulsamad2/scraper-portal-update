/**
 * Runs once when the server process starts. Jobs that must run with no page
 * open start here; anything started from a page or a route only runs once
 * someone visits it.
 */
export async function register() {
  // Inside the check, not after an early return: this file is also built for the Edge runtime, and only a block
  // guarded like this is dropped from that build. The jobs reach Node-only code (the WhatsApp client's browser).
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { startOrderSweep } = await import('./lib/orderSync');
    startOrderSweep();
    const { startInventorySnapshot } = await import('./lib/inventorySnapshot');
    startInventorySnapshot();
    const { startListingStatus } = await import('./lib/listingStatusData');
    startListingStatus();
    const { startDropPurge } = await import('./lib/dropPurge');
    startDropPurge();
    const { startSyncChecks } = await import('./lib/syncSpeed');
    startSyncChecks();
    const { startDropArchive } = await import('./lib/dropHistory');
    startDropArchive();
    const { startDropWatch } = await import('./lib/dropWatch');
    startDropWatch();
    const { startCategoryFill } = await import('./lib/categoryFill');
    startCategoryFill();
    const { startAnalysisWarmup } = await import('./lib/analysisWarmup');
    startAnalysisWarmup();
    const { startLoopWatch } = await import('./lib/loopWatch');
    startLoopWatch();
    const { startLearningRecord } = await import('./lib/learningRecord');
    startLearningRecord();
  }
}
