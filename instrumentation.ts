/**
 * Runs once when the server process starts. Jobs that must run with no page
 * open start here; anything started from a page or a route only runs once
 * someone visits it.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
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
  const { startAnalysisWarmup } = await import('./lib/analysisWarmup');
  startAnalysisWarmup();
}
