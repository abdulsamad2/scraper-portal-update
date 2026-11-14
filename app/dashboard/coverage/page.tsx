import { CheckCircle2, AlertTriangle, XCircle, AlertCircle } from 'lucide-react';

import { currentHealth, staleHistory } from '@/lib/farmHealth.js';
import { alertConfig } from '@/lib/farmAlerts.js';
import { whatsAppStatus, refreshWhatsAppSettings } from '@/lib/whatsappClient.js';

import { ActionRow } from './Controls';
import { AutoRefresh } from './AutoRefresh';
import { ForecastChart } from './ForecastChart';
import { AlertSettingsForm } from './AlertSettingsForm';
import {
  checkNowAction, previewCleanupAction, cleanupAction, testAlertAction,
  connectWhatsAppAction, pauseWhatsAppAction, disconnectWhatsAppAction,
  clearAlertSettingsAction,
} from './actions';

// Read on every request — a capacity dashboard showing cached numbers is worse than none.
export const dynamic = 'force-dynamic';

/**
 * Read straight from MongoDB rather than from whichever worker happens to be reporting, so
 * it still answers when the machine that would have reported is the one that died.
 *
 * The page is built as an instrument panel: one reading carries the answer and everything
 * else stays quiet. The reading is HEADROOM — demand plotted against capacity on a single
 * track — because "how much room is left" is the actual question, and two separate stat
 * numbers cannot express a relationship. A coverage percentage was worse than useless here:
 * it sits pinned at 100% until the instant it isn't.
 *
 * Vocabulary is deliberately generic — capacity units, workers, coverage. Anyone opening
 * this page should learn how much headroom the service has and nothing about how it is
 * obtained. Internal names (jars, machines, leases, minting) stay in lib/ where they match
 * the database, and are translated only at this boundary.
 */

// Status roles always ship with an icon AND a word, so state never rests on colour alone.
const STATUS = {
  good:     { fg: '#0b7a0b', bar: '#0ca30c', tint: '#eef7ee', line: '#c9e5c9', Icon: CheckCircle2 },
  warning:  { fg: '#8a6100', bar: '#fab219', tint: '#fdf6e6', line: '#f0dfae', Icon: AlertCircle },
  serious:  { fg: '#a1481f', bar: '#ec835a', tint: '#fdf1eb', line: '#f2cdba', Icon: AlertTriangle },
  critical: { fg: '#a82c2c', bar: '#d03b3b', tint: '#fdefef', line: '#f0c4c4', Icon: XCircle },
} as const;

type StatusKey = keyof typeof STATUS;

const INK = '#101418';
const MUTED = '#5e6a78';
const HAIRLINE = '#e3e7ed';

interface Machine {
  machineId: string; jars: number; healthy: number; free: number;
  newestMintedAt: string | null; idleMinutes: number | null; minting: boolean; idle: boolean;
  behind: boolean; rate: number;
}

interface Point { min: number; hold: number; expected: number; staleHold: number; staleExpected: number }
interface Outlook {
  outlook: 'short' | 'falling' | 'depends' | 'secure';
  runwayMin: number | null; shortInMin: number | null; horizonMin: number; needed: number;
  events: number; mintRate: number; lifeMin: number; retiredLastHour: number; settle: number;
  staleInMin: number | null; staleIfStopMin: number | null; staleBelow: number;
  stalePeak: number; points: Point[];
}

export default async function CoveragePage() {
  const [health, history] = await Promise.all([currentHealth(), staleHistory(10).catch(() => [])]);
  // Warm the settings cache BEFORE reading status/config — both are synchronous and would
  // otherwise report the environment defaults on the first render after an edit.
  const settings = await refreshWhatsAppSettings();
  const alerts = alertConfig();
  const wa = whatsAppStatus();
  const cap = health.capacity;
  const pool = health.pool;

  const activeEvents: number = cap.activeEvents;
  const canCover: number = cap.eventsSupported;
  const have: number = cap.jarsAvailable;
  const needed: number = cap.jarsNeeded;
  // Extra is counted above need PLUS the reserve we always keep, so 0 means "safe, just".
  const reserve: number = cap.reserve;
  const surplus: number = have - cap.jarsTarget;
  const inUse: number = cap.jarsInUse;

  const fc = health.forecast as Outlook;
  const staleAlarm = health.stale.staleCount >= settings.staleEventCount;

  // Outcome first, then what is coming, then margin. Events not updating is the failure
  // this page exists to catch, so it outranks any amount of spare capacity.
  const status: StatusKey =
    cap.state === 'short' || staleAlarm || fc.staleInMin === 0 ? 'critical'
    : fc.outlook === 'falling' || fc.staleInMin != null || cap.state === 'exact' ? 'serious'
    : cap.state === 'thin' || (fc.outlook === 'depends' && fc.settle - fc.needed <= cap.config.surplusThinAt) ? 'warning'
    : 'good';

  const pillLabel =
    status === 'critical' ? 'Action needed'
    : fc.outlook === 'falling' || fc.staleInMin != null ? 'Trouble ahead'
    : status === 'serious' ? 'No room to spare'
    : status === 'warning' ? 'Running tight'
    : 'All good';

  const machines: Machine[] = pool.machines ?? [];
  const offline = machines.filter((m) => !m.minting);
  const connecting = wa.enabled && ['starting', 'qr', 'authenticated'].includes(wa.state);

  return (
    // `relative` keeps hidden screen-reader text (position: absolute) inside this scrolling
    // area; without it that text stretches the whole window, which then scrolls as well.
    <div className="relative min-h-full" style={{ background: '#f7f8fa' }}>
      <div className="mx-auto max-w-4xl px-6 py-8 space-y-7">
        <AutoRefresh fast={!!connecting} />

        <Header at={health.at} />

        <Headroom
          status={status}
          label={pillLabel}
          demand={activeEvents}
          capacity={canCover}
          message={health.next}
        />

        <Figures
          items={[
            { label: 'We have', value: have.toLocaleString(), hint: 'working units' },
            {
              label: 'We need',
              value: cap.jarsTarget.toLocaleString(),
              hint: `${needed} for ${activeEvents.toLocaleString()} events + ${reserve} kept in reserve`,
            },
            {
              label: surplus < 0 ? 'Missing' : 'Extra',
              value: Math.abs(surplus).toLocaleString(),
              hint: surplus >= 0 ? 'above the safe level' : have >= needed ? 'eating into the reserve' : 'more needed',
              tone: STATUS[status].fg,
            },
            {
              label: 'Being used',
              value: `${inUse.toLocaleString()} of ${have.toLocaleString()}`,
              hint: `by ${cap.scrapersWorking.toLocaleString()} bot${cap.scrapersWorking === 1 ? '' : 's'}`,
            },
            {
              label: 'Lasts for',
              value: fc.staleIfStopMin == null ? `${Math.round(fc.horizonMin / 60)}h+` : shortSpan(fc.staleIfStopMin),
              hint: 'if every worker stopped now',
            },
            {
              label: 'Trouble below',
              value: fc.staleBelow.toLocaleString(),
              hint: 'units — events stop updating',
            },
            {
              label: 'Each event updates',
              value: health.refreshEveryMin == null ? '—' : `${health.refreshEveryMin} min`,
              hint: `goal: every ${health.refreshTargetMin} min`,
              tone: (health.refreshEveryMin ?? 0) > health.refreshTargetMin * 1.2 ? STATUS.warning.fg : undefined,
            },
            {
              label: 'Not updating',
              value: health.stale.staleCount.toLocaleString(),
              hint: `silent for ${health.stale.afterMinutes}+ min`,
              tone: staleAlarm ? STATUS.critical.fg : undefined,
            },
          ]}
        />

        <Next fc={fc} staleNext={health.staleNext} why={health.why} at={health.at} />

        {health.stale.staleCount > 0 && (
          <Note status={staleAlarm ? 'critical' : 'warning'}>
            {health.stale.staleCount.toLocaleString()} event
            {health.stale.staleCount === 1 ? ' has' : 's have'} not updated in the last{' '}
            {health.stale.afterMinutes} minutes
            {health.stale.oldest.length > 0 && (
              <> — longest waiting is {health.stale.oldest[0].name}
                {health.stale.oldest[0].minutesAgo != null && ` at ${health.stale.oldest[0].minutesAgo} minutes`}</>
            )}. {health.stale.reason}
          </Note>
        )}

        <StaleHistory rows={history} limit={settings.staleEventCount} minutes={health.stale.afterMinutes} />

        <Bots bots={pool.bots ?? []} idle={cap.jarsFree} />

        <Workers machines={machines} offlineCount={offline.length} staleMinutes={cap.config.machineStaleMinutes} />

        <Panel
          title="Alerts"
          subtitle={
            alerts.whatsappReady
              ? `A WhatsApp message when something needs attention, and once more when it clears. Never more often than every ${alerts.repeatMinutes} minutes.`
              : 'A WhatsApp message when something needs attention, and once more when it clears.'
          }
        >
          <AlertSettingsForm
            enabled={settings.enabled}
            recipients={settings.recipients ?? []}
            senderNumber={settings.senderNumber ?? ''}
            repeatMinutes={settings.repeatMinutes}
            minSpareUnits={settings.minSpareUnits}
            staleEventCount={settings.staleEventCount}
            staleEventMinutes={settings.staleEventMinutes}
            source={settings.source}
          />

          <hr className="my-6" style={{ borderColor: HAIRLINE }} />

          <Connection wa={wa} />

          <SendingLimits safety={wa.safety} />

          <ActionRow
            buttons={[
              ...(wa.state !== 'ready'
                ? [{
                    key: 'connect',
                    label: wa.needsReconnect && wa.state !== 'stopped'
                      ? 'Reconnect WhatsApp'
                      : 'Connect WhatsApp',
                    tone: 'primary' as const,
                    run: connectWhatsAppAction,
                  }]
                : []),
              { key: 'test', label: 'Send test message', tone: 'quiet' as const, run: testAlertAction },
              ...(wa.state === 'ready'
                ? [
                    { key: 'pause', label: 'Pause sending', tone: 'quiet' as const, run: pauseWhatsAppAction },
                    {
                      key: 'disconnect', label: 'Disconnect WhatsApp', tone: 'caution' as const,
                      run: disconnectWhatsAppAction,
                      confirm: 'Disconnect this phone? You will need to scan a new QR code to reconnect.',
                    },
                  ]
                : []),
              ...((settings.recipients?.length || settings.senderNumber)
                ? [{
                    key: 'clear',
                    label: 'Remove all numbers',
                    tone: 'caution' as const,
                    run: clearAlertSettingsAction,
                    confirm:
                      'Remove the sending number and every recipient, and switch alerts off? '
                      + 'Your warning levels are kept.',
                  }]
                : []),
            ]}
          />
        </Panel>

        <Panel title="Maintenance" subtitle="Re-check now, or clear out capacity units that have already expired. Units still in use are never removed.">
          <ActionRow
            buttons={[
              { key: 'check', label: 'Check now', tone: 'primary', run: checkNowAction },
              { key: 'preview', label: 'Preview clear-out', tone: 'quiet', run: previewCleanupAction },
              {
                key: 'cleanup', label: 'Clear out expired units', tone: 'caution',
                run: cleanupAction,
                confirm: 'Permanently remove capacity units that have already expired? Units still in use are not affected.',
              },
            ]}
          />
        </Panel>
      </div>
    </div>
  );
}

/* ------------------------------ header ------------------------------ */

function Header({ at }: { at: string }) {
  return (
    <header>
      <h1 className="text-[26px] font-semibold tracking-tight" style={{ color: INK }}>
        Service coverage
      </h1>
      <p className="text-sm mt-1" style={{ color: MUTED }}>
        Last checked {new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.
        Refreshes every minute.
      </p>
    </header>
  );
}

/* ------------------------------ the reading ------------------------------ */

/**
 * The answer first: one status, in a word and a sentence, large enough to read from across
 * the room. Under it, demand against capacity on one track — the empty part of the bar is
 * the room we have left.
 */
function Headroom({
  status, label, demand, capacity, message,
}: {
  status: StatusKey; label: string; demand: number; capacity: number; message: string;
}) {
  const { bar, fg, tint, line, Icon } = STATUS[status];
  const used = capacity > 0 ? Math.min(100, (demand / capacity) * 100) : 100;
  const over = demand > capacity;

  return (
    <section
      className="rounded-2xl bg-white overflow-hidden"
      style={{ boxShadow: '0 1px 2px rgba(16,20,24,.04)', border: `1px solid ${line}` }}
      aria-label="Status"
    >
      <div
        className="flex items-start gap-4 p-6 sm:p-7"
        style={{ background: `linear-gradient(180deg, ${tint} 0%, #ffffff 100%)` }}
      >
        <span
          className="grid place-items-center shrink-0 rounded-full w-14 h-14"
          style={{ background: '#fff', boxShadow: `inset 0 0 0 2px ${bar}, 0 0 0 6px ${tint}` }}
        >
          <Icon className="w-7 h-7" style={{ color: fg }} aria-hidden />
        </span>
        <div className="min-w-0">
          <h2 className="text-[26px] leading-tight font-semibold tracking-tight" style={{ color: fg }}>
            {label}
          </h2>
          <p className="text-[15px] mt-1.5 leading-relaxed max-w-prose" style={{ color: '#2b3138' }}>{message}</p>
        </div>
      </div>

      <div className="px-6 sm:px-7 pb-6 sm:pb-7">
        <div className="flex items-baseline gap-2.5 flex-wrap">
          <span className="text-[34px] leading-none font-semibold tabular-nums" style={{ color: INK, letterSpacing: '-0.02em' }}>
            {demand.toLocaleString()}
          </span>
          <span className="text-sm" style={{ color: MUTED }}>
            events to keep updated — we can handle {capacity.toLocaleString()}
          </span>
        </div>

        <div
          className="h-2.5 rounded-full overflow-hidden mt-4"
          style={{ background: '#eef0f4' }}
          role="img"
          aria-label={`${demand.toLocaleString()} events against capacity for ${capacity.toLocaleString()}`}
        >
          <div className="h-full rounded-full" style={{ width: `${Math.max(used, 1.5)}%`, background: bar }} />
        </div>

        <div className="flex justify-between gap-4 mt-2 text-[13px]" style={{ color: MUTED }}>
          <span>
            {over
              ? `${(demand - capacity).toLocaleString()} more events than we can handle`
              : `${Math.round(100 - used)}% of our capacity is still free`}
          </span>
          {!over && <span className="text-right">could take {(capacity - demand).toLocaleString()} more events</span>}
        </div>
      </div>
    </section>
  );
}

/* ------------------------------ what happens next ------------------------------ */

/**
 * The next few hours, as two pictures on one time axis: how many units we will have, and
 * how many events stop updating as a result. Each shows the likely course (workers carry
 * on as they are) against the worst case (every worker stops now), because one is a
 * forecast and the other is a fact read off each unit's expiry.
 */
function Next({
  fc, staleNext, why, at,
}: {
  fc: Outlook; staleNext: string; why: string[]; at: string;
}) {
  return (
    <section
      className="rounded-2xl bg-white p-6"
      style={{ boxShadow: `0 1px 2px rgba(16,20,24,.04), inset 0 0 0 1px ${HAIRLINE}` }}
    >
      <h2 className="text-[15px] font-semibold" style={{ color: INK }}>What happens next</h2>
      <p className="text-sm mt-1.5 leading-relaxed max-w-prose" style={{ color: '#2b3138' }}>{staleNext}</p>

      {why.length > 0 && (
        <ul className="mt-3 space-y-1.5 text-[13px] leading-relaxed" style={{ color: MUTED }}>
          {why.map((w) => (
            <li key={w} className="flex gap-2"><span aria-hidden>•</span><span>{w}</span></li>
          ))}
        </ul>
      )}

      <ForecastChart
        title="Units we will have"
        unit="units"
        horizonMin={fc.horizonMin}
        at={at}
        points={fc.points.map((p) => ({ min: p.min, likely: p.expected, worst: p.hold }))}
        limit={fc.needed}
        limitLabel={`Safe level ${fc.needed}`}
      />
      <ForecastChart
        title="Events that stop updating"
        unit="events"
        horizonMin={fc.horizonMin}
        at={at}
        lowerIsBetter
        points={fc.points.map((p) => ({ min: p.min, likely: p.staleExpected, worst: p.staleHold }))}
      />
    </section>
  );
}

/* ------------------------------ record of stale periods ------------------------------ */

interface StaleRow {
  id: string; startedAt: string; endedAt: string | null; minutes: number;
  peak: number; events: number; reason: string; why: string[];
}

function StaleHistory({ rows, limit, minutes }: { rows: StaleRow[]; limit: number; minutes: number }) {
  const day = (iso: string) =>
    new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  return (
    <section
      className="rounded-2xl bg-white p-6"
      style={{ boxShadow: `0 1px 2px rgba(16,20,24,.04), inset 0 0 0 1px ${HAIRLINE}` }}
    >
      <h2 className="text-[15px] font-semibold" style={{ color: INK }}>When events stopped updating</h2>
      <p className="text-[13px] mt-1 leading-relaxed" style={{ color: MUTED }}>
        A record is kept every time {limit} or more events go {minutes} minutes without an update, with the cause seen at that moment.
      </p>

      {rows.length === 0 ? (
        <p className="mt-5 text-sm" style={{ color: MUTED }}>Nothing recorded yet. That is good news.</p>
      ) : (
        <ol className="mt-5 space-y-4">
          {rows.map((r) => {
            const open = !r.endedAt;
            const { Icon, fg } = STATUS[open ? 'critical' : 'good'];
            return (
              <li key={r.id} className="flex gap-3">
                <Icon className="w-[18px] h-[18px] shrink-0 mt-0.5" style={{ color: fg }} aria-hidden />
                <div className="min-w-0 text-sm leading-relaxed">
                  <div style={{ color: INK }}>
                    <span className="font-semibold">{day(r.startedAt)}</span>
                    {' — '}
                    {open ? `still going, ${shortSpan(r.minutes)} so far` : `lasted ${shortSpan(r.minutes)}`}
                    {', '}
                    <span className="tabular-nums">{r.peak.toLocaleString()}</span> of {r.events.toLocaleString()} events at the worst point
                  </div>
                  <div style={{ color: MUTED }}>{[r.reason, ...r.why].filter(Boolean).join(' ')}</div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

/* ------------------------------ bots ------------------------------ */

/** The scrapers at work right now, read off the units they are holding. */
function Bots({ bots, idle }: { bots: { id: string; units: number }[]; idle: number }) {
  return (
    <section
      className="rounded-2xl bg-white p-6"
      style={{ boxShadow: `0 1px 2px rgba(16,20,24,.04), inset 0 0 0 1px ${HAIRLINE}` }}
    >
      <div className="flex items-baseline justify-between gap-3 flex-wrap">
        <h2 className="text-[15px] font-semibold" style={{ color: INK }}>Bots (the scrapers that update events)</h2>
        <p className="text-[13px]" style={{ color: MUTED }}>
          <span className="font-semibold tabular-nums" style={{ color: INK }}>{bots.length}</span> active now
          {idle > 0 ? ` · ${idle} unit${idle === 1 ? '' : 's'} waiting for a bot` : ' · every unit taken'}
        </p>
      </div>

      {bots.length === 0 ? (
        <p className="mt-4 text-sm" style={{ color: STATUS.critical.fg }}>
          No bot is holding a unit, so nothing is being updated. Check that the scrapers are running.
        </p>
      ) : (
        <ul className="mt-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
          {bots.map((b) => (
            <li
              key={b.id}
              className="flex items-center gap-2 rounded-lg px-3 py-2 text-[13px]"
              style={{ background: '#f7f8fa', boxShadow: `inset 0 0 0 1px ${HAIRLINE}` }}
            >
              <span aria-hidden className="w-2 h-2 rounded-full shrink-0" style={{ background: STATUS.good.bar }} />
              <span className="truncate font-medium" style={{ color: INK }}>{botName(b.id)}</span>
              <span className="ml-auto tabular-nums shrink-0" style={{ color: MUTED }}>
                {b.units} unit{b.units === 1 ? '' : 's'}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-[12px] mt-3" style={{ color: MUTED }}>
        A bot only appears while it holds a unit. One that is running but has none cannot be seen from here.
      </p>
    </section>
  );
}

/* ------------------------------ figures ------------------------------ */

/**
 * The numbers behind the headline, each with a few words saying what it means.
 * One hairline-divided strip, not eight cards: these are readings off one instrument.
 */
function Figures({
  items,
}: {
  items: { label: string; value: string; hint: string; tone?: string }[];
}) {
  return (
    <section
      className="rounded-2xl overflow-hidden grid grid-cols-2 sm:grid-cols-4 gap-px"
      style={{ background: HAIRLINE, boxShadow: `0 1px 2px rgba(16,20,24,.04), inset 0 0 0 1px ${HAIRLINE}` }}
      aria-label="The numbers"
    >
      {items.map((it) => (
        <div key={it.label} className="bg-white px-4 py-4">
          <div className="text-[13px] leading-snug" style={{ color: MUTED }}>{it.label}</div>
          <div
            className="text-[22px] font-semibold mt-1 tabular-nums"
            style={{ color: it.tone ?? INK, letterSpacing: '-0.02em' }}
          >
            {it.value}
          </div>
          <div className="text-[12px] mt-0.5 leading-snug" style={{ color: MUTED }}>{it.hint}</div>
        </div>
      ))}
    </section>
  );
}

/* ------------------------------ workers ------------------------------ */

function Workers({
  machines, offlineCount, staleMinutes,
}: {
  machines: Machine[]; offlineCount: number; staleMinutes: number;
}) {
  return (
    <section
      className="rounded-2xl bg-white overflow-hidden"
      style={{ boxShadow: `0 1px 2px rgba(16,20,24,.04), inset 0 0 0 1px ${HAIRLINE}` }}
    >
      <div className="px-6 pt-5 pb-4 flex items-baseline justify-between gap-3 flex-wrap">
        <h2 className="text-[15px] font-semibold" style={{ color: INK }}>Workers (the machines that make units)</h2>
        <p className="text-[13px]" style={{ color: MUTED }}>
          {offlineCount === 0
            ? `All ${machines.length} running`
            : `${offlineCount} of ${machines.length} stopped`}
          {' '}— a worker rests when all its units are good; otherwise {staleMinutes} quiet minutes counts as stopped
        </p>
      </div>

      <table className="w-full text-sm">
        <caption className="sr-only">Workers providing capacity, and whether each is online</caption>
        <thead>
          <tr style={{ color: MUTED, borderTop: `1px solid ${HAIRLINE}`, borderBottom: `1px solid ${HAIRLINE}` }}>
            <th scope="col" className="text-left font-medium px-6 py-2.5 text-[13px]">Worker</th>
            <th scope="col" className="text-right font-medium px-3 py-2.5 text-[13px]">Units</th>
            <th scope="col" className="text-right font-medium px-3 py-2.5 text-[13px]">Can make / hour</th>
            <th scope="col" className="text-right font-medium px-3 py-2.5 text-[13px]">Last made one</th>
            <th scope="col" className="text-right font-medium px-6 py-2.5 text-[13px]">Status</th>
          </tr>
        </thead>
        <tbody>
          {machines.map((m, i) => {
            const st: StatusKey = !m.minting ? 'critical' : m.behind ? 'warning' : 'good';
            const label = !m.minting ? 'Stopped' : m.behind ? 'Falling behind' : m.idle ? 'Resting, all full' : 'Working';
            const { Icon, fg } = STATUS[st];
            return (
              <tr key={m.machineId} style={{ borderTop: i === 0 ? undefined : `1px solid ${HAIRLINE}` }}>
                <th scope="row" className="text-left font-medium px-6 py-3.5" style={{ color: INK }}>
                  {friendlyName(m.machineId)}
                </th>
                <td className="px-3 py-3.5 text-right tabular-nums font-semibold" style={{ color: INK }}>{m.healthy}</td>
                <td className="px-3 py-3.5 text-right tabular-nums" style={{ color: MUTED }}>{m.minting ? m.rate : '—'}</td>
                <td className="px-3 py-3.5 text-right tabular-nums" style={{ color: MUTED }}>
                  {m.idleMinutes == null ? 'Never' : friendlyAgo(m.idleMinutes)}
                </td>
                <td className="px-6 py-3.5">
                  <span className="flex items-center justify-end gap-1.5 font-medium" style={{ color: fg }}>
                    <Icon className="w-4 h-4 shrink-0" aria-hidden />
                    {label}
                  </span>
                </td>
              </tr>
            );
          })}
          {!machines.length && (
            <tr>
              <td colSpan={5} className="px-6 py-12 text-center" style={{ color: MUTED }}>
                No workers have reported in yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </section>
  );
}

/* ------------------------------ shells ------------------------------ */

function Panel({
  title, subtitle, icon, children,
}: {
  title: string; subtitle?: string; icon?: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <section
      className="rounded-2xl bg-white p-6"
      style={{ boxShadow: `0 1px 2px rgba(16,20,24,.04), inset 0 0 0 1px ${HAIRLINE}` }}
    >
      <div className="mb-5">
        <h2 className="text-[15px] font-semibold flex items-center gap-2" style={{ color: INK }}>
          {icon}{title}
        </h2>
        {subtitle && (
          <p className="text-[13px] mt-1 max-w-prose leading-relaxed" style={{ color: MUTED }}>
            {subtitle}
          </p>
        )}
      </div>
      <div className="space-y-5">{children}</div>
    </section>
  );
}

function Note({ status, children }: { status: StatusKey; children: React.ReactNode }) {
  const { Icon, fg, tint, line } = STATUS[status];
  return (
    <div
      className="rounded-xl p-4 flex items-start gap-2.5"
      style={{ background: tint, boxShadow: `inset 0 0 0 1px ${line}` }}
    >
      <Icon className="w-[18px] h-[18px] shrink-0 mt-px" style={{ color: fg }} aria-hidden />
      <p className="text-sm leading-relaxed" style={{ color: '#2b3138' }}>{children}</p>
    </div>
  );
}

function Callout({
  status, title, children,
}: {
  status: StatusKey; title: string; children: React.ReactNode;
}) {
  const { Icon, fg, tint, line } = STATUS[status];
  return (
    <div
      className="rounded-xl p-4 flex items-start gap-3"
      style={{ background: tint, boxShadow: `inset 0 0 0 1px ${line}` }}
    >
      <Icon className="w-[18px] h-[18px] shrink-0 mt-0.5" style={{ color: fg }} aria-hidden />
      <div className="min-w-0">
        <div className="text-sm font-semibold" style={{ color: fg }}>{title}</div>
        <p className="text-sm mt-0.5 leading-relaxed" style={{ color: '#2b3138' }}>{children}</p>
      </div>
    </div>
  );
}

/* ------------------------------ connection ------------------------------ */

type WaStatus = ReturnType<typeof whatsAppStatus>;

function Connection({ wa }: { wa: WaStatus }) {
  if (wa.state === 'ready' && wa.senderMismatch) {
    return (
      <Callout status="warning" title="Connected to a different phone">
        Messages will be sent from {wa.linkedNumberMasked}, but the sending number is set to{' '}
        {wa.expectedSenderMasked}. Either update the sending number above, or disconnect and
        scan again with the right phone.
      </Callout>
    );
  }
  if (wa.state === 'ready') {
    return (
      <Callout status="good" title={`Connected${wa.me ? ` as ${wa.me}` : ''}`}>
        {wa.recipientCount > 0
          ? `Alerts go to ${wa.recipientCount} number${wa.recipientCount === 1 ? '' : 's'}: ${wa.configuredTo}.`
          : 'No recipients yet — add at least one number above.'}{' '}
        Send a test message to make sure it arrives.
      </Callout>
    );
  }
  if (wa.state === 'qr' && wa.qrDataUrl) {
    return (
      <div className="rounded-xl p-5" style={{ background: '#eff5ff', boxShadow: 'inset 0 0 0 1px #c7dcfb' }}>
        <h3 className="text-sm font-semibold" style={{ color: '#1c3f70' }}>Scan to connect</h3>
        <div className="mt-4 flex flex-wrap items-start gap-6">
          {/* eslint-disable-next-line @next/next/no-img-element -- inline data image, nothing to optimise */}
          <img
            src={wa.qrDataUrl}
            alt="QR code for connecting WhatsApp"
            width={182}
            height={182}
            className="rounded-lg bg-white p-2.5"
            style={{ boxShadow: 'inset 0 0 0 1px #c7dcfb' }}
          />
          <ol className="text-sm space-y-2 list-decimal ml-4 max-w-xs leading-relaxed" style={{ color: '#2b3138' }}>
            <li>Open WhatsApp on the sending phone.</li>
            <li>Go to Settings, then Linked devices.</li>
            <li>Tap Link a device and point the camera here.</li>
            <li>This page updates itself once connected.</li>
          </ol>
        </div>
      </div>
    );
  }
  if (wa.state === 'starting') {
    return (
      <Callout status="warning" title="Starting up">
        This takes about half a minute. The code appears here on its own.
      </Callout>
    );
  }
  if (wa.state === 'disconnected') {
    return (
      <Callout status="critical" title="Disconnected — nothing is being sent">
        The link to the sending phone dropped, so nobody will be told if something goes wrong.
        Reconnect below and scan the code again.{wa.lastError ? ` ${wa.lastError}` : ''}
      </Callout>
    );
  }
  if (wa.state === 'auth_failure') {
    return (
      <Callout status="critical" title="Login rejected — nothing is being sent">
        The saved connection was refused, usually because it was unlinked from the phone.
        Reconnect below to scan a fresh code.
      </Callout>
    );
  }
  if (wa.state === 'unavailable') {
    return (
      <Callout status="critical" title="WhatsApp could not start">
        Alerts cannot be sent until this is fixed.{wa.lastError ? ` ${wa.lastError}` : ''}
      </Callout>
    );
  }
  if (!wa.enabled) {
    return (
      <Callout status="warning" title="Alerts are switched off">
        Nobody will be told if something goes wrong. Add a number above, tick Send me alerts,
        and save.
      </Callout>
    );
  }
  return (
    <Callout status="warning" title="Not connected">
      Alerts cannot be delivered yet. Connect below to get a code to scan.
    </Callout>
  );
}

function SendingLimits({ safety }: { safety: WaStatus['safety'] }) {
  return (
    <div className="rounded-xl px-4 py-3.5" style={{ background: '#f7f8fa', boxShadow: `inset 0 0 0 1px ${HAIRLINE}` }}>
      <div className="flex items-baseline justify-between gap-3 flex-wrap">
        <span className="text-[13px] font-medium" style={{ color: INK }}>Sending limits</span>
        <span className="text-[13px] tabular-nums" style={{ color: MUTED }}>
          {safety.lastHour} of {safety.maxPerHour} this hour, {safety.lastDay} of {safety.maxPerDay} today
        </span>
      </div>
      <p className="text-[13px] mt-1.5 leading-relaxed" style={{ color: MUTED }}>
        Messages are spaced a few seconds apart and capped, so a fault that keeps re-triggering
        cannot flood the number and get it blocked.
      </p>
      {safety.blocked && (
        <p className="text-[13px] mt-2 font-medium" style={{ color: STATUS.warning.fg }}>
          Holding off — {safety.blocked}
        </p>
      )}
    </div>
  );
}

/* ------------------------------ wording helpers ------------------------------ */

/** Worker ids look like "DESKTOP7RLCC-42ba02" — show the readable half, drop the hash. */
function friendlyName(id: string) {
  const base = id.split('-')[0] || id;
  return base.replace(/^DESKTOP/i, 'Desktop ').trim();
}

/** Bot ids look like "m:1926330" (machine : process) — "m" is the unnamed default. */
function botName(id: string) {
  const [machine, pid] = id.split(':');
  return machine && machine !== 'm' ? `${machine} · ${pid}` : `Bot ${pid ?? id}`;
}

function shortSpan(minutes: number) {
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)}h${minutes % 60 ? ` ${minutes % 60}m` : ''}`;
}

function friendlyAgo(minutes: number) {
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  const days = Math.round(hours / 24);
  return `${days} ${days === 1 ? 'day' : 'days'} ago`;
}
