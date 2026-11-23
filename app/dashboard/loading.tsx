/**
 * Shown the moment a sidebar link is clicked, while the page's server work runs.
 * Without it Next keeps the old page on screen until the new one is fully ready,
 * which reads as the click not registering. Pages with their own loading.tsx
 * (the scorecard) keep theirs.
 */
export default function DashboardLoading() {
  return (
    <div className="space-y-6 animate-pulse" aria-busy="true" aria-label="Loading">
      <div className="space-y-2">
        <div className="h-7 w-56 rounded bg-slate-200" />
        <div className="h-4 w-80 max-w-full rounded bg-slate-100" />
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[0, 1, 2, 3].map((i) => <div key={i} className="h-24 rounded-xl bg-white ring-1 ring-slate-200" />)}
      </div>
      <div className="rounded-xl bg-white ring-1 ring-slate-200 p-5 space-y-3">
        {[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="h-10 rounded-lg bg-slate-100" />)}
      </div>
    </div>
  );
}
