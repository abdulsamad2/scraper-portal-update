'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, ArrowLeft, CalendarDays, Globe, ListChecks, Loader, MapPin, RefreshCw, Save, Tag, Ticket } from 'lucide-react';
import { getTicketscomEvent, registerTicketscomEvent, updateEvent } from '@/actions/eventActions';
import { EventFormFields, FormField } from '@/components/ui/FormFields';
import { FormStatusMessages } from '@/components/ui/FormModes';
import { useNotifications } from '@/components/providers/NotificationProvider';
import { eventTypeOptions, useEventTypes } from '@/lib/useEventTypes';
import { ManageEventTypesButton } from '@/components/ui/EventTypeManager';
import { formatPerformance } from '@/lib/telecharge';
import {
  canonicalTicketscomUrl,
  isTicketscomUrl,
  TICKETSCOM_STATUS_LABELS,
  type TicketscomEventInfo,
} from '@/lib/ticketscom';

/**
 * Add / edit a tickets.com event — the same flow as the Telecharge and ATG forms,
 * for a site where every date is its own event.
 *
 * Paste an event URL and the form asks the tickets.com scraper what it is (which
 * also proves it is a real, upcoming event): name, venue, local date and time,
 * listing count. Enter a mapping ID and save. The server checks the URL again.
 *
 * Editing changes everything but the URL; the date follows tickets.com.
 */

type FormState = 'idle' | 'submitting' | 'success' | 'error';

type Lookup =
  | { status: 'idle' }
  | { status: 'loading'; url: string }
  | { status: 'loaded'; url: string; event: TicketscomEventInfo }
  | { status: 'error'; url: string; error: string };

interface TicketscomRow {
  _id: string;
  URL?: string;
  Event_Name?: string;
  Event_ID?: string;
  Venue?: string;
  Event_DateTime?: string;
  inHandDate?: string;
  mapping_id?: string;
  Zone?: string;
  Skip_Scraping?: boolean;
  priceIncreasePercentage?: number;
  standardMarkupAdjustment?: number;
  resaleMarkupAdjustment?: number;
  brokerMarkupAdjustment?: number;
  eventType?: string | null;
  ticketscom?: { status?: string; lastError?: string | null; eventCode?: string; eventId?: number; city?: string; state?: string };
}

const toDateInput = (iso?: string | null) => (iso ? new Date(iso).toISOString().slice(0, 10) : '');

/** The Ticketmaster form's default: the day before the event. */
function dayBefore(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  if (isNaN(d.getTime())) return '';
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

const inputClass =
  'w-full px-3 py-1.5 text-sm border border-gray-300 rounded-md focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none bg-white disabled:bg-gray-50';

export default function TicketscomEventForm({
  mode,
  initialData,
  initialUrl,
  onLeaveTicketscom,
  onCancel,
  onSuccess,
}: {
  mode: 'create' | 'edit';
  initialData?: TicketscomRow | null;
  /** Prefill the event URL (e.g. pasted on the general Add Event page). */
  initialUrl?: string;
  /** Called when the URL is changed to something that is not tickets.com. */
  onLeaveTicketscom?: (url: string) => void;
  onCancel: () => void;
  onSuccess: () => void;
}) {
  const notifications = useNotifications();
  const isEdit = mode === 'edit' && !!initialData?._id;

  const [url, setUrl] = useState(initialData?.URL || initialUrl || '');
  const [urlTouched, setUrlTouched] = useState(false);
  const [eventName, setEventName] = useState(initialData?.Event_Name || '');
  const [zone, setZone] = useState(initialData?.Zone || 'none');
  const [eventType, setEventType] = useState(initialData?.eventType || '');
  const eventTypes = useEventTypes();
  const [markup, setMarkup] = useState<number>(initialData?.priceIncreasePercentage ?? 35);
  const [stdAdj, setStdAdj] = useState<number>(initialData?.standardMarkupAdjustment ?? 0);
  const [resaleAdj, setResaleAdj] = useState<number>(initialData?.resaleMarkupAdjustment ?? 0);
  const [brokerAdj, setBrokerAdj] = useState<number>(initialData?.brokerMarkupAdjustment ?? 0);
  const [paused, setPaused] = useState<boolean>(initialData?.Skip_Scraping ?? true);
  const [inHand, setInHand] = useState(toDateInput(initialData?.inHandDate));
  const [mapping, setMapping] = useState(initialData?.mapping_id || '');
  const [state, setState] = useState<FormState>('idle');
  const [error, setError] = useState('');
  const [lookup, setLookup] = useState<Lookup>({ status: 'idle' });

  const submitting = state === 'submitting';
  const urlValid = isTicketscomUrl(url);
  const canonicalUrl = canonicalTicketscomUrl(url);

  const requestId = useRef(0);
  const loadEvent = useCallback(async (target: string) => {
    const id = ++requestId.current;
    setLookup({ status: 'loading', url: target });
    try {
      const result = await getTicketscomEvent(target);
      if (id !== requestId.current) return;
      if ('error' in result) setLookup({ status: 'error', url: target, error: result.error });
      else setLookup({ status: 'loaded', url: target, event: result.event });
    } catch (e) {
      if (id !== requestId.current) return;
      setLookup({ status: 'error', url: target, error: (e as Error).message || 'Could not load the event' });
    }
  }, []);

  // Check the event as soon as the URL is a tickets.com event URL: straight away
  // for a URL the form opened with, after a pause in typing otherwise. Editing
  // shows the stored row and does not ask.
  const firstLoad = useRef(true);
  useEffect(() => {
    const immediate = firstLoad.current;
    firstLoad.current = false;
    if (isEdit) return;
    if (!canonicalUrl) {
      requestId.current++;
      setLookup({ status: 'idle' });
      return;
    }
    if (lookup.status !== 'idle' && 'url' in lookup && lookup.url === canonicalUrl) return;
    const t = setTimeout(() => loadEvent(canonicalUrl), immediate ? 0 : 800);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canonicalUrl, isEdit]);

  const event = lookup.status === 'loaded' ? lookup.event : null;

  // Default the in-hand date to the day before, once the date is known.
  useEffect(() => {
    if (!isEdit && event?.Event_DateTime) setInHand(dayBefore(event.Event_DateTime));
  }, [event?.Event_DateTime, isEdit]);

  const handleUrlChange = (value: string) => {
    setUrl(value);
    // Leave for another site's form, but not mid-typing a tickets.com URL.
    if (onLeaveTicketscom && (!/tickets\.com/i.test(value) || /atgtickets/i.test(value))) onLeaveTicketscom(value);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setUrlTouched(true);

    if (!urlValid) return setError('Enter a tickets.com event URL, e.g. https://www.tickets.com/events/64A384');
    if (!(markup >= 0)) return setError('Markup percentage must be 0 or greater');
    if (!mapping.trim()) return setError('Enter a mapping ID');
    if (!inHand) return setError('Pick an in-hand date');
    if (!isEdit) {
      if (lookup.status === 'loading') return setError('Still checking the event on tickets.com…');
      if (lookup.status !== 'loaded') return setError(lookup.status === 'error' ? lookup.error : 'Check the event first');
      if (lookup.event.tracked) return setError('That tickets.com event is already registered.');
    }

    setState('submitting');
    setError('');

    const fields = {
      Event_Name: eventName.trim() || undefined,
      Zone: zone || 'none',
      eventType: eventType || null,
      priceIncreasePercentage: markup,
      standardMarkupAdjustment: stdAdj,
      resaleMarkupAdjustment: resaleAdj,
      brokerMarkupAdjustment: brokerAdj,
      Skip_Scraping: paused,
      inHandDate: inHand,
      mapping_id: mapping.trim(),
    };

    try {
      const result = isEdit
        ? await updateEvent(initialData!._id, fields as never)
        : await registerTicketscomEvent({ ...fields, URL: event?.url || canonicalUrl || url.trim() });
      if ((result as { error?: string })?.error) throw new Error((result as { error: string }).error);
      setState('success');
      notifications.actions.showNotification(
        'success',
        isEdit ? 'tickets.com event updated!' : `tickets.com event added${paused ? ' (paused)' : ' — scraping starts within a couple of minutes'}`
      );
      setTimeout(() => onSuccess(), 1500);
    } catch (err) {
      setError((err as Error).message || 'An unexpected error occurred');
      setState('error');
    }
  };

  const status = initialData?.ticketscom?.status;
  const shownDate = isEdit ? initialData?.Event_DateTime : event?.Event_DateTime;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-center gap-4 bg-white p-4 rounded-lg shadow">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="flex items-center gap-2 text-gray-600 hover:text-gray-900 p-2 rounded-lg hover:bg-gray-100 transition-colors"
            title="Back to events"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <h1 className="text-xl md:text-2xl font-bold text-gray-800 flex items-center gap-2">
              <Ticket className="w-6 h-6 text-amber-600" aria-hidden="true" />
              {isEdit ? 'Edit tickets.com Event' : 'Add tickets.com Event'}
            </h1>
            <p className="text-sm text-gray-500">
              {isEdit ? 'Update this event' : 'Track the resale listings of a tickets.com event'}
            </p>
          </div>
        </div>
      </div>

      <div className="bg-white rounded-lg shadow-lg p-6">
        {error && <FormStatusMessages.Error message={error} />}
        {state === 'success' && <FormStatusMessages.Success message={isEdit ? 'tickets.com event updated!' : 'Event added!'} />}

        {isEdit && (
          <div className="mb-6 grid grid-cols-2 md:grid-cols-4 gap-3 rounded-lg border border-gray-200 bg-gray-50 p-4 text-sm">
            <div>
              <div className="text-xs text-gray-500">Scraper status</div>
              <div className={`font-semibold ${status === 'active' ? 'text-green-700' : status === 'pending' || !status ? 'text-gray-700' : 'text-amber-700'}`}>
                {TICKETSCOM_STATUS_LABELS[status || 'pending'] || status}
              </div>
            </div>
            <div>
              <div className="text-xs text-gray-500">Event ID</div>
              <div className="font-mono text-gray-800">{initialData?.Event_ID || '—'}</div>
            </div>
            <div>
              <div className="text-xs text-gray-500">Venue</div>
              <div className="text-gray-800">
                {[initialData?.Venue, initialData?.ticketscom?.city, initialData?.ticketscom?.state].filter(Boolean).join(', ') || '—'}
              </div>
            </div>
            <div>
              <div className="text-xs text-gray-500">Date (from tickets.com)</div>
              <div className="text-gray-800">{shownDate ? formatPerformance(shownDate) : '—'}</div>
            </div>
            {initialData?.ticketscom?.lastError && (
              <div className="col-span-2 md:col-span-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-amber-800">
                {initialData.ticketscom.lastError}
              </div>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-6" noValidate>
          {/* Event URL + what tickets.com says about it */}
          <div>
            <FormField.Root>
              <FormField.Label htmlFor="tc-url" required>Event URL</FormField.Label>
              <div className="flex gap-2">
                <div className="flex-1">
                  <FormField.Input
                    id="tc-url"
                    name="URL"
                    type="url"
                    value={url}
                    // Status only changes on blur or when a lookup finishes: the
                    // input remounts on a status change and would drop focus mid-typing.
                    status={lookup.status === 'loaded' ? 'valid' : lookup.status === 'error' || (urlTouched && !urlValid) ? 'invalid' : 'untouched'}
                    error={!urlValid ? 'Enter a tickets.com event page, e.g. https://www.tickets.com/events/64A384' : undefined}
                    onChange={(e) => handleUrlChange(e.target.value)}
                    onBlur={() => setUrlTouched(true)}
                    // Arriving from the general Add Event page mid-typing: keep the caret in the field.
                    autoFocus={Boolean(initialUrl)}
                    onFocus={(e) => {
                      const end = e.target.value.length;
                      try {
                        e.target.setSelectionRange(end, end);
                      } catch {
                        // type="url" inputs do not support selection in every browser.
                      }
                    }}
                    disabled={submitting || isEdit}
                    placeholder="https://www.tickets.com/events/64A384"
                    icon={<Globe className="h-5 w-5 text-gray-400" />}
                  />
                </div>
                {!isEdit && (
                  <button
                    type="button"
                    onClick={() => canonicalUrl && loadEvent(canonicalUrl)}
                    disabled={!canonicalUrl || lookup.status === 'loading' || submitting}
                    className="inline-flex items-center gap-2 self-start px-3 py-2 text-sm font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 disabled:opacity-50"
                    title="Check the event on tickets.com"
                  >
                    <RefreshCw className={`w-4 h-4 ${lookup.status === 'loading' ? 'animate-spin' : ''}`} />
                    {lookup.status === 'loaded' ? 'Reload' : 'Check'}
                  </button>
                )}
              </div>
              <FormField.Help>
                {isEdit
                  ? 'The event cannot be changed — add a new event for a different one.'
                  : 'Open the event on tickets.com and copy its URL. It is checked automatically.'}
              </FormField.Help>
            </FormField.Root>

            {lookup.status === 'loading' && (
              <div className="mt-3 flex items-center gap-2 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-800">
                <Loader className="w-4 h-4 animate-spin" /> Checking the event on tickets.com… this usually takes a few seconds.
              </div>
            )}
            {lookup.status === 'error' && (
              <div className="mt-3 flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" /> {lookup.error}
              </div>
            )}
            {event && (
              <div
                className={`mt-3 flex flex-wrap items-center gap-x-6 gap-y-1 rounded-md border px-3 py-2 text-sm ${
                  event.tracked ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-green-200 bg-green-50 text-green-900'
                }`}
              >
                <span className="font-semibold">{event.title || event.eventCode}</span>
                {event.venue && (
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="w-4 h-4" /> {[event.venue, event.city, event.state].filter(Boolean).join(', ')}
                  </span>
                )}
                {event.Event_DateTime && (
                  <span className="inline-flex items-center gap-1">
                    <CalendarDays className="w-4 h-4" /> {formatPerformance(event.Event_DateTime)} (local)
                  </span>
                )}
                <span className="inline-flex items-center gap-1">
                  <ListChecks className="w-4 h-4" /> {event.listings} listing{event.listings === 1 ? '' : 's'}
                </span>
                {event.tracked && <span className="font-semibold">Already added</span>}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <FormField.Root>
              <FormField.Label htmlFor="tc-name">Event Name</FormField.Label>
              <FormField.Input
                id="tc-name"
                name="Event_Name"
                type="text"
                value={eventName}
                status="untouched"
                onChange={(e) => setEventName(e.target.value)}
                disabled={submitting}
                placeholder={event?.title || 'Filled in from tickets.com if left blank'}
                icon={<Tag className="h-5 w-5 text-gray-400" />}
              />
            </FormField.Root>

            <FormField.Root>
              <div className="flex items-center justify-between gap-2">
                <FormField.Label htmlFor="tc-type">Event Type</FormField.Label>
                <ManageEventTypesButton
                  disabled={submitting}
                  onCreated={setEventType}
                  onRenamed={(oldName, newName) => setEventType((v) => (v === oldName ? newName : v))}
                />
              </div>
              <select
                id="tc-type"
                value={eventType}
                onChange={(e) => setEventType(e.target.value)}
                disabled={submitting}
                className="w-full px-4 py-2 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none bg-white disabled:bg-gray-50"
              >
                <option value="">None</option>
                {eventTypeOptions(eventTypes, eventType).map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
              <FormField.Help>Optional — only used for filtering</FormField.Help>
            </FormField.Root>

            <FormField.Root>
              <FormField.Label htmlFor="tc-inhand" required>In-Hand Date</FormField.Label>
              <input id="tc-inhand" type="date" value={inHand} onChange={(e) => setInHand(e.target.value)} disabled={submitting} className={`${inputClass} ${inHand ? '' : 'border-red-400'}`} />
              <FormField.Help>Defaults to the day before</FormField.Help>
            </FormField.Root>

            <FormField.Root>
              <FormField.Label htmlFor="tc-mapping" required>Event Mapping ID</FormField.Label>
              <input id="tc-mapping" type="text" value={mapping} onChange={(e) => setMapping(e.target.value)} disabled={submitting} placeholder="Mapping ID" className={`${inputClass} ${mapping.trim() ? '' : 'border-red-400'}`} />
              <FormField.Help>Used to join this event into the CSV</FormField.Help>
            </FormField.Root>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <EventFormFields.Zone
              name="Zone"
              value={zone}
              status="untouched"
              onChange={(e) => setZone(e.target.value)}
              onBlur={() => {}}
              disabled={submitting}
            />
            <EventFormFields.PriceIncrease
              name="priceIncreasePercentage"
              value={markup as never}
              status={markup >= 0 ? 'untouched' : 'invalid'}
              error="Please enter a valid percentage (0 or greater)"
              onChange={(e) => setMarkup(Number(e.target.value))}
              onBlur={() => {}}
              disabled={submitting}
            />
            <EventFormFields.MarkupAdjustments
              standardAdj={stdAdj}
              resaleAdj={resaleAdj}
              brokerAdj={brokerAdj}
              defaultPct={markup}
              onStandardChange={setStdAdj}
              onResaleChange={setResaleAdj}
              onBrokerChange={setBrokerAdj}
              disabled={submitting}
            />
            <EventFormFields.SkipScraping
              name="Skip_Scraping"
              checked={paused}
              onChange={(e) => setPaused(e.target.checked)}
              disabled={submitting}
            />
          </div>
          <p className="-mt-3 text-xs text-gray-500">tickets.com listings are resale from brokers: the Broker adjustment applies to them.</p>

          <div className="flex items-center justify-end space-x-4 pt-4 border-t mt-6">
            <button
              type="button"
              onClick={onCancel}
              className="px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
              disabled={submitting}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || (!isEdit && (lookup.status !== 'loaded' || Boolean(event?.tracked)))}
              className={`flex items-center gap-2 px-5 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 transition-colors disabled:opacity-60 ${submitting ? 'cursor-not-allowed' : ''}`}
            >
              {submitting ? (
                <>
                  <Loader className="w-4 h-4 animate-spin" />
                  {isEdit ? 'Updating...' : 'Adding...'}
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" />
                  {isEdit ? 'Update Event' : 'Start Tracking'}
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
