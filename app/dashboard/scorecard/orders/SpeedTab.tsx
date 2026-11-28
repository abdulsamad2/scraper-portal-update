import type { Period } from '@/lib/scorecard';
import { syncSpeedStats, type MarketSpeed } from '@/lib/syncSpeed';
import { marketLabel } from '@/lib/nlaData';
import { minutesText } from '@/lib/orderOriginRules';
import { Section, StatStrip, Explain, num } from './ui';

/**
 * How long each marketplace takes to show a listing we upload, and to take one down, on one shared minutes scale:
 * a dot for the typical time (half are faster) and a line out to the slow time (9 in 10 are faster).
 */

const SCALE_MAX = 60;
const TICKS = [0, 10, 30, 60];
const at = (m: number) => `${(Math.min(m, SCALE_MAX) / SCALE_MAX) * 100}%`;

function Range({ p50, p90, tone }: { p50: number | null; p90: number | null; tone: 'violet' | 'rose' }) {
  if (p50 == null) return <span className="text-xs text-slate-400">not reported</span>;
  const line = tone === 'violet' ? 'bg-violet-300' : 'bg-rose-300';
  const dot = tone === 'violet' ? 'bg-violet-600' : 'bg-rose-600';
  return (
    <div className="relative h-4" role="img" aria-label={`typically ${minutesText(p50)}, slow ${minutesText(p90 ?? p50)}`}>
      <div className={`absolute top-1/2 h-0.5 -translate-y-1/2 ${line}`} style={{ left: at(p50), width: `calc(${at(p90 ?? p50)} - ${at(p50)})` }} />
      <div className={`absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white ${dot}`} style={{ left: at(p50) }} />
      {(p90 ?? 0) > SCALE_MAX && <span className="absolute -right-1 top-1/2 -translate-y-1/2 text-xs text-slate-400">…</span>}
    </div>
  );
}

function Row({ m }: { m: MarketSpeed }) {
  const feedOnly = m.feed > 0 && m.live.n === 0;
  return (
    <tr className="border-t border-slate-100 align-middle">
      <th scope="row" className="py-3 pr-4 text-left font-medium text-slate-800 whitespace-nowrap">{marketLabel(m.market)}</th>
      {feedOnly ? (
        <td colSpan={2} className="py-3 text-sm text-slate-500">Gets a file feed; it does not report when listings go live or come down.</td>
      ) : (
        <>
          <td className="py-3 pr-6"><Range p50={m.live.p50} p90={m.live.p90} tone="violet" /><p className="mt-1 text-xs tabular-nums text-slate-500">{m.live.p50 != null ? `about ${minutesText(m.live.p50)}, slow ${minutesText(m.live.p90)}` : ''}</p></td>
          <td className="py-3 pr-6"><Range p50={m.removed.p50} p90={m.removed.p90} tone="rose" /><p className="mt-1 text-xs tabular-nums text-slate-500">{m.removed.p50 != null ? `about ${minutesText(m.removed.p50)}, slow ${minutesText(m.removed.p90)}` : ''}</p></td>
        </>
      )}
      <td className="py-3 text-right text-xs text-slate-500 whitespace-nowrap">
        {m.errors > 0 && <span className="block text-rose-600">{m.errors} with an error</span>}
        {m.pendingAdds > 0 && <span className="block">{m.pendingAdds} never showed</span>}
        <span className="block text-slate-400">{m.live.n + m.removed.n} measured</span>
      </td>
    </tr>
  );
}

export default async function SpeedTab({ period }: { period: Period }) {
  const days = Number.isFinite(period.from) ? Math.min(30, Math.ceil((Date.now() - period.from) / 86400_000)) : 30;
  const s = await syncSpeedStats(days);

  return (
    <div className="space-y-8">
      <Explain title="Why speed matters">
        After every upload we follow a few listings and note when each marketplace shows them, and when it takes down ones
        we removed. A marketplace that is slow to take a listing down keeps selling seats we no longer have, and those orders
        cannot be filled. Times count from our upload, over the last {days} days.
      </Explain>

      <StatStrip items={[
        { label: 'Listings followed', value: num(s.checks), note: 'New and removed ones, after each upload' },
        { label: 'SeatScouts picks up an upload', value: s.ingest.p50 == null ? '—' : `${minutesText(s.ingest.p50)}`, note: s.ingest.p90 != null ? `9 in 10 within ${minutesText(s.ingest.p90)}` : 'Typical time' },
        { label: 'A removed listing is gone', value: s.gone.p50 == null ? '—' : `${minutesText(s.gone.p50)}`, note: 'From SeatScouts, typical time' },
        { label: 'Marketplaces measured', value: num(s.markets.length) },
      ]} />

      <Section title="Each marketplace" intro="The dot is the typical time (half of listings are quicker); the line runs to the slow time (9 in 10 are quicker). Everything is on the same minutes scale, so slow marketplaces stand out." flush>
        {s.markets.length === 0 ? <p className="px-5 py-10 text-center text-sm text-slate-400">No results yet. Listings are followed after every upload, so the first results appear within the hour.</p> : (
          <div className="overflow-x-auto px-5 pb-4">
            <table className="w-full min-w-[40rem] text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-400">
                  <th scope="col" className="w-40 py-3 font-normal">Marketplace</th>
                  <th scope="col" className="py-3 font-normal"><span className="text-violet-700">Shows a new listing</span></th>
                  <th scope="col" className="py-3 font-normal"><span className="text-rose-600">Takes a listing down</span></th>
                  <th scope="col" className="w-32 py-3 font-normal" />
                </tr>
                <tr aria-hidden>
                  <th />
                  {[0, 1].map((k) => (
                    <th key={k} className="pb-1 pr-6 font-normal">
                      <div className="relative h-4 text-[10px] text-slate-400">
                        {TICKS.map((t) => <span key={t} className="absolute -translate-x-1/2 tabular-nums" style={{ left: at(t) }}>{t === SCALE_MAX ? `${t}m+` : `${t}m`}</span>)}
                      </div>
                    </th>
                  ))}
                  <th />
                </tr>
              </thead>
              <tbody>{s.markets.map((m) => <Row key={m.market} m={m} />)}</tbody>
            </table>
          </div>
        )}
      </Section>
    </div>
  );
}
