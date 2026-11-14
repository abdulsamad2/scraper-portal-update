import { CheckCircle2, AlertTriangle, XCircle, AlertCircle } from 'lucide-react';

import { currentHealth } from '@/lib/farmHealth.js';
import { alertConfig } from '@/lib/farmAlerts.js';
import { whatsAppStatus, refreshWhatsAppSettings } from '@/lib/whatsappClient.js';

import { ActionRow } from './Controls';
import { AutoRefresh } from './AutoRefresh';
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
  const health = await currentHealth();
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
    <div className="min-h-full" style={{ background: '#f7f8fa' }}>
      <div className="mx-auto max-w-4xl px-6 py-8 space-y-7">
        <AutoRefresh fast={!!connecting} />

        <Header pillLabel={pillLabel} status={status} at={health.at} />

        <Headroom
          status={status}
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
              hint: `by ${cap.scrapersWorking.toLocaleString()} scraper${cap.scrapersWorking === 1 ? '' : 's'}`,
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

        <Next status={status} fc={fc} staleNext={health.staleNext} why={health.why} />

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

function Header({ pillLabel, status, at }: { pillLabel: string; status: StatusKey; at: string }) {
  const { Icon, fg, tint, line } = STATUS[status];
  return (
    <header className="flex items-end justify-between gap-4 flex-wrap">
      <div>
        <h1 className="text-[26px] font-semibold tracking-tight" style={{ color: INK }}>
          Service coverage
        </h1>
        <p className="text-sm mt-1" style={{ color: MUTED }}>
          Last checked {new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.
          Refreshes every minute.
        </p>
      </div>
      <span
        className="inline-flex items-center gap-2 pl-2.5 pr-3.5 py-1.5 rounded-full text-sm font-semibold"
        style={{ color: fg, background: tint, boxShadow: `inset 0 0 0 1px ${line}` }}
      >
        <Icon className="w-4 h-4" aria-hidden />
        {pillLabel}
      </span>
    </header>
  );
}

/* ------------------------------ the reading ------------------------------ */

/**
 * Demand against capacity on one track.
 *
 * Filled portion is how much of what we can handle is actually being asked of us, so the
 * empty remainder IS the headroom — the thing an operator wants to see at a glance. When
 * demand exceeds capacity the track saturates and the shortfall is called out in words,
 * because a bar that is merely "full" cannot show by how much it overflowed.
 */
function Headroom({
  status, demand, capacity, message,
}: {
  status: StatusKey; demand: number; capacity: number; message: string;
}) {
  const { bar, fg, tint, line, Icon } = STATUS[status];
  const used = capacity > 0 ? Math.min(100, (demand / capacity) * 100) : 100;
  const over = demand > capacity;

  return (
    <section
      className="rounded-2xl bg-white p-7"
      style={{ boxShadow: `0 1px 2px rgba(16,20,24,.04), inset 0 0 0 1px ${HAIRLINE}` }}
      aria-label="Capacity headroom"
    >
      <div className="flex items-baseline gap-3 flex-wrap">
        <span
          className="text-[54px] leading-none font-semibold tabular-nums"
          style={{ color: INK, letterSpacing: '-0.03em' }}
        >
          {demand.toLocaleString()}
        </span>
        <span className="text-base" style={{ color: MUTED }}>
          events to keep updated — we can handle {capacity.toLocaleString()}
        </span>
      </div>

      <div className="mt-6">
        <div
          className="h-3 rounded-full overflow-hidden"
          style={{ background: '#eef0f4' }}
          role="img"
          aria-label={`${demand.toLocaleString()} events against capacity for ${capacity.toLocaleString()}`}
        >
          <div
            className="h-full rounded-full"
            style={{ width: `${Math.max(used, 1.5)}%`, background: bar }}
          />
        </div>

        <div className="flex justify-between gap-4 mt-2.5 text-[13px]" style={{ color: MUTED }}>
          <span>
            {over
              ? `${(demand - capacity).toLocaleString()} more events than we can handle`
              : `${Math.round(100 - used)}% of our capacity is still free`}
          </span>
          {!over && (
            <span className="text-right">
              could take {(capacity - demand).toLocaleString()} more events
            </span>
          )}
        </div>
      </div>

      {message && (
        <div
          className="mt-6 flex items-start gap-2.5 rounded-xl p-4"
          style={{ background: tint, boxShadow: `inset 0 0 0 1px ${line}` }}
        >
          <Icon className="w-[18px] h-[18px] shrink-0 mt-px" style={{ color: fg }} aria-hidden />
          <p className="text-sm leading-relaxed" style={{ color: '#2b3138' }}>{message}</p>
        </div>
      )}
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
  status, fc, staleNext, why,
}: {
  status: StatusKey; fc: Outlook; staleNext: string; why: string[];
}) {
  const hours = Array.from({ length: Math.floor(fc.horizonMin / 60) + 1 }, (_, h) => h);
  const color = STATUS[status].bar;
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

      <Chart
        title="Units we will have"
        points={fc.points} horizonMin={fc.horizonMin} color={color}
        likely="expected" worst="hold" mark={fc.needed} markLabel={`safe level ${fc.needed}`}
        summary={`Likely ${fc.points[0].expected} now and ${fc.settle} in ${Math.round(fc.horizonMin / 60)} hours; safe level ${fc.needed}.`}
      />
      <Chart
        title="Events that stop updating"
        points={fc.points} horizonMin={fc.horizonMin} color={fc.stalePeak > 0 ? STATUS.critical.bar : color}
        likely="staleExpected" worst="staleHold" ceiling={fc.events}
        summary={`Likely at most ${fc.stalePeak} of ${fc.events} events stop updating in the next ${Math.round(fc.horizonMin / 60)} hours.`}
      />

      <div className="flex justify-between mt-2 text-[12px] tabular-nums" style={{ color: MUTED }}>
        {hours.map((h) => <span key={h}>{h === 0 ? 'Now' : `in ${h}h`}</span>)}
      </div>

      <div className="flex flex-wrap gap-x-5 gap-y-1 mt-4 text-[13px]" style={{ color: MUTED }}>
        <Key color={color}>Likely, if workers carry on as they are</Key>
        <Key color={MUTED} dashed>Worst case, if every worker stopped now</Key>
      </div>
    </section>
  );
}

function Chart({
  title, points, horizonMin, color, likely, worst, mark, markLabel, ceiling, summary,
}: {
  title: string; points: Point[]; horizonMin: number; color: string;
  likely: keyof Point; worst: keyof Point;
  mark?: number; markLabel?: string; ceiling?: number; summary: string;
}) {
  const W = 600, H = 90;
  const top = Math.max(1, ceiling ?? 0, mark ?? 0, ...points.map((p) => Math.max(p[likely], p[worst]))) * 1.08;
  const x = (min: number) => (min / horizonMin) * W;
  const y = (v: number) => H - (v / top) * H;
  const path = (key: keyof Point) =>
    points.map((p, i) => `${i ? 'L' : 'M'}${x(p.min).toFixed(1)},${y(p[key]).toFixed(1)}`).join(' ');
  const peak = Math.max(...points.map((p) => Math.max(p[likely], p[worst])));

  return (
    <div className="mt-6">
      <div className="flex items-baseline justify-between text-[13px]" style={{ color: MUTED }}>
        <span className="font-medium" style={{ color: INK }}>{title}</span>
        <span className="tabular-nums">up to {Math.round(peak).toLocaleString()}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full mt-2 overflow-visible" role="img" aria-label={`${title}. ${summary}`}>
        <line x1={0} x2={W} y1={H} y2={H} stroke={HAIRLINE} strokeWidth={1} />
        {mark != null && (
          <>
            <line x1={0} x2={W} y1={y(mark)} y2={y(mark)} stroke={STATUS.critical.bar} strokeWidth={1.5} strokeDasharray="2 4" />
            <text x={W} y={y(mark) - 5} textAnchor="end" fontSize={11} fill={STATUS.critical.fg}>{markLabel}</text>
          </>
        )}
        <path d={path(worst)} fill="none" stroke={MUTED} strokeWidth={1.5} strokeDasharray="5 4" />
        <path d={path(likely)} fill="none" stroke={color} strokeWidth={2.5} strokeLinejoin="round" />
      </svg>
    </div>
  );
}

function Key({ color, dashed, children }: { color: string; dashed?: boolean; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span aria-hidden className="inline-block w-5" style={{ borderTop: `2px ${dashed ? 'dashed' : 'solid'} ${color}` }} />
      {children}
    </span>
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
                <td className="px-3 py-3.5 text-right tabular-nums" style={{ color: MUTED }}>{m.rate}</td>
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
