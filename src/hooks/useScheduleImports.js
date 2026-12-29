import React from 'react';
import useModal from './useModal';
import useToast from './useToast';
import { compareSourceSchedule, scheduleContentKey, scheduleSourceHost, withOperatorScheduleSettings } from '../../shared/scheduleUtils.js';

const SOURCE_CHECK_MS = 5 * 60_000;
const FOCUS_CHECK_MIN_GAP_MS = 60_000;
const REVIEW_STEP = 3;

/**
 * Offers schedules sent from other apps in Timer Control: a schedule link
 * (lyricdisplay://import-schedule) as soon as it arrives, and the schedule
 * source's current schedule when it differs from the loaded one as it was received
 * (`receivedKey`), so edits made here are not taken for an update. Nothing is
 * loaded without the operator choosing Load or Review; a declined schedule is
 * not offered again until it changes. While a schedule runs, a different
 * service waits until it ends, but changes to the running one are offered.
 *
 * `checkScheduleSource({ manual: true })` is the Schedule source window's
 * Check now: it offers the schedule even if it was declined, was edited here since
 * it loaded, or a different service is running, and says so when there is nothing to offer.
 * `sourceStatus` is the saved source and its latest check, for the header icon.
 */
export default function useScheduleImports({ currentSchedule, receivedKey, onScheduleReceived, scheduleRunning, applySchedule, openScheduleCreator }) {
  const { showModal } = useModal();
  const { showToast } = useToast();
  const api = typeof window !== 'undefined' ? window.electronAPI?.scheduleImport : null;

  const latest = React.useRef({ currentSchedule, receivedKey, onScheduleReceived, scheduleRunning, applySchedule, openScheduleCreator });
  latest.current = { currentSchedule, receivedKey, onScheduleReceived, scheduleRunning, applySchedule, openScheduleCreator };
  const prompting = React.useRef(false);
  const declined = React.useRef(new Set());
  const lastSourceCheck = React.useRef(0);
  // A refused token is said once, not every five minutes; it is said again after it works.
  const warnedRefused = React.useRef(false);
  const [sourceStatus, setSourceStatus] = React.useState({ url: '', lastCheck: null });

  const refreshSourceStatus = React.useCallback(async () => {
    const source = await api?.getSource?.().catch(() => null);
    setSourceStatus({ url: source?.url || '', lastCheck: source?.lastCheck || null });
  }, [api]);

  const offer = React.useCallback(async ({ schedule, settings, origin, from = '', edited = false }) => {
    const { currentSchedule: current, scheduleRunning: running } = latest.current;
    const updating = running && normalizeTitle(current?.title) === normalizeTitle(schedule.title);
    const count = schedule.items.length;
    const summary = [schedule.title, `${count} ${count === 1 ? 'item' : 'items'}`, from ? `from ${from}` : ''].filter(Boolean).join(' · ');
    const title = updating ? 'Schedule updated' : (origin === 'source' ? 'Today’s schedule is ready' : 'Load this schedule?');
    const notes = [
      edited ? 'It hasn’t changed since you loaded it; loading it again replaces the edits you made here.' : '',
      running ? 'A schedule is running; the item on now keeps going if it is still in this schedule.' : '',
    ].filter(Boolean);
    const result = await showModal({
      title: edited ? 'Load the original schedule again?' : title,
      description: notes.length > 0 ? `${summary}. ${notes.join(' ')}` : summary,
      variant: running || edited ? 'warn' : 'info',
      size: 'sm',
      actions: [
        { label: origin === 'source' ? 'Not now' : 'Cancel', value: 'cancel', variant: 'outline' },
        { label: 'Review', value: 'review', variant: 'outline' },
        { label: updating ? 'Apply' : 'Load', value: 'load', variant: 'default', autoFocus: true },
      ],
    });
    // Merged when the operator chooses, so a Timer Control window that a link has just opened
    // uses the operator's saved settings rather than the defaults it shows before they load.
    if (result === 'load' || result === 'review') {
      const merged = withOperatorScheduleSettings(schedule, latest.current.currentSchedule, settings);
      const received = { receivedKey: scheduleContentKey(schedule) };
      if (result === 'load') await latest.current.applySchedule(merged, received);
      else latest.current.openScheduleCreator({ initialSchedule: merged, initialStep: REVIEW_STEP, ...received });
    }
    return result;
  }, [showModal]);

  const takeLink = React.useCallback(async () => {
    if (!api?.take || prompting.current) return;
    const pending = await api.take().catch(() => null);
    if (!pending) return;
    if (pending.error) {
      showToast({ title: 'Could not open schedule', message: pending.error, variant: 'error' });
      return;
    }
    prompting.current = true;
    try {
      await offer({ ...pending, origin: 'link' });
    } finally {
      prompting.current = false;
    }
    // Another link may have arrived while this one was on screen.
    void takeLink();
  }, [api, offer, showToast]);

  const checkSource = React.useCallback(async ({ manual = false } = {}) => {
    if (!api?.checkSource || prompting.current) return;
    lastSourceCheck.current = Date.now();
    const result = await api.checkSource().catch(() => null);
    if (!result || result.status === 'unconfigured') return;
    setSourceStatus((current) => ({ ...current, lastCheck: result.lastCheck || current.lastCheck }));
    const tell = (toast) => { if (manual) showToast(toast); };

    if (result.status === 'unauthorized') {
      if (manual || !warnedRefused.current) {
        showToast({ title: 'Schedule source refused the access token', message: 'Open Schedule source (the cloud icon) to update it.', variant: 'error', duration: 8000 });
      }
      warnedRefused.current = true;
      return;
    }
    if (result.status === 'ok' || result.status === 'none') warnedRefused.current = false;
    if (result.status === 'none') return tell({ title: 'Nothing published for today yet', variant: 'info' });
    if (result.status !== 'ok') return tell({ title: 'Could not check the schedule source', message: result.message, variant: 'error' });
    if (prompting.current) return;

    const key = scheduleContentKey(result.schedule);
    const { currentSchedule: current, scheduleRunning: running } = latest.current;
    const comparison = compareSourceSchedule(result.schedule, current, latest.current.receivedKey);
    if (comparison === 'loaded') {
      // However it was loaded (a file, the wizard, an earlier version), later edits are now recognised as edits.
      latest.current.onScheduleReceived?.(key);
      return tell({ title: 'Already loaded', message: result.schedule.title, variant: 'success' });
    }
    if (!manual && (comparison === 'edited' || declined.current.has(key))) return;
    if (!manual && running && normalizeTitle(current?.title) !== normalizeTitle(result.schedule.title)) return;

    prompting.current = true;
    try {
      const source = await api.getSource?.().catch(() => null);
      const choice = await offer({ ...result, origin: 'source', from: scheduleSourceHost(source?.url), edited: comparison === 'edited' });
      if (choice === 'load') declined.current.delete(key);
      else declined.current.add(key);
    } finally {
      prompting.current = false;
    }
  }, [api, offer, showToast]);

  // Subscribed once: the timers must not restart while Timer Control re-renders every second.
  const handlers = React.useRef({ takeLink, checkSource });
  handlers.current = { takeLink, checkSource };
  React.useEffect(() => {
    if (!api) return undefined;
    void refreshSourceStatus();
    const takeLinkNow = () => { void handlers.current.takeLink(); };
    const checkSourceNow = () => { void handlers.current.checkSource(); };
    takeLinkNow();
    const offPending = api.onPending?.(takeLinkNow);
    const firstCheck = window.setTimeout(checkSourceNow, 3_000);
    const interval = window.setInterval(checkSourceNow, SOURCE_CHECK_MS);
    const onFocus = () => {
      if (Date.now() - lastSourceCheck.current >= FOCUS_CHECK_MIN_GAP_MS) checkSourceNow();
    };
    window.addEventListener('focus', onFocus);
    return () => {
      offPending?.();
      window.clearTimeout(firstCheck);
      window.clearInterval(interval);
      window.removeEventListener('focus', onFocus);
    };
  }, [api, refreshSourceStatus]);

  return { checkScheduleSource: checkSource, sourceStatus, refreshSourceStatus };
}

const normalizeTitle = (title) => String(title || '').trim().toLowerCase();
