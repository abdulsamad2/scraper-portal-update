'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import moment from 'moment';
import { Download, Upload, Settings, Clock, Trash2, AlertTriangle, Play, Square, RefreshCw, Eye, Zap, Shield, ChevronDown, CheckCircle2, XCircle, Timer, Layers, StickyNote, X, Target } from 'lucide-react';
import { deleteStaleInventory } from '../../../actions/seatActions';
import CsvRunStats from './CsvRunStats';
import {
  parseNotes, includesNote, buildCsvNoteRules, applyCsvNoteRules, defaultInternalNotes,
  DEFAULT_INTERNAL_NOTES, TEAM_INTERNAL_NOTES, GO_NOTE, MAX_CSV_NOTES, MAX_CSV_NOTE_LEN,
} from '../../../lib/csvNotes';
import { getTeamNoteMatches } from '../../../actions/csvActions';
import GoRuleSection from './GoRuleSection';
import { DEFAULT_GO_RULE, type GoGroup } from '../../../lib/goRule';

// Simple toast notification function
const showMessage = (text: string, type: 'success' | 'error' | 'info' = 'info') => {
  const toast = document.createElement('div');
  toast.className = `fixed top-4 right-4 px-5 py-3 rounded-xl text-sm font-medium z-50 shadow-lg border backdrop-blur-sm transition-all ${
    type === 'success' ? 'bg-green-50 text-green-800 border-green-200' :
    type === 'error' ? 'bg-red-50 text-red-800 border-red-200' : 'bg-blue-50 text-blue-800 border-blue-200'
  }`;
  toast.textContent = text;
  document.body.appendChild(toast);
  setTimeout(() => {
    if (toast.parentNode) document.body.removeChild(toast);
  }, 3000);
};

interface ExportSettings {
  uploadToSync: boolean;
  scheduleRateMinutes: number;
  isScheduled: boolean;
  eventUpdateFilterMinutes: number;
  lowSeatAutoStop: boolean;
  lowSeatThreshold: number;
  minSeatFilter: number;
  minSeatFilterMode: 'row' | 'section';
  dominatedListingsEnabled: boolean;
  goQuietNote: boolean;
  goRule: GoGroup;
  csvNotesAdd: string[];
  csvNotesRemove: string[];
}

const NOTE_LIST_KEY = { add: 'csvNotesAdd', remove: 'csvNotesRemove' } as const;
type NoteRule = keyof typeof NOTE_LIST_KEY;
const NOTE_RULE_LABEL: Record<NoteRule, string> = { add: 'Add', remove: 'Remove' };

const noteRuleOf = (s: ExportSettings, note: string): NoteRule | null =>
  (Object.keys(NOTE_LIST_KEY) as NoteRule[]).find(r => includesNote(s[NOTE_LIST_KEY[r]], note)) ?? null;

/** Puts `notes` under `rule` (or no rule) — a note carries one rule at most, so it leaves the other list. */
const withNoteRule = (s: ExportSettings, notes: string[], rule: NoteRule | null): ExportSettings => {
  const next = { ...s };
  for (const r of Object.keys(NOTE_LIST_KEY) as NoteRule[]) {
    const key = NOTE_LIST_KEY[r];
    next[key] = r === rule
      ? [...s[key], ...notes.filter(n => !includesNote(s[key], n))].slice(0, MAX_CSV_NOTES)
      : s[key].filter(n => !includesNote(notes, n));
  }
  return next;
};

const noteListsKey = (s: Pick<ExportSettings, 'csvNotesAdd' | 'csvNotesRemove'>) =>
  JSON.stringify([s.csvNotesAdd, s.csvNotesRemove]);

const NoteListEditor: React.FC<{
  rule: NoteRule;
  label: string;
  hint: string;
  notes: string[];
  color: 'emerald' | 'slate';
  ruleOf: (note: string) => NoteRule | null;
  onAdd: (notes: string[]) => void;
  onRemove: (note: string) => void;
}> = ({ rule, label, hint, notes, color, ruleOf, onAdd, onRemove }) => {
  const [draft, setDraft] = useState('');
  const [notice, setNotice] = useState('');
  const id = `csvNotes-${rule}`;
  const full = notes.length >= MAX_CSV_NOTES;
  const chip = {
    emerald: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    slate: 'bg-slate-100 text-slate-700 border-slate-200',
  }[color];
  const commit = () => {
    const next = parseNotes(draft).filter(n => !includesNote(notes, n));
    setDraft('');
    if (next.length === 0) return;
    const room = MAX_CSV_NOTES - notes.length;
    const moved = next.slice(0, room).filter(n => ruleOf(n) !== null);
    setNotice([
      moved.length > 0 ? `Moved ${moved.map(n => `${n} from ${NOTE_RULE_LABEL[ruleOf(n)!]}`).join(', ')}.` : '',
      next.length > room ? `Limit is ${MAX_CSV_NOTES} notes; ${next.length - room} not added.` : '',
    ].filter(Boolean).join(' '));
    if (room > 0) onAdd(next.slice(0, room));
  };
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-slate-800 mb-1">{label}</label>
      <div className="flex gap-1.5">
        <input id={id} aria-describedby={`${id}-hint`} value={draft} onChange={(e) => { setDraft(e.target.value); setNotice(''); }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); commit(); }
            else if (e.key === 'Backspace' && draft === '' && notes.length > 0) onRemove(notes[notes.length - 1]);
          }}
          // A typed note counts even if Add/Enter was never pressed, so Save Settings can't drop it.
          onBlur={commit}
          disabled={full} maxLength={MAX_CSV_NOTE_LEN * 4}
          placeholder={full ? `Limit of ${MAX_CSV_NOTES} reached` : 'e.g. -vivid, then Enter'}
          className="flex-1 min-w-0 px-3 py-1.5 border border-slate-200 rounded-lg text-sm font-mono bg-white focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-transparent disabled:bg-slate-50" />
        <button type="button" onClick={commit} disabled={full || !draft.trim()}
          className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed">
          Add
        </button>
      </div>
      {notes.length > 0 && (
        <ul aria-label={`${label} list`} className="flex flex-wrap gap-1 mt-1.5">
          {notes.map(n => (
            <li key={n} className={`inline-flex items-center gap-1 pl-2.5 pr-1.5 py-1 text-xs font-mono font-semibold rounded-full border ${chip}`}>
              <span className={color === 'slate' ? 'line-through' : undefined}>{n}</span>
              <button type="button" aria-label={`Remove ${n} from ${label}`} onClick={() => onRemove(n)}
                className="rounded-full p-0.5 hover:bg-black/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500">
                <X className="w-3 h-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {notice && <p role="status" className="text-xs text-sky-700 mt-1">{notice}</p>}
      <p id={`${id}-hint`} className="text-xs text-slate-500 mt-1">{hint}</p>
    </div>
  );
};

interface CsvStatus {
  lastUpload: string | null;
  lastGenerated: string | null;
  status: string;
}

interface AutoDeleteSettings {
  isEnabled: boolean;
  stopBeforeMinutes: number;
  scheduleIntervalMinutes: number;
  postEventDeleteEnabled: boolean;
  postEventDeleteHoursAfter: number;
  lastRunAt: string | null;
  nextRunAt: string | null;
  totalRuns: number;
  totalEventsDeleted: number;
  lastRunStats: LastRunStats | null;
  schedulerStatus: string;
}

interface EventPreview {
  id: string;
  name: string;
  dateTime: string;
  venue?: string;
  isStopped?: boolean;
  detectedTimezone?: string;
  localTimeNow?: string;
}

interface AutoDeletePreview {
  count: number;
  totalEvents: number;
  fallbackCount?: number;
  events: EventPreview[];
  fallbackEvents?: EventPreview[];
  stopBeforeMinutes: number;
}

interface LastRunStats {
  eventsChecked: number;
  eventsDeleted: number;
  eventsStopped: number;
  errors?: string[];
}

interface PerformanceMetrics {
  totalRuns?: number;
  lastGenerated?: string;
  lastRunTime?: string;
  nextRunTime?: string;
  lastUploadAt?: string;
  lastUploadStatus?: string;
  lastUploadId?: string;
  lastUploadError?: string;
  lastClearAt?: string;
  lastCsvGenerated?: string;
  lastRunAt?: string;
  nextRunAt?: string;
  lastManualGeneration?: {
    recordCount?: number; // omitted for native browser downloads (JS never sees the bytes)
    generationTime: number;
    totalTime?: number;
    timestamp: string;
  };
}

const ExportCsvPage: React.FC = () => {
  const [settings, setSettings] = useState<ExportSettings>({
    uploadToSync: false,
    scheduleRateMinutes: 60,
    isScheduled: false,
    eventUpdateFilterMinutes: 0,
    lowSeatAutoStop: false,
    lowSeatThreshold: 10,
    minSeatFilter: 0,
    minSeatFilterMode: 'section',
    dominatedListingsEnabled: false,
    goQuietNote: false,
    goRule: DEFAULT_GO_RULE,
    csvNotesAdd: [],
    csvNotesRemove: [],
  });
  // Note lists as last loaded/saved, to flag unsaved edits.
  const [savedNoteLists, setSavedNoteLists] = useState(() => noteListsKey({ csvNotesAdd: [], csvNotesRemove: [] }));
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [schedulerStatus, setSchedulerStatus] = useState<string>('Stopped');
  const [teamMatches, setTeamMatches] = useState<Awaited<ReturnType<typeof getTeamNoteMatches>> | null>(null);
  useEffect(() => { getTeamNoteMatches().then(setTeamMatches).catch(() => setTeamMatches(null)); }, []);
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [csvStatus, setCsvStatus] = useState<CsvStatus>({
    lastUpload: null,
    lastGenerated: null,
    status: 'Idle',
  });
  const [loading, setLoading] = useState<boolean>(false);
  const [performanceMetrics, setPerformanceMetrics] = useState<PerformanceMetrics | null>(null);
  const [staleCleanupStatus, setStaleCleanupStatus] = useState('');
  const [isCleaningStaleInventory, setIsCleaningStaleInventory] = useState(false);
  const [showStaleCleanupDialog, setShowStaleCleanupDialog] = useState(false);

  // Danger-Zone manual CSV upload (only path allowed to push a blank CSV to Sync)
  const [dangerFile, setDangerFile] = useState<File | null>(null);
  const [dangerStatus, setDangerStatus] = useState('');
  const [isDangerUploading, setIsDangerUploading] = useState(false);
  const dangerUpload = async () => {
    if (!dangerFile) {
      setDangerStatus('❌ Pick a .csv file first.');
      return;
    }
    const confirmed = window.confirm(
      `Upload "${dangerFile.name}" (${dangerFile.size} bytes) directly to Sync?\n\n` +
      `This is the ONLY path that bypasses the no-blank-CSV safety check. ` +
      `Scheduler and manual exports will never send empty CSVs.`
    );
    if (!confirmed) return;

    setIsDangerUploading(true);
    setDangerStatus('Uploading…');
    try {
      const fd = new FormData();
      fd.append('file', dangerFile);
      fd.append('confirm', 'UPLOAD');
      const res = await fetch('/api/danger-upload-csv', { method: 'POST', body: fd });
      const data = await res.json();
      if (res.ok && data.success) {
        setDangerStatus(`✅ ${data.message}${data.uploadId ? ` (uploadId ${data.uploadId})` : ''}`);
        setDangerFile(null);
      } else {
        setDangerStatus(`❌ ${data.message || 'Upload failed'}`);
      }
    } catch (e) {
      setDangerStatus(`❌ ${(e as Error).message}`);
    } finally {
      setIsDangerUploading(false);
    }
  };

  // Feature flags — UI visibility (true when "enabled", false when "hidden" or "disabled")
  const [featureFlags, setFeatureFlags] = useState({
    csvScheduler: true, csvManualExport: true, csvDownload: true,
    minSeatFilter: true, lowSeatAutoStop: true, autoDelete: true,
  });

  useEffect(() => {
    fetch('/api/feature-flags')
      .then(res => res.json())
      .then(data => {
        if (data.success && data.flags) {
          setFeatureFlags(prev => {
            const merged = { ...prev };
            for (const key of Object.keys(prev) as (keyof typeof prev)[]) {
              const val = data.flags[key];
              if (val !== undefined) {
                // "enabled" or legacy true → visible; everything else → hidden
                merged[key] = (val === true || val === 'enabled');
              }
            }
            return merged;
          });
        }
      })
      .catch(() => {});
  }, []);

  // Auto-delete state
  const [autoDeleteSettings, setAutoDeleteSettings] = useState<AutoDeleteSettings>({
    isEnabled: false,
    stopBeforeMinutes: 120,
    scheduleIntervalMinutes: 15,
    postEventDeleteEnabled: false,
    postEventDeleteHoursAfter: 12,
    lastRunAt: null,
    nextRunAt: null,
    totalRuns: 0,
    totalEventsDeleted: 0,
    lastRunStats: null,
    schedulerStatus: 'Stopped'
  });
  const [autoDeletePreview, setAutoDeletePreview] = useState<AutoDeletePreview | null>(null);
  const [showAutoDeletePreview, setShowAutoDeletePreview] = useState(false);
  const [isLoadingAutoDelete, setIsLoadingAutoDelete] = useState(false);

  // Live countdown timer for next scheduled run
  const [countdown, setCountdown] = useState<string>('');
  const countdownRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const formatCountdown = useCallback((ms: number): string => {
    if (ms <= 0) return 'Now';
    const totalSec = Math.floor(ms / 1000);
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    if (h > 0) return `${h}h ${m}m ${s}s`;
    if (m > 0) return `${m}m ${s}s`;
    return `${s}s`;
  }, []);

  useEffect(() => {
    if (countdownRef.current) clearInterval(countdownRef.current);
    if (!settings.isScheduled || !performanceMetrics?.nextRunAt) {
      setCountdown('');
      return;
    }
    const tick = () => {
      const diff = moment(performanceMetrics.nextRunAt).diff(moment());
      setCountdown(diff > 0 ? formatCountdown(diff) : 'Running...');
    };
    tick();
    countdownRef.current = setInterval(tick, 1000);
    return () => { if (countdownRef.current) clearInterval(countdownRef.current); };
  }, [settings.isScheduled, performanceMetrics?.nextRunAt, formatCountdown]);

  // Load settings from database on component mount
  useEffect(() => {
    const loadSettings = async () => {
      try {
        const response = await fetch('/api/csv-scheduler');
        if (response.ok) {
          const data = await response.json();
          const dbSettings = data.settings;
          setSettings({
            scheduleRateMinutes: dbSettings.scheduleRateMinutes,
            uploadToSync: dbSettings.uploadToSync,
            isScheduled: dbSettings.isRunning,
            eventUpdateFilterMinutes: dbSettings.eventUpdateFilterMinutes || 0,
            lowSeatAutoStop: dbSettings.lowSeatAutoStop ?? false,
            lowSeatThreshold: dbSettings.lowSeatThreshold ?? 10,
            minSeatFilter: dbSettings.minSeatFilter ?? 0,
            minSeatFilterMode: dbSettings.minSeatFilterMode ?? 'section',
            dominatedListingsEnabled: dbSettings.dominatedListingsEnabled ?? false,
            goQuietNote: dbSettings.goQuietNote ?? false,
            goRule: dbSettings.goRule ?? DEFAULT_GO_RULE,
            csvNotesAdd: dbSettings.csvNotesAdd ?? [],
            csvNotesRemove: dbSettings.csvNotesRemove ?? [],
          });
          setSavedNoteLists(noteListsKey({
            csvNotesAdd: dbSettings.csvNotesAdd ?? [],
            csvNotesRemove: dbSettings.csvNotesRemove ?? [],
          }));
          setSchedulerStatus(dbSettings.isRunning ? 'Running' : 'Stopped');
          setPerformanceMetrics({
            totalRuns: dbSettings.totalRuns,
            lastRunAt: dbSettings.lastRunAt,
            nextRunAt: dbSettings.nextRunAt,
            lastCsvGenerated: dbSettings.lastCsvGenerated
          });
        }
      } catch (error) {
        console.error('Failed to load settings:', error);
        showMessage('Failed to load scheduler settings', 'error');
      }
    };
    
    loadSettings();
  }, []);

  // Load auto-delete settings
  useEffect(() => {
    const loadAutoDeleteSettings = async () => {
      try {
        const response = await fetch('/api/auto-delete');
        if (response.ok) {
          const data = await response.json();
          setAutoDeleteSettings(data.settings);
        }
      } catch (error) {
        console.error('Failed to load auto-delete settings:', error);
      }
    };
    
    loadAutoDeleteSettings();
  }, []);


  const handleGenerateCsv = async () => {
    // Generate the CSV to a file on the server, poll until it's ready, then
    // download the finished file. This avoids holding a long streaming
    // connection open (which a reverse proxy buffers and drops mid-stream on
    // large exports). The download itself is a complete file with a fixed
    // Content-Length, so it behaves like any normal file download.
    setLoading(true);
    setCsvStatus(prev => ({ ...prev, status: 'Generating…' }));
    const startTime = Date.now();

    try {
      const startRes = await fetch('/api/generate-csv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventUpdateFilterMinutes: settings.eventUpdateFilterMinutes ?? 0 }),
      });
      if (!startRes.ok) {
        const err = await startRes.json().catch(() => null);
        throw new Error(err?.message || `Server error: ${startRes.status}`);
      }
      const { fileName } = await startRes.json();
      if (!fileName) throw new Error('Server did not return a file name');

      // Poll for completion — small, fast requests, no long-held connection.
      const pollDeadline = Date.now() + 20 * 60 * 1000; // 20 min cap
      let downloadUrl: string | null = null;
      let recordCount: number | undefined;
      while (Date.now() < pollDeadline) {
        await new Promise(res => setTimeout(res, 2000));
        const elapsed = Math.round((Date.now() - startTime) / 1000);
        setCsvStatus(prev => ({ ...prev, status: `Generating… (${elapsed}s)` }));

        const statusRes = await fetch(`/api/csv-status?file=${encodeURIComponent(fileName)}`);
        const data = await statusRes.json();
        if (data.status === 'done') {
          downloadUrl = data.url;
          recordCount = data.recordCount;
          break;
        }
        if (data.status === 'error') {
          throw new Error(data.message || 'CSV generation failed');
        }
        // status === 'running' → keep polling
      }

      if (!downloadUrl) {
        throw new Error('CSV generation timed out. Try the Event Update Filter to limit results.');
      }

      // Trigger the download of the finished file.
      const a = document.createElement('a');
      a.href = downloadUrl;
      a.download = fileName;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);

      const totalTime = Date.now() - startTime;
      setCsvStatus(prev => ({
        ...prev,
        lastGenerated: moment().toISOString(),
        status: recordCount != null
          ? `Generated ${recordCount.toLocaleString()} records in ${(totalTime / 1000).toFixed(1)}s`
          : `Generated in ${(totalTime / 1000).toFixed(1)}s`,
      }));
      showMessage(
        recordCount != null
          ? `CSV ready — ${recordCount.toLocaleString()} records downloaded`
          : 'CSV ready — downloaded',
        'success',
      );

      setPerformanceMetrics((prev: PerformanceMetrics | null) => ({
        ...prev,
        lastManualGeneration: {
          recordCount,
          generationTime: totalTime,
          totalTime: totalTime,
          timestamp: new Date().toISOString(),
        },
      }));
    } catch (error) {
      console.error('CSV Generation Error:', error);
      setCsvStatus(prev => ({ ...prev, status: 'Generation failed' }));
      const errorMessage = error instanceof Error ? error.message : 'Unknown error generating CSV';
      showMessage(`Error generating CSV: ${errorMessage}`, 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleUploadCsv = async () => {
    setLoading(true);
    const startTime = Date.now();
    showMessage('Uploading CSV...', 'info');
    try {
      // Call the API route that handles both generation and upload server-side
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 300000); // 5 minute timeout

      const response = await fetch('/api/export-csv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventUpdateFilterMinutes: settings.eventUpdateFilterMinutes
        }),
        signal: controller.signal
      });

      clearTimeout(timeoutId);
      const totalTime = Date.now() - startTime;

      const result = await response.json();

      if (result.success) {
        showMessage('CSV uploaded to sync service successfully!', 'success');
        setCsvStatus(prev => ({
          ...prev,
          lastUpload: moment().toISOString(),
          status: 'Uploaded'
        }));

        // Update performance metrics with the upload info
        setPerformanceMetrics((prev: PerformanceMetrics | null) => ({
          ...prev,
          lastUploadAt: new Date().toISOString(),
          lastUploadStatus: 'success',
          lastUploadId: result.uploadId,
          lastManualGeneration: {
            recordCount: result.recordCount,
            generationTime: result.generationTime,
            totalTime: totalTime,
            timestamp: new Date().toISOString()
          }
        }));
      } else {
        showMessage(result.message || 'Failed to upload CSV.', 'error');
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        console.error('Request timed out:', error);
        showMessage('Upload request timed out. Please try again.', 'error');
      } else {
        console.error('Error uploading CSV:', error);
        showMessage('Error uploading CSV.', 'error');
      }
    }
    setLoading(false);
  };

  const handleStartScheduler = async () => {
    try {
      const response = await fetch('/api/csv-scheduler', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          action: 'start', 
          intervalMinutes: settings.scheduleRateMinutes,
          uploadToSync: settings.uploadToSync,
          eventUpdateFilterMinutes: settings.eventUpdateFilterMinutes
        })
      });
      
      if (response.ok) {
        setSettings(prev => ({ ...prev, isScheduled: true }));
        setSchedulerStatus('Running');
        showMessage(`Scheduler started - CSV will be generated every ${settings.scheduleRateMinutes} minutes`, 'success');
      } else {
        showMessage('Failed to start scheduler', 'error');
      }
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    } catch (_error) {
      showMessage('Error starting scheduler', 'error');
    }
  };

  const handleStopScheduler = async () => {
    try {
      const response = await fetch('/api/csv-scheduler', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'stop' })
      });
      
      if (response.ok) {
        setSettings(prev => ({ ...prev, isScheduled: false }));
        setSchedulerStatus('Stopped');
        showMessage('Scheduler stopped', 'success');
      } else {
        showMessage('Failed to stop scheduler', 'error');
      }
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    } catch (error) {
      showMessage('Error stopping scheduler', 'error');
    }
  };

  const handleCleanupStaleInventory = () => {
    setShowStaleCleanupDialog(true);
  };

  const confirmStaleCleanup = async () => {
    setShowStaleCleanupDialog(false);

    setIsCleaningStaleInventory(true);
    setStaleCleanupStatus('Cleaning up stale inventory...');

    try {
      const result = await deleteStaleInventory();
      
      if (result.success) {
        setStaleCleanupStatus(`✅ ${result.message || 'Stale inventory cleaned up successfully'}`);
        if (result.details) {
          setStaleCleanupStatus(prev => `${prev}\n📊 Details: ${result.details.join(', ')}`);
        }
        if (result.deletedCount) {
          setStaleCleanupStatus(prev => `${prev}\n🗑️ Total deleted: ${result.deletedCount} groups`);
        }
        showMessage(`Stale inventory cleaned up successfully! Deleted ${result.deletedCount} groups`, 'success');
      } else {
        setStaleCleanupStatus(`❌ Error: ${result.error || 'Failed to cleanup stale inventory'}`);
        showMessage(result.error || 'Failed to cleanup stale inventory', 'error');
      }
    } catch (error) {
      setStaleCleanupStatus('❌ Error cleaning up stale inventory.');
      console.error('Error cleaning up stale inventory:', error);
      showMessage('Error cleaning up stale inventory', 'error');
    } finally {
      setIsCleaningStaleInventory(false);
    }
  };

  const cancelStaleCleanup = () => {
    setShowStaleCleanupDialog(false);
  };

  // Auto-delete functions
  const handleAutoDeleteToggle = async (enabled: boolean) => {
    setIsLoadingAutoDelete(true);
    try {
      const response = await fetch('/api/auto-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          action: enabled ? 'start' : 'stop',
          stopBeforeMinutes: autoDeleteSettings.stopBeforeMinutes,
          scheduleIntervalMinutes: autoDeleteSettings.scheduleIntervalMinutes
        })
      });

      const result = await response.json();
      if (result.success) {
        setAutoDeleteSettings((prev: AutoDeleteSettings) => ({ 
          ...prev, 
          isEnabled: enabled,
          schedulerStatus: enabled ? 'Running' : 'Stopped'
        }));
        showMessage(result.message, 'success');
      } else {
        showMessage(result.error || 'Failed to update auto-delete', 'error');
      }
    } catch (error) {
      console.error('Error toggling auto-delete:', error);
      showMessage('Error updating auto-delete settings', 'error');
    } finally {
      setIsLoadingAutoDelete(false);
    }
  };

  const handleAutoDeleteSettingsUpdate = async (updates: Partial<AutoDeleteSettings>) => {
    setIsLoadingAutoDelete(true);
    try {
      const response = await fetch('/api/auto-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          action: 'update-settings',
          ...updates
        })
      });

      const result = await response.json();
      if (result.success) {
        setAutoDeleteSettings((prev: AutoDeleteSettings) => ({ ...prev, ...updates }));
        showMessage('Auto-delete settings updated', 'success');
      } else {
        showMessage(result.error || 'Failed to update settings', 'error');
      }
    } catch (error) {
      console.error('Error updating auto-delete settings:', error);
      showMessage('Error updating settings', 'error');
    } finally {
      setIsLoadingAutoDelete(false);
    }
  };

  const handleAutoDeletePreview = async () => {
    setIsLoadingAutoDelete(true);
    try {
      const response = await fetch('/api/auto-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          action: 'preview',
          stopBeforeMinutes: autoDeleteSettings.stopBeforeMinutes
        })
      });

      const result = await response.json();
      if (result.success) {
        setAutoDeletePreview(result);
        setShowAutoDeletePreview(true);
      } else {
        showMessage(result.error || 'Failed to get preview', 'error');
      }
    } catch (error) {
      console.error('Error getting auto-delete preview:', error);
      showMessage('Error getting preview', 'error');
    } finally {
      setIsLoadingAutoDelete(false);
    }
  };

  const handleAutoDeleteRunNow = async () => {
    setIsLoadingAutoDelete(true);
    try {
      const response = await fetch('/api/auto-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'run-now' })
      });

      const result = await response.json();
      if (result.success) {
        showMessage(result.message, 'success');
        // Refresh settings
        const settingsResponse = await fetch('/api/auto-delete');
        if (settingsResponse.ok) {
          const data = await settingsResponse.json();
          setAutoDeleteSettings(data.settings);
        }
      } else {
        showMessage(result.error || 'Failed to run auto-delete', 'error');
      }
    } catch (error) {
      console.error('Error running auto-delete:', error);
      showMessage('Error running auto-delete', 'error');
    } finally {
      setIsLoadingAutoDelete(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const response = await fetch('/api/csv-scheduler', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          action: 'update-settings',
          intervalMinutes: settings.scheduleRateMinutes,
          uploadToSync: settings.uploadToSync,
          eventUpdateFilterMinutes: settings.eventUpdateFilterMinutes,
          lowSeatAutoStop: settings.lowSeatAutoStop,
          lowSeatThreshold: settings.lowSeatThreshold,
          minSeatFilter: settings.minSeatFilter,
          minSeatFilterMode: settings.minSeatFilterMode,
          dominatedListingsEnabled: settings.dominatedListingsEnabled,
          goQuietNote: settings.goQuietNote,
          goRule: settings.goRule,
          csvNotesAdd: settings.csvNotesAdd,
          csvNotesRemove: settings.csvNotesRemove,
        })
      });
      
      if (response.ok) {
        setSavedNoteLists(noteListsKey(settings));
        showMessage('Settings saved successfully!', 'success');
      } else {
        showMessage('Failed to save settings', 'error');
      }
    } catch (error) {
      showMessage('Error saving settings', 'error');
      console.error('Error saving settings:', error);
    }
  };

  const lastGen = performanceMetrics?.lastManualGeneration;
  const uploadOk = performanceMetrics?.lastUploadStatus === 'success';
  const notesUnsaved = noteListsKey(settings) !== savedNoteLists;

  return (
    <div className="w-full space-y-5">
      {/* Header: what the export is doing, and the actions people come here for */}
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold text-slate-900">Export listings</h1>
          <p className="text-sm text-slate-600 mt-1 max-w-prose">
            Builds one file of everything we have for sale and sends it to Automatiq, which lists it on the marketplaces.
            {' '}{settings.isScheduled
              ? <>This runs by itself every <b className="text-slate-900">{settings.scheduleRateMinutes} minutes</b>.</>
              : <b className="text-amber-700">Automatic runs are stopped, so the marketplaces are not being updated.</b>}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-medium ring-1 ${settings.isScheduled ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-slate-100 text-slate-500 ring-slate-200'}`}>
              <span className={`w-1.5 h-1.5 rounded-full ${settings.isScheduled ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`} aria-hidden />
              Automatic runs {settings.isScheduled ? 'on' : 'off'}
              {settings.isScheduled && (
                <span className="font-mono tabular-nums text-emerald-800">
                  · {countdown === 'Running...' ? 'running now' : countdown ? `next in ${countdown}` : '…'}
                </span>
              )}
            </span>
            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-medium ring-1 ${settings.uploadToSync ? 'bg-indigo-50 text-indigo-700 ring-indigo-200' : 'bg-slate-100 text-slate-500 ring-slate-200'}`}>
              <Upload className="w-3 h-3" aria-hidden /> Sending to Automatiq {settings.uploadToSync ? 'on' : 'off'}
            </span>
            {performanceMetrics?.lastUploadAt && (
              <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-medium ring-1 ${uploadOk ? 'bg-white text-slate-600 ring-slate-200' : 'bg-rose-50 text-rose-700 ring-rose-200'}`}
                title={moment(performanceMetrics.lastUploadAt).format('MMM D, HH:mm:ss')}>
                {uploadOk ? <CheckCircle2 className="w-3 h-3 text-emerald-500" aria-hidden /> : <XCircle className="w-3 h-3" aria-hidden />}
                Last upload {uploadOk ? 'sent' : 'failed'} {moment(performanceMetrics.lastUploadAt).fromNow()}
              </span>
            )}
            {(performanceMetrics?.totalRuns ?? 0) > 0 && (
              <span className="text-slate-500">{(performanceMetrics?.totalRuns ?? 0).toLocaleString()} automatic runs so far</span>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {featureFlags.csvDownload && (
            <button onClick={handleGenerateCsv} disabled={loading}
              className="inline-flex items-center gap-2 h-10 px-4 text-sm font-semibold rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed bg-white text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50">
              <Download className="w-4 h-4" aria-hidden /> {loading ? 'Working…' : 'Download file'}
            </button>
          )}
          {featureFlags.csvManualExport && settings.uploadToSync && (
            <button onClick={handleUploadCsv} disabled={loading}
              className="inline-flex items-center gap-2 h-10 px-4 text-sm font-semibold rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed bg-indigo-600 text-white hover:bg-indigo-700">
              <Upload className="w-4 h-4" aria-hidden /> {loading ? 'Working…' : 'Send now'}
            </button>
          )}
          {!settings.isScheduled ? (
            <button type="button" onClick={handleStartScheduler}
              className="inline-flex items-center gap-2 h-10 px-4 text-sm font-semibold rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed bg-emerald-600 text-white hover:bg-emerald-700">
              <Play className="w-4 h-4" aria-hidden /> Start automatic runs
            </button>
          ) : (
            <button type="button" onClick={handleStopScheduler}
              className="inline-flex items-center gap-2 h-10 px-4 text-sm font-semibold rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed bg-white text-rose-700 ring-1 ring-rose-300 hover:bg-rose-50">
              <Square className="w-4 h-4" aria-hidden /> Stop automatic runs
            </button>
          )}
        </div>
      </header>

      <div className="grid xl:grid-cols-3 gap-5 items-start">
        {/* ── Settings ── */}
        <form onSubmit={handleSaveSettings} className="xl:col-span-2 bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 flex items-center gap-2.5">
            <Settings className="w-5 h-5 text-slate-400" aria-hidden />
            <div>
              <h2 className="text-base font-semibold text-slate-900">Settings</h2>
              <p className="text-sm text-slate-500">Nothing changes until you press Save settings. Saved changes apply from the next run.</p>
            </div>
          </div>

          <div className="divide-y divide-slate-100">
            {/* Schedule & upload */}
            <Section title="When it runs" hint="How often the file is built, and whether it is sent to Automatiq." icon={<Timer className="w-3.5 h-3.5" />}>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-medium text-slate-900">Send each file to Automatiq</p>
                  <p className="text-xs text-slate-600">Off: the file is still built, but the marketplaces keep what they had.</p>
                </div>
                <Switch on={settings.uploadToSync} label="Send each file to Automatiq" tone="indigo"
                  onChange={() => setSettings(prev => ({ ...prev, uploadToSync: !prev.uploadToSync }))} />
              </div>
              <div className="grid sm:grid-cols-2 gap-3 mt-4">
                <NumberField id="scheduleRateMinutes" label="Build a new file every" unit="min" value={settings.scheduleRateMinutes} min={1} max={1440}
                  onChange={(v) => setSettings(prev => ({ ...prev, scheduleRateMinutes: v || 60 }))} />
                <NumberField id="eventUpdateFilterMinutes" label="Only include events refreshed in the last" unit="min" hint="Leaves out events whose prices we could not refresh recently. 0 = include every event." value={settings.eventUpdateFilterMinutes} min={0} max={10080}
                  onChange={(v) => setSettings(prev => ({ ...prev, eventUpdateFilterMinutes: v || 0 }))} />
              </div>
            </Section>

            {/* Filters */}
            <Section title="What to leave out" hint="Listings that are risky or pointless to put on sale are skipped." icon={<Shield className="w-3.5 h-3.5" />}>
              <div className="grid lg:grid-cols-2 gap-3 items-start">
                {featureFlags.minSeatFilter && (
                  <NlaControls
                    mode={settings.minSeatFilterMode} min={settings.minSeatFilter}
                    onChange={(c) => setSettings(prev => ({ ...prev, ...c }))} />
                )}
                <div className="rounded-xl ring-1 ring-slate-200 p-3.5">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-medium text-slate-800 flex items-center gap-1.5"><Layers className="w-3.5 h-3.5 text-slate-400" aria-hidden />Skip rows nobody would pick</p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        If a better row (closer to the field) costs the same or less, the worse row is left out. Also called dominated listings. An event&rsquo;s own exclusion rules can override this.
                      </p>
                    </div>
                    <Switch on={settings.dominatedListingsEnabled} label="Skip rows nobody would pick" tone="indigo"
                      onChange={() => setSettings(prev => ({ ...prev, dominatedListingsEnabled: !prev.dominatedListingsEnabled }))} />
                  </div>
                </div>
              </div>
            </Section>

            {/* Internal notes */}
            <Section title="Marketplace codes" hint="Short codes written on each listing (the internal notes column) that tell Automatiq where it should not be listed." icon={<StickyNote className="w-3.5 h-3.5" />}
              aside={notesUnsaved ? <span className="text-xs font-medium text-amber-600">Unsaved</span> : <span className="text-xs text-slate-400">Saved</span>}>
              <div className="space-y-4">
                <div>
                  <p className="text-sm font-medium text-slate-900">Codes added automatically</p>
                  <p className="text-xs text-slate-600 mb-2">Switch one off to stop writing it on listings.</p>
                  <ul className="space-y-2">
                    {[...DEFAULT_INTERNAL_NOTES, ...TEAM_INTERNAL_NOTES].map(n => {
                      const removed = noteRuleOf(settings, n) === 'remove';
                      const team = (TEAM_INTERNAL_NOTES as readonly string[]).includes(n);
                      return (
                        <li key={n} className={`rounded-xl ring-1 px-3 py-2.5 ${removed ? 'bg-slate-50 ring-slate-200' : team ? 'bg-sky-50/60 ring-sky-200' : 'bg-white ring-slate-200'}`}>
                          <div className="flex items-center gap-3">
                            <code className={`text-sm font-semibold ${removed ? 'text-slate-500 line-through' : 'text-slate-900'}`}>{n}</code>
                            <span className="text-xs text-slate-600 flex-1 min-w-0">
                              {team ? 'Only on MLB and NFL events' : 'On every listing'}
                              {removed && <span className="ml-1.5 font-medium text-amber-700">· switched off</span>}
                            </span>
                            <Switch on={!removed} label={`${n} ${team ? 'on MLB and NFL events' : 'on every listing'}`} tone="indigo"
                              onChange={() => setSettings(prev => withNoteRule(prev, [n], removed ? null : 'remove'))} />
                          </div>
                          {team && (
                            <div className="mt-2 pt-2 border-t border-sky-100 text-xs text-slate-700 space-y-1.5">
                              <p>
                                Added when the event name contains an MLB or NFL team name (e.g. &ldquo;Yankees&rdquo;, &ldquo;Packers&rdquo;).
                                Other events never get it.
                              </p>
                              {teamMatches ? (
                                <>
                                  <p>
                                    <span className="font-semibold text-slate-900">{teamMatches.matched.toLocaleString()}</span> of {teamMatches.active.toLocaleString()} active events match
                                    {' '}(MLB {teamMatches.byLeague.MLB.toLocaleString()} · NFL {teamMatches.byLeague.NFL.toLocaleString()}){' '}
                                    {removed
                                      ? <span className="font-medium text-amber-700">and will be exported without {n}.</span>
                                      : <>and get {n}.</>}
                                  </p>
                                  {teamMatches.examples.length > 0 && (
                                    <details className="group">
                                      <summary className="cursor-pointer select-none font-medium text-sky-800 hover:text-sky-950 inline-flex items-center gap-1 list-none [&::-webkit-details-marker]:hidden">
                                        <ChevronDown className="w-3.5 h-3.5 transition-transform group-open:rotate-180" aria-hidden /> Examples
                                      </summary>
                                      <ul className="mt-1.5 space-y-1">
                                        {teamMatches.examples.map((e) => (
                                          <li key={e.name} className="flex items-baseline gap-2">
                                            <span className="shrink-0 text-[11px] font-semibold px-1.5 rounded bg-white ring-1 ring-sky-200 text-sky-800">{e.league}</span>
                                            <span className="truncate">{e.name}</span>
                                            <span className="shrink-0 text-slate-500">matched &ldquo;{e.team}&rdquo;</span>
                                          </li>
                                        ))}
                                      </ul>
                                    </details>
                                  )}
                                </>
                              ) : <p className="text-slate-500">Counting matching events…</p>}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
                <div className="grid lg:grid-cols-2 gap-3">
                  {(['add', 'remove'] as const).map(rule => (
                    <NoteListEditor key={rule} rule={rule}
                      label={{ add: 'Add a code to every listing', remove: 'Never write these codes' }[rule]}
                      color={({ add: 'emerald', remove: 'slate' } as const)[rule]}
                      hint={{
                        add: 'Written on every listing. Separate several with spaces.',
                        remove: 'Removed from every listing, including the automatic ones above.',
                      }[rule]}
                      notes={settings[NOTE_LIST_KEY[rule]]}
                      ruleOf={(n) => noteRuleOf(settings, n)}
                      onAdd={(notes) => setSettings(prev => withNoteRule(prev, notes, rule))}
                      onRemove={(note) => setSettings(prev => withNoteRule(prev, [note], null))} />
                  ))}
                </div>
                {(() => {
                  const rules = buildCsvNoteRules(settings);
                  const show = (v: string) => v || <span className="text-amber-600">(blank)</span>;
                  return (
                    <div className="rounded-xl bg-slate-900 text-slate-100 px-3.5 py-2.5 text-xs font-mono space-y-1">
                      <p className="font-sans text-xs text-slate-300">Result: what gets written on each listing</p>
                      <p><span className="font-sans text-slate-300 inline-block w-32">Other events</span>{show(applyCsvNoteRules(defaultInternalNotes(false), rules))}</p>
                      <p><span className="font-sans text-slate-300 inline-block w-32">MLB/NFL events</span>{show(applyCsvNoteRules(defaultInternalNotes(true), rules))}</p>
                      {settings.goQuietNote && <p><span className="font-sans text-slate-300 inline-block w-32">{GO_NOTE} events</span>{show(applyCsvNoteRules(defaultInternalNotes(false, true), rules))}</p>}
                      <p className="font-sans text-slate-400">An event page can add or remove notes for that event only.</p>
                    </div>
                  );
                })()}
              </div>
            </Section>

            {/* GoTickets */}
            <Section title="GoTickets" hint="Choose which events are listed on GoTickets." icon={<Target className="w-3.5 h-3.5" />}
              aside={settings.goQuietNote ? <span className="text-xs font-medium text-emerald-700 bg-emerald-50 ring-1 ring-emerald-200 rounded-full px-2 py-0.5">On</span> : <span className="text-xs font-medium text-slate-500 bg-slate-100 rounded-full px-2 py-0.5">Off</span>}>
              <GoRuleSection enabled={settings.goQuietNote} rule={settings.goRule} Switch={Switch}
                onToggle={() => setSettings(prev => ({ ...prev, goQuietNote: !prev.goQuietNote }))}
                onChange={(goRule) => setSettings(prev => ({ ...prev, goRule }))} />
            </Section>

            {/* Low seat auto-stop */}
            {featureFlags.lowSeatAutoStop && (
              <Section title="Stop events that are nearly sold out" hint="Protects against selling seats that are gone by the time we buy them." icon={<Zap className="w-3.5 h-3.5" />}>
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <p className="text-sm text-slate-600 max-w-md">Before each run, an event with this many seats or fewer left is stopped and its listings are removed.</p>
                  <div className="flex items-center gap-3">
                    {settings.lowSeatAutoStop && (
                      <>
                        <label htmlFor="lowSeatThreshold" className="sr-only">Threshold</label>
                        <input type="number" id="lowSeatThreshold" value={settings.lowSeatThreshold} min="1" max="1000"
                          onChange={(e) => setSettings(prev => ({ ...prev, lowSeatThreshold: Math.max(1, parseInt(e.target.value) || 10) }))}
                          className="w-20 h-8 px-2.5 rounded-lg ring-1 ring-slate-200 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-amber-500" />
                        <span className="text-xs text-slate-400 -ml-1">seats</span>
                      </>
                    )}
                    <Switch on={settings.lowSeatAutoStop} label="Stop events that are nearly sold out" tone="indigo"
                      onChange={() => setSettings(prev => ({ ...prev, lowSeatAutoStop: !prev.lowSeatAutoStop }))} />
                  </div>
                </div>
              </Section>
            )}
          </div>

          {/* Save bar */}
          <div className="sticky bottom-0 px-6 py-3.5 border-t border-slate-200 bg-white/95 backdrop-blur flex items-center justify-between gap-3">
            <p role="status" className={`text-xs ${notesUnsaved ? 'text-amber-600 font-medium' : 'text-slate-400'}`}>
              {notesUnsaved ? 'You have unsaved changes to the marketplace codes.' : 'Changes apply from the next run.'}
            </p>
            <button type="submit" className="inline-flex items-center gap-2 h-10 px-4 text-sm font-semibold rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed px-6 bg-indigo-600 text-white hover:bg-indigo-700">
              <CheckCircle2 className="w-4 h-4" aria-hidden /> Save settings
            </button>
          </div>
        </form>

        {/* ── Right column ── */}
        <div className="space-y-5">
          <CsvRunStats />

          {/* Latest manual export and upload */}
          {(lastGen || performanceMetrics?.lastUploadAt) && (
            <section aria-label="Latest export" className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4 sm:p-5 space-y-2 text-xs">
              <h2 className="text-sm font-semibold text-slate-900 mb-1">Your last manual run</h2>
              {lastGen && (
                <p className="flex items-start gap-2 text-slate-600">
                  <Download className="w-3.5 h-3.5 mt-0.5 text-indigo-500 shrink-0" aria-hidden />
                  <span>
                    {lastGen.recordCount != null
                      ? <><span className="font-medium text-slate-900">{lastGen.recordCount.toLocaleString()} records</span> built in {(lastGen.generationTime / 1000).toFixed(1)}s
                        {lastGen.totalTime && lastGen.totalTime > lastGen.generationTime ? <>, {(lastGen.totalTime / 1000).toFixed(1)}s to sync</> : null}</>
                      : <span className="font-medium text-slate-900">Download started</span>}
                    <span className="text-slate-400"> · {moment(lastGen.timestamp).format('MMM D, HH:mm')}</span>
                  </span>
                </p>
              )}
              {performanceMetrics?.lastUploadAt && (
                <p className={`flex items-start gap-2 ${uploadOk ? 'text-slate-600' : 'text-rose-700'}`}>
                  {uploadOk ? <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 text-emerald-500 shrink-0" aria-hidden /> : <XCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden />}
                  <span>
                    <span className="font-medium">Upload {performanceMetrics.lastUploadStatus}</span>
                    <span className="text-slate-400"> · {moment(performanceMetrics.lastUploadAt).format('MMM D, HH:mm')}</span>
                    {performanceMetrics.lastUploadId && <span className="block text-slate-400 font-mono truncate">ID {performanceMetrics.lastUploadId}</span>}
                  </span>
                </p>
              )}
            </section>
          )}

          {/* Auto-stop events */}
          {featureFlags.autoDelete && (
            <section aria-label="Auto-stop events" className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
              <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5"><Clock className="w-4 h-4 text-slate-400" aria-hidden />Stop events before they start</h2>
                <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${autoDeleteSettings.schedulerStatus === 'Running' ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' : 'bg-slate-100 text-slate-500'}`}>
                  {autoDeleteSettings.schedulerStatus}
                </span>
              </div>
              <div className="p-4 sm:p-5 space-y-4">
                <p className="text-xs text-slate-600">Shortly before an event starts, we stop tracking it and take its listings down. The event itself is kept.</p>
                <div className="grid grid-cols-2 gap-3">
                  <NumberField id="stopBeforeMinutes" label="Stop this long before the start" unit="min" value={autoDeleteSettings.stopBeforeMinutes} min={0} max={10080}
                    onChange={(v) => setAutoDeleteSettings((prev: AutoDeleteSettings) => ({ ...prev, stopBeforeMinutes: v || 120 }))} />
                  <NumberField id="scheduleIntervalMinutes" label="Check every" unit="min" value={autoDeleteSettings.scheduleIntervalMinutes} min={1} max={1440}
                    onChange={(v) => setAutoDeleteSettings((prev: AutoDeleteSettings) => ({ ...prev, scheduleIntervalMinutes: v || 15 }))} />
                </div>

                <div className="rounded-xl ring-1 ring-rose-200 bg-rose-50/50 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold text-rose-800">Delete events that are over</p>
                      <p className="text-xs text-rose-700">Removes the event and its inventory after it has passed (a copy is archived)</p>
                    </div>
                    <Switch on={autoDeleteSettings.postEventDeleteEnabled} label="Delete played events" tone="rose"
                      onChange={() => setAutoDeleteSettings((prev: AutoDeleteSettings) => ({ ...prev, postEventDeleteEnabled: !prev.postEventDeleteEnabled }))} />
                  </div>
                  {autoDeleteSettings.postEventDeleteEnabled && (
                    <div className="flex items-center gap-2 text-xs text-rose-800">
                      <label htmlFor="postEventDeleteHoursAfter">Delete</label>
                      <input id="postEventDeleteHoursAfter" type="number" value={autoDeleteSettings.postEventDeleteHoursAfter} min="1" max="168"
                        onChange={(e) => setAutoDeleteSettings((prev: AutoDeleteSettings) => ({ ...prev, postEventDeleteHoursAfter: parseInt(e.target.value) || 12 }))}
                        className="w-16 h-7 px-2 rounded-md ring-1 ring-rose-300 bg-white text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-rose-500" />
                      <span>hours after the event</span>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap gap-2">
                  <button onClick={() => handleAutoDeleteSettingsUpdate({ stopBeforeMinutes: autoDeleteSettings.stopBeforeMinutes, scheduleIntervalMinutes: autoDeleteSettings.scheduleIntervalMinutes, postEventDeleteEnabled: autoDeleteSettings.postEventDeleteEnabled, postEventDeleteHoursAfter: autoDeleteSettings.postEventDeleteHoursAfter })}
                    disabled={isLoadingAutoDelete}
                    className="inline-flex items-center gap-1.5 h-9 px-3.5 text-sm font-semibold rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-indigo-500 bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50">
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden /> Save
                  </button>
                  {!autoDeleteSettings.isEnabled ? (
                    <button onClick={() => handleAutoDeleteToggle(true)} disabled={isLoadingAutoDelete}
                      className="inline-flex items-center gap-1.5 h-9 px-3.5 text-sm font-semibold rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-indigo-500 bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50">
                      <Play className="w-3.5 h-3.5" aria-hidden /> Start
                    </button>
                  ) : (
                    <button onClick={() => handleAutoDeleteToggle(false)} disabled={isLoadingAutoDelete}
                      className="inline-flex items-center gap-1.5 h-9 px-3.5 text-sm font-semibold rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-indigo-500 bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50">
                      <Square className="w-3.5 h-3.5" aria-hidden /> Stop
                    </button>
                  )}
                  <button onClick={handleAutoDeletePreview} disabled={isLoadingAutoDelete}
                    className="inline-flex items-center gap-1.5 h-9 px-3.5 text-sm font-semibold rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-indigo-500 bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 disabled:opacity-50">
                    <Eye className="w-3.5 h-3.5" aria-hidden /> Preview
                  </button>
                  <button onClick={handleAutoDeleteRunNow} disabled={isLoadingAutoDelete || !autoDeleteSettings.isEnabled}
                    className="inline-flex items-center gap-1.5 h-9 px-3.5 text-sm font-semibold rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-indigo-500 bg-white text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50 disabled:opacity-50">
                    <Zap className="w-3.5 h-3.5" aria-hidden /> Run now
                  </button>
                </div>

                {autoDeleteSettings.lastRunAt && (
                  <dl className="grid grid-cols-4 gap-2 text-center">
                    {[
                      ['Runs', String(autoDeleteSettings.totalRuns)],
                      ['Stopped', String(autoDeleteSettings.totalEventsDeleted)],
                      ['Last', moment(autoDeleteSettings.lastRunAt).format('MM/DD HH:mm')],
                      ['Next', autoDeleteSettings.nextRunAt ? moment(autoDeleteSettings.nextRunAt).format('MM/DD HH:mm') : '—'],
                    ].map(([k, v]) => (
                      <div key={k} className="rounded-lg bg-slate-50 py-1.5">
                        <dd className="text-xs font-semibold text-slate-800 tabular-nums">{v}</dd>
                        <dt className="text-[10px] text-slate-400">{k}</dt>
                      </div>
                    ))}
                  </dl>
                )}
              </div>
            </section>
          )}

          {/* Inventory cleanup */}
          <section aria-label="Inventory cleanup" className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4 sm:p-5 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5"><Trash2 className="w-4 h-4 text-slate-400" aria-hidden />Clean up leftover listings</h2>
                <p className="text-xs text-slate-600 mt-0.5">Removes listings that belong to stopped events or to events that no longer exist.</p>
              </div>
              <button onClick={handleCleanupStaleInventory} disabled={isCleaningStaleInventory}
                className="shrink-0 inline-flex items-center gap-1.5 h-9 px-3.5 text-sm font-semibold rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-indigo-500 bg-white text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50 disabled:opacity-50">
                {isCleaningStaleInventory ? 'Cleaning…' : 'Clean up'}
              </button>
            </div>
            {staleCleanupStatus && (
              <div className={`p-3 rounded-lg text-xs whitespace-pre-line ring-1 ${staleCleanupStatus.includes('✅') ? 'bg-emerald-50 text-emerald-800 ring-emerald-200' : 'bg-rose-50 text-rose-800 ring-rose-200'}`}>{staleCleanupStatus}</div>
            )}
          </section>

          {/* Danger zone */}
          <details className="group bg-white rounded-2xl ring-1 ring-rose-200 shadow-sm overflow-hidden">
            <summary className="px-4 sm:px-5 py-3.5 cursor-pointer select-none flex items-center gap-2 hover:bg-rose-50/40 list-none [&::-webkit-details-marker]:hidden">
              <AlertTriangle className="w-4 h-4 text-rose-500" aria-hidden />
              <h2 className="text-sm font-semibold text-rose-700">Danger zone</h2>
              <ChevronDown className="w-4 h-4 text-slate-400 transition-transform group-open:rotate-180 ml-auto" aria-hidden />
            </summary>
            <div className="px-4 sm:px-5 pb-5 pt-1 space-y-3">
              <div>
                <p className="text-xs font-semibold text-slate-800">Send your own file to Automatiq (an empty one is allowed)</p>
                <p className="text-xs text-slate-500 mt-0.5">
                  An empty file takes <strong>every listing down</strong> on every marketplace. This is the only place that allows it; normal runs always refuse an empty file.
                </p>
              </div>
              <input type="file" accept=".csv,text/csv" aria-label="CSV file to upload"
                onChange={e => { setDangerFile(e.target.files?.[0] ?? null); setDangerStatus(''); }}
                className="block w-full text-xs text-slate-700 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border-0 file:text-xs file:font-semibold file:bg-slate-100 file:text-slate-700 hover:file:bg-slate-200" />
              {dangerFile && !isDangerUploading && (
                <p className="text-xs text-slate-500">Selected <span className="font-mono">{dangerFile.name}</span> ({dangerFile.size.toLocaleString()} bytes)</p>
              )}
              <button onClick={dangerUpload} disabled={!dangerFile || isDangerUploading}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 text-sm font-semibold rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-indigo-500 bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-40 disabled:cursor-not-allowed">
                <AlertTriangle className="w-3.5 h-3.5" aria-hidden /> {isDangerUploading ? 'Uploading…' : 'Upload to sync'}
              </button>
              {dangerStatus && (
                <div className={`p-3 rounded-lg text-xs ring-1 ${dangerStatus.startsWith('✅') ? 'bg-emerald-50 text-emerald-800 ring-emerald-200' : 'bg-rose-50 text-rose-800 ring-rose-200'}`}>{dangerStatus}</div>
              )}
            </div>
          </details>
        </div>
      </div>

      {/* Clear Stale Inventory Confirmation Dialog */}
      {showStaleCleanupDialog && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm overflow-y-auto h-full w-full z-50 flex items-center justify-center" onClick={cancelStaleCleanup}>
          <div className="relative bg-white rounded-2xl shadow-2xl max-w-md w-full mx-4 border border-slate-200" onClick={e => e.stopPropagation()}>
            <div className="p-6">
              <div className="flex items-center justify-center w-14 h-14 mx-auto bg-amber-100 rounded-2xl mb-5">
                <Trash2 className="w-7 h-7 text-amber-600" />
              </div>
              <div className="text-center">
                <h3 className="text-lg font-bold text-slate-800 mb-2">
                  Clean Up Stale Inventory?
                </h3>
                <p className="text-sm text-slate-500 mb-6 leading-relaxed">
                  This will remove consecutive groups for inactive events and orphaned inventory where events no longer exist.
                </p>
                <div className="flex justify-center gap-3">
                  <button
                    onClick={cancelStaleCleanup}
                    className="px-5 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-slate-400 transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={confirmStaleCleanup}
                    className="px-5 py-2.5 text-sm font-medium text-white bg-amber-500 hover:bg-amber-600 rounded-xl shadow-md focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-amber-500 transition-all"
                  >
                    Clean Up
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Auto-Stop Preview Dialog */}
      {showAutoDeletePreview && autoDeletePreview && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm overflow-y-auto h-full w-full z-50 flex items-center justify-center" onClick={() => setShowAutoDeletePreview(false)}>
          <div className="relative bg-white rounded-2xl shadow-2xl max-w-2xl w-full mx-4 max-h-[80vh] overflow-y-auto border border-slate-200" onClick={e => e.stopPropagation()}>
            <div className="px-6 py-4 border-b border-slate-100 bg-slate-50/50 flex items-center justify-between sticky top-0 rounded-t-2xl">
              <div className="flex items-center gap-2">
                <Eye className="w-4 h-4 text-slate-500" />
                <h3 className="text-sm font-bold text-slate-700 uppercase tracking-wide">Auto-Stop Preview</h3>
              </div>
              <button
                onClick={() => setShowAutoDeletePreview(false)}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
                aria-label="Close preview"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
            <div className="p-6">
              <div className="p-4 bg-slate-50 rounded-xl mb-5">
                <p className="text-sm text-slate-600 leading-relaxed">
                  Stop before event: <strong className="text-slate-800">{autoDeletePreview.stopBeforeMinutes} minutes</strong>
                  <br />
                  <span className="text-slate-500">Each event is checked against its venue&apos;s local timezone (auto-detected from venue/city/state).</span>
                  <br />
                  <span className="text-slate-500">Total events checked: <strong className="text-slate-700">{autoDeletePreview.totalEvents || '—'}</strong></span>
                  {(autoDeletePreview.fallbackCount ?? 0) > 0 && (
                    <>
                      <br />
                      <span className="text-amber-600 font-medium">{autoDeletePreview.fallbackCount} events using Eastern Time fallback — timezone could not be detected from venue</span>
                    </>
                  )}
                </p>
              </div>

              {autoDeletePreview.count === 0 ? (
                <div className="text-center py-10">
                  <div className="w-14 h-14 mx-auto bg-green-100 rounded-2xl flex items-center justify-center mb-4">
                    <svg className="w-7 h-7 text-green-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M5 13l4 4L19 7" /></svg>
                  </div>
                  <div className="text-lg font-bold text-slate-800 mb-1">No events to stop</div>
                  <p className="text-sm text-slate-500">
                    All events are still far enough from their event time.
                  </p>
                </div>
              ) : (
                <div>
                  <div className="mb-4">
                    <span className="inline-flex items-center px-3 py-1.5 rounded-xl text-sm font-semibold bg-red-100 text-red-800 border border-red-200">
                      {autoDeletePreview.count} events will be stopped &amp; inventory cleared
                    </span>
                  </div>

                  <div className="max-h-64 overflow-y-auto border border-slate-200 rounded-xl">
                    <table className="min-w-full divide-y divide-slate-200">
                      <thead className="bg-slate-50 sticky top-0">
                        <tr>
                          <th className="px-4 py-2.5 text-left text-xs font-bold text-slate-500 uppercase tracking-wide">Event ID</th>
                          <th className="px-4 py-2.5 text-left text-xs font-bold text-slate-500 uppercase tracking-wide">Event Name</th>
                          <th className="px-4 py-2.5 text-left text-xs font-bold text-slate-500 uppercase tracking-wide">Event Time</th>
                          <th className="px-4 py-2.5 text-left text-xs font-bold text-slate-500 uppercase tracking-wide">Venue</th>
                          <th className="px-4 py-2.5 text-left text-xs font-bold text-slate-500 uppercase tracking-wide">TZ</th>
                          <th className="px-4 py-2.5 text-left text-xs font-bold text-slate-500 uppercase tracking-wide">Local Now</th>
                          <th className="px-4 py-2.5 text-left text-xs font-bold text-slate-500 uppercase tracking-wide">Scraping</th>
                        </tr>
                      </thead>
                      <tbody className="bg-white divide-y divide-slate-100">
                        {autoDeletePreview.events.map((event: EventPreview, index: number) => (
                          <tr key={index} className="hover:bg-slate-50 transition-colors">
                            <td className="px-4 py-2.5 text-sm font-medium text-slate-800">{event.id}</td>
                            <td className="px-4 py-2.5 text-sm text-slate-700 max-w-[200px] truncate" title={event.name}>{event.name}</td>
                            <td className="px-4 py-2.5 text-sm text-slate-500 whitespace-nowrap">
                              {moment(event.dateTime).format('YYYY-MM-DD HH:mm')}
                            </td>
                            <td className="px-4 py-2.5 text-sm text-slate-500 max-w-[150px] truncate" title={event.venue}>{event.venue || '—'}</td>
                            <td className="px-4 py-2.5 text-sm">
                              <span className={`inline-flex px-2 py-0.5 rounded-lg text-xs font-semibold ${
                                event.detectedTimezone === 'N/A' ? 'bg-amber-100 text-amber-700' : 'bg-blue-100 text-blue-700'
                              }`}>
                                {event.detectedTimezone || 'N/A'}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 text-sm text-slate-500 whitespace-nowrap">{event.localTimeNow || '—'}</td>
                            <td className="px-4 py-2.5 text-sm">
                              <span className={`inline-flex px-2 py-0.5 rounded-lg text-xs font-semibold ${
                                event.isStopped ? 'bg-red-100 text-red-700' : 'bg-green-100 text-green-700'
                              }`}>
                                {event.isStopped ? 'Stopped' : 'Active'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="mt-4 p-4 bg-amber-50 border border-amber-200 rounded-xl">
                    <p className="text-amber-800 text-sm leading-relaxed">
                      <strong>Note:</strong> These events will have scraping stopped and their seat inventory cleared. Events themselves are kept in the database. Stopped event records auto-clear from the dashboard after 24 hours.
                    </p>
                  </div>

                  {(autoDeletePreview.fallbackEvents?.length ?? 0) > 0 && (
                    <div className="mt-4 p-4 bg-amber-50 border border-amber-200 rounded-xl">
                      <p className="text-amber-800 text-sm font-semibold mb-2">
                        Events using Eastern Time fallback (timezone not detected from venue):
                      </p>
                      <div className="max-h-32 overflow-y-auto text-sm text-amber-700">
                        {autoDeletePreview.fallbackEvents!.map((e, i) => (
                          <div key={i} className="py-1">
                            {e.id} — {e.name} — Venue: &quot;{e.venue || '(empty)'}&quot;
                          </div>
                        ))}
                      </div>
                      <p className="text-amber-600 text-xs mt-2">
                        Their venue text has no recognizable state, city, or venue name, so they stop on Eastern Time: up to 3 hours early for a West Coast event. Fix the venue text to use the real timezone.
                      </p>
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-end mt-6">
                <button
                  onClick={() => setShowAutoDeletePreview(false)}
                  className="px-5 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 transition-colors"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const SWITCH_TONE = { indigo: 'bg-indigo-600', amber: 'bg-amber-500', rose: 'bg-rose-500' } as const;

function Switch({ on, onChange, label, tone }: { on: boolean; onChange: () => void; label: string; tone: keyof typeof SWITCH_TONE }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={onChange}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-indigo-500 ${on ? SWITCH_TONE[tone] : 'bg-slate-300'}`}>
      <span className={`inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${on ? 'translate-x-6' : 'translate-x-1'}`} />
    </button>
  );
}

/** NLA protection: skip thin listings by row or by section, with a sentence saying what will be skipped. */
function NlaControls({ mode, min, onChange }: {
  mode: 'row' | 'section'; min: number;
  onChange: (c: Partial<{ minSeatFilterMode: 'row' | 'section'; minSeatFilter: number }>) => void;
}) {
  const seats = `${min} seat${min === 1 ? '' : 's'} or fewer`;
  return (
    <fieldset className="rounded-xl ring-1 ring-slate-200 p-3.5">
      <legend className="sr-only">NLA protection</legend>
      <p className="text-sm font-medium text-slate-800 flex items-center gap-1.5"><Shield className="w-3.5 h-3.5 text-slate-400" aria-hidden />Skip nearly sold-out seats</p>
      <p className="text-xs text-slate-600 mb-3">When only a few seats are left they often sell before we can buy them (no longer available, NLA). 0 turns this off.</p>

      <div role="radiogroup" aria-label="Count seats by" className="grid grid-cols-2 rounded-lg bg-slate-100 p-0.5 text-xs mb-3">
        {([['row', 'Count per listing'], ['section', 'Count per section']] as const).map(([m, label]) => (
          <button key={m} type="button" role="radio" aria-checked={mode === m}
            onClick={() => onChange({ minSeatFilterMode: m })}
            className={`py-1.5 rounded-md transition focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${mode === m ? 'bg-white text-slate-900 font-semibold shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>
            {label}
          </button>
        ))}
      </div>

      <label htmlFor="minSeatFilter" className="block text-xs font-medium text-slate-700 mb-1">{mode === 'row' ? 'Skip a listing that has' : 'Skip a section that has'}</label>
      <div className="flex items-center rounded-lg ring-1 ring-slate-300 focus-within:ring-2 focus-within:ring-indigo-500 bg-white">
        <span className="pl-3 text-sm text-slate-500" aria-hidden>&le;</span>
        <input id="minSeatFilter" type="number" min={0} max={100} value={min} aria-describedby="nla-summary"
          onChange={(e) => onChange({ minSeatFilter: Math.min(100, Math.max(0, parseInt(e.target.value) || 0)) })}
          className="w-full h-9 px-2 bg-transparent text-sm tabular-nums focus:outline-none" />
        <span className="pr-3 text-xs text-slate-500 whitespace-nowrap">seats or fewer</span>
      </div>

      <p id="nla-summary" aria-live="polite" className={`mt-3 text-xs rounded-lg px-3 py-2 ${min ? 'bg-indigo-50 text-indigo-900' : 'bg-slate-50 text-slate-600'}`}>
        {!min ? 'Off: nothing is skipped.' : mode === 'row' ? `Skips listings with ${seats}.` : `Skips every listing in sections with ${seats} in total.`}
      </p>
    </fieldset>
  );
}

function Section({ title, hint, icon, aside, children }: { title: string; hint?: string; icon: React.ReactNode; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="px-6 py-6">
      <div className="flex items-start justify-between gap-3 mb-4">
        <div>
          <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <span className="text-slate-400 [&>svg]:w-4 [&>svg]:h-4" aria-hidden>{icon}</span>{title}
          </h3>
          {hint && <p className="text-sm text-slate-600 mt-0.5">{hint}</p>}
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

function NumberField({ id, label, unit, hint, value, min, max, onChange }: {
  id: string; label: string; unit: string; hint?: string; value: number; min: number; max: number; onChange: (v: number) => void;
}) {
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-medium text-slate-600 mb-1">{label}</label>
      <div className="flex items-center rounded-lg ring-1 ring-slate-200 focus-within:ring-2 focus-within:ring-indigo-500 bg-white">
        <input type="number" id={id} value={value} min={min} max={max} onChange={(e) => onChange(parseInt(e.target.value))}
          className="w-full h-9 px-3 bg-transparent text-sm tabular-nums focus:outline-none" />
        <span className="pr-3 text-xs text-slate-400">{unit}</span>
      </div>
      {hint && <p className="text-xs text-slate-500 mt-1">{hint}</p>}
    </div>
  );
}

export default ExportCsvPage;