import { Suspense } from 'react';
import DropsView from './DropsView';
import JoinedDrops from './JoinedDrops';
import WatchAreas from './WatchAreas';
import UndercutHolds from './UndercutHolds';
import type { DropsSearchParams } from './DropsView';

/**
 * Seat Drops — server-rendered. Filter state lives in the URL, so the server
 * resolves every view; the only client JavaScript is the live/alarm island
 * inside DropsView.
 */

export const dynamic = 'force-dynamic'; // drop data is live; never cache the shell

function DropsSkeleton() {
  return (
    <div className="space-y-6 animate-pulse">
      <div className="h-8 w-48 bg-slate-200 rounded" />
      <div className="grid grid-cols-2 md:grid-cols-6 gap-4">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="h-24 bg-slate-100 rounded-xl border border-slate-200" />
        ))}
      </div>
      <div className="h-10 w-full max-w-3xl bg-slate-100 rounded-lg" />
      {Array.from({ length: 2 }).map((_, i) => (
        <div key={i} className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="h-16 bg-slate-50 border-b border-slate-100" />
          {Array.from({ length: 3 }).map((_, j) => (
            <div key={j} className="h-24 border-b border-slate-100" />
          ))}
        </div>
      ))}
    </div>
  );
}

export default async function DropsPage({ searchParams }: { searchParams: Promise<DropsSearchParams & { upage?: string; ustatus?: string }> }) {
  const sp = await searchParams;
  // The undercut list is one of the kinds in the drop list's filter; it pages on its own
  const undercutHref = (patch: { upage?: string; ustatus?: string }) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...sp, ...patch })) if (v) q.set(k, String(v));
    return `/dashboard/drops${q.size ? `?${q}` : ''}`;
  };
  return (
    <div className="w-full space-y-6">
      <Suspense fallback={<DropsSkeleton />}>
        <DropsView searchParams={searchParams}
          undercuts={
            <Suspense fallback={<div className="h-56 bg-slate-100 rounded-xl border border-slate-200 animate-pulse" />}>
              <UndercutHolds page={Math.max(1, Number(sp.upage) || 1)} status={['held', 'sale', 'gone'].includes(sp.ustatus ?? '') ? sp.ustatus! : ''} href={undercutHref} />
            </Suspense>
          }
          top={
            <>
              <Suspense fallback={<div className="h-56 bg-slate-100 rounded-xl border border-slate-200 animate-pulse" />}>
                <JoinedDrops />
              </Suspense>
              <WatchAreas />
            </>
          } />
      </Suspense>
    </div>
  );
}
