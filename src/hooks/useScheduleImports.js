import React from 'react';
import useModal from './useModal';
import useToast from './useToast';
import { scheduleContentKey, withOperatorScheduleSettings } from '../../shared/scheduleUtils.js';

const SOURCE_CHECK_MS = 5 * 60_000;
const FOCUS_CHECK_MIN_GAP_MS = 60_000;
const REVIEW_STEP = 3;

/**
 * Offers schedules sent from other apps in Timer Control: a schedule link
 * (lyricdisplay://import-schedule) as soon as it arrives, and the schedule
 * source's current schedule when it differs from the loaded one. Nothing is
 * loaded without the operator choosing Load or Review; a declined schedule is
 * not offered again until it changes. While a schedule runs, a different
 * service waits until it ends, but changes to the running one are offered.
 */
export default function useScheduleImports({ currentSchedule, scheduleRunning, applySchedule, openScheduleCreator }) {
  const { showModal } = useModal();
  const { showToast } = useToast();
  const api = typeof window !== 'undefined' ? window.electronAPI?.scheduleImport : null;

  const latest = React.useRef({ currentSchedule, scheduleRunning, applySchedule, openScheduleCreator });
  latest.current = { currentSchedule, scheduleRunning, applySchedule, openScheduleCreator };
  const prompting = React.useRef(false);
  const declined = React.useRef(new Set());
  const lastSourceCheck = React.useRef(0);

  const offer = React.useCallback(async ({ schedule, settings, origin }) => {
    const { currentSchedule: current, scheduleRunning: running } = latest.current;
    const updating = running && normalizeTitle(current?.title) === normalizeTitle(schedule.title);
    const count = schedule.items.length;
    const summary = `${schedule.title} · ${count} ${count === 1 ? 'item' : 'items'}`;
    const result = await showModal({
      title: updating ? 'Schedule updated' : (origin === 'source' ? 'Today’s schedule is ready' : 'Load this schedule?'),
      description: running
        ? `${summary}. A schedule is running; the item on now keeps going if it is still in this schedule.`
        : summary,
      variant: running ? 'warn' : 'info',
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
      if (result === 'load') await latest.current.applySchedule(merged);
      else latest.current.openScheduleCreator({ initialSchedule: merged, initialStep: REVIEW_STEP });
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

  const checkSource = React.useCallback(async () => {
    if (!api?.checkSource || prompting.current) return;
    lastSourceCheck.current = Date.now();
    const result = await api.checkSource().catch(() => null);
    if (result?.status !== 'ok' || prompting.current) return;

    const key = scheduleContentKey(result.schedule);
    const { currentSchedule: current, scheduleRunning: running } = latest.current;
    if (key === scheduleContentKey(current) || declined.current.has(key)) return;
    if (running && normalizeTitle(current?.title) !== normalizeTitle(result.schedule.title)) return;

    prompting.current = true;
    try {
      const choice = await offer({ ...result, origin: 'source' });
      if (choice !== 'load') declined.current.add(key);
    } finally {
      prompting.current = false;
    }
  }, [api, offer]);

  // Subscribed once: the timers must not restart while Timer Control re-renders every second.
  const handlers = React.useRef({ takeLink, checkSource });
  handlers.current = { takeLink, checkSource };
  React.useEffect(() => {
    if (!api) return undefined;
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
  }, [api]);

  return { checkScheduleSource: checkSource };
}

const normalizeTitle = (title) => String(title || '').trim().toLowerCase();
