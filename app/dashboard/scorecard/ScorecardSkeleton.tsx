import { Trophy } from 'lucide-react';

/** Shown at once while the scorecard's data and the live SeatScouts read come in. Same layout as the page. */
export default function ScorecardSkeleton() {
  const block = 'bg-white rounded-2xl ring-1 ring-slate-200 shadow-sm';
  const bar = 'rounded-md bg-slate-200/70 animate-pulse';
  return (
    <div className="w-full space-y-5" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading the scorecard</span>
      <header className="flex items-center gap-2.5">
        <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white flex items-center justify-center shadow-sm shadow-indigo-500/30" aria-hidden>
          <Trophy className="w-5 h-5" />
        </span>
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">Event Scorecard</h1>
          <div className={`${bar} h-3.5 w-56 mt-1.5`} />
        </div>
      </header>

      <div className={`${block} px-3 py-2.5 flex flex-wrap gap-3`}>
        <div className={`${bar} h-9 w-80 max-w-full`} />
        <div className={`${bar} h-9 w-32`} />
        <div className={`${bar} h-9 w-32`} />
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className={`${block} p-4 space-y-3`}>
            <div className={`${bar} h-3.5 w-20`} />
            <div className={`${bar} h-8 w-28`} />
            <div className={`${bar} h-3 w-36`} />
          </div>
        ))}
      </div>

      <div className="grid xl:grid-cols-2 gap-4">
        {Array.from({ length: 2 }, (_, i) => (
          <div key={i} className={`${block} p-5 space-y-4`}>
            <div className={`${bar} h-4 w-48`} />
            <div className={`${bar} h-3 w-full`} />
            <div className="grid grid-cols-4 gap-3">{Array.from({ length: 4 }, (_, j) => <div key={j} className={`${bar} h-10`} />)}</div>
          </div>
        ))}
      </div>

      <div className="grid lg:grid-cols-5 2xl:grid-cols-3 gap-4">
        <div className={`${block} p-5 lg:col-span-3 2xl:col-span-2`}>
          <div className={`${bar} h-4 w-40 mb-6`} />
          <div className="h-52 grid grid-cols-6 gap-4 items-end">
            {[45, 60, 52, 75, 68, 40].map((h, i) => <div key={i} className={`${bar} rounded-t-md rounded-b-none`} style={{ height: `${h}%` }} />)}
          </div>
        </div>
        <div className={`${block} p-5 lg:col-span-2 2xl:col-span-1 space-y-4`}>
          <div className={`${bar} h-4 w-32`} />
          {Array.from({ length: 5 }, (_, i) => <div key={i} className={`${bar} h-6`} />)}
        </div>
      </div>

      <div className={`${block} p-5 space-y-3`}>
        <div className={`${bar} h-4 w-24`} />
        {Array.from({ length: 8 }, (_, i) => <div key={i} className={`${bar} h-10`} />)}
      </div>
    </div>
  );
}
