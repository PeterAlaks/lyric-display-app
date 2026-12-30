import React from 'react';
import { CalendarClock, CloudDownload, Settings2 } from 'lucide-react';
import { useControlSocket } from '../context/ControlSocketProvider';
import useModal from '../hooks/useModal';
import useSharedTimer from '../hooks/useSharedTimer';
import useToast from '../hooks/useToast';
import useScheduleImports from '../hooks/useScheduleImports';
import {
  DEFAULT_TIMER_CONTROL_SETTINGS,
  DEFAULT_TIMER_DISPLAY,
  applyScheduleItemDuration,
  formatGlobalClock,
  getRemainingMs,
  getTimerDisplay,
  getTimerIntensity,
  getTimerProgress,
  minutesToMs,
  normalizeTimerControlSettings,
  secondsToMs,
  shouldFlashTimerDisplay,
  shouldShowGlobalClockDuringPause,
  splitClockPeriod,
} from '../utils/timerUtils';
import { paintToCss } from '../utils/paint';
import useLyricsStore from '../context/LyricsStore';
import {
  normalizeTransitionAnimation,
  normalizeTransitionDuration,
} from '../../shared/transitionSettings.js';
import {
  TIMER_SCHEDULE_STORAGE_KEY,
  clearTimerScheduleSettings,
  readTimerScheduleSnapshot,
  saveTimerScheduleSnapshot,
} from '../utils/timerScheduleStorage.js';
import { useDarkModeState, useTimerControlSettings, useTimerDisplaySettings } from '../hooks/useStoreSelectors';
import useAutoFitText, { getTextFitShape } from '../hooks/useAutoFitText';
import { createTimerRenderClock } from '../utils/timerRenderClock.js';
import TimerControlLayout from './TimerControlLayout';
import { isCommandFocusProtected } from '../../shared/commandSafetyPolicy.js';
import {
  assignScheduleItemDuration,
  calculateScheduleProjection,
  formatScheduleDurationSummary,
  normalizeScheduleDocument,
  resolveScheduleOccurrence,
  resolveScheduleTime,
  SCHEDULE_START_GRACE_MS,
} from '../../shared/scheduleUtils.js';
import { getFormattingLocale } from '../lib/i18n';

const PERIOD_STYLE = {
  fontSize: '0.42em',
  marginLeft: '0.12em',
  verticalAlign: 'baseline',
  lineHeight: 1,
};

const formatScheduleClock = (timestamp) => new Intl.DateTimeFormat(getFormattingLocale(), {
  hour: 'numeric',
  minute: '2-digit',
}).format(new Date(timestamp));

const timestampToTimeOfDay = (timestamp) => {
  const numeric = Number(timestamp);
  if (!Number.isFinite(numeric) || numeric <= 0) return '';
  const date = new Date(numeric);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
};

const usePreviewClock = (enabled, intervalMs = 1000) => {
  const [now, setNow] = React.useState(Date.now());

  React.useEffect(() => {
    if (!enabled) return;
    setNow(Date.now());
    const interval = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(interval);
  }, [enabled, intervalMs]);

  return now;
};

const usePageVisible = () => {
  const getVisible = React.useCallback(() => {
    if (typeof document === 'undefined') return true;
    return document.visibilityState !== 'hidden';
  }, []);
  const [visible, setVisible] = React.useState(getVisible);

  React.useEffect(() => {
    const updateVisible = () => setVisible(getVisible());
    document.addEventListener('visibilitychange', updateVisible);
    updateVisible();

    return () => {
      document.removeEventListener('visibilitychange', updateVisible);
    };
  }, [getVisible]);

  return visible;
};

/**
 * The preview's clock: it re-renders on the same timer-second boundaries as the projected time
 * display, so both change digits together every second whether or not this window has focus.
 * Only this memoized preview re-renders, never the whole module. A minimized window renders
 * nothing and catches up the moment it is shown again.
 */
const useTimerPreviewNow = (timerState, enabled) => {
  const [now, setNow] = React.useState(Date.now);
  const pageVisible = usePageVisible();
  const timerStateRef = React.useRef(timerState);

  React.useEffect(() => {
    timerStateRef.current = timerState;
  }, [timerState]);

  React.useEffect(() => {
    if (!enabled || !pageVisible) return undefined;
    return createTimerRenderClock({
      getTimerState: () => timerStateRef.current,
      activeRenderIntervalMs: 1000,
      setIntervalFn: window.setInterval.bind(window),
      clearIntervalFn: window.clearInterval.bind(window),
      onRender: setNow,
    });
  }, [enabled, pageVisible, timerState.paused, timerState.running, timerState.status]);

  return now;
};

const TimerPreview = React.memo(({ timerState, displaySettings, scheduleMode = false, scheduleItems = [] }) => {
  const showSecondaryText = displaySettings.showSecondaryText !== false;
  const needsClock = timerState.running || timerState.paused || displaySettings.showGlobalClock;
  const now = useTimerPreviewNow(timerState, needsClock);
  const displayValue = React.useMemo(() => getTimerDisplay(timerState, now), [timerState, now]);
  const intensity = React.useMemo(() => getTimerIntensity(timerState, now), [timerState, now]);
  const progress = React.useMemo(() => getTimerProgress(timerState, now), [timerState, now]);
  const flashing = shouldFlashTimerDisplay(timerState, displaySettings, now);
  const accent = intensity === 'critical' ? '#EF4444' : intensity === 'warning' ? '#F59E0B' : displaySettings.accentColor;
  const globalClockValue = React.useMemo(() => formatGlobalClock(now, {
    clockHour12: displaySettings.clockHour12,
    clockShowSeconds: displaySettings.clockShowSeconds,
    clockShowPeriod: displaySettings.clockShowPeriod,
  }), [displaySettings.clockHour12, displaySettings.clockShowPeriod, displaySettings.clockShowSeconds, now]);
  const globalClockParts = React.useMemo(() => splitClockPeriod(globalClockValue), [globalClockValue]);
  const showPausedGlobalClock = shouldShowGlobalClockDuringPause(timerState);
  const previewHasActiveSchedule = (timerState.running || timerState.paused)
    && Array.isArray(timerState.sets)
    && timerState.sets.length > 0;
  const nextScheduleIndex = previewHasActiveSchedule
    ? timerState.activeSetIndex + 1
    : 0;
  const nextScheduleItem = scheduleItems[nextScheduleIndex] || null;
  const previewValue = showPausedGlobalClock ? globalClockParts.time : displayValue;
  const autoFitEnabled = displaySettings.timerFontSizeMode !== 'manual';
  const previewFitKey = React.useMemo(() => [
    'timer-control-preview',
    getTextFitShape(previewValue),
    showPausedGlobalClock && globalClockParts.period ? 'with-period' : 'without-period',
    displaySettings.timerFontFamily,
    displaySettings.timerBold ? '700' : '400',
    displaySettings.timerItalic ? 'italic' : 'normal',
    displaySettings.timerUnderline ? 'underline' : 'none',
  ].join('|'), [
    displaySettings.timerBold,
    displaySettings.timerFontFamily,
    displaySettings.timerItalic,
    displaySettings.timerUnderline,
    globalClockParts.period,
    previewValue,
    showPausedGlobalClock,
  ]);
  const { containerRef, textRef, fontSize: autoFontSize } = useAutoFitText({
    enabled: autoFitEnabled,
    fitKey: previewFitKey,
  });
  const previewFontSize = autoFitEnabled
    ? (autoFontSize || 64)
    : (Number(displaySettings.timerFontSize) || 180);
  const previewJustifyContent = displaySettings.timerAlign === 'left'
    ? 'flex-start'
    : displaySettings.timerAlign === 'right'
      ? 'flex-end'
      : 'center';

  return (
    <div className="space-y-3">
      <div
        className="flex aspect-video max-h-[48vh] min-h-64 w-full min-w-0 flex-col items-center overflow-hidden rounded-md px-6"
        style={{ background: paintToCss(displaySettings.backgroundPaint, displaySettings.backgroundColor || '#000000') }}
      >
        {showSecondaryText && (
          <div className="mb-4 mt-6 shrink-0 text-xs font-semibold" style={{ color: accent }}>
            {showPausedGlobalClock ? 'Current Time' : (timerState.phase === 'indicator' ? timerState.indicatorLabel : (timerState.label || displaySettings.label))}
          </div>
        )}
        <div
          ref={containerRef}
          className="flex min-h-0 w-full flex-1 items-center overflow-hidden"
          style={{ justifyContent: previewJustifyContent }}
        >
          <span
            ref={textRef}
            className="inline-block shrink-0 leading-none"
            style={{
              color: intensity === 'critical' ? '#EF4444' : displaySettings.textColor,
              fontFamily: displaySettings.timerFontFamily,
              fontSize: `${previewFontSize}px`,
              fontWeight: displaySettings.timerBold ? 700 : 400,
              fontStyle: displaySettings.timerItalic ? 'italic' : 'normal',
              textDecoration: displaySettings.timerUnderline ? 'underline' : 'none',
              textAlign: displaySettings.timerAlign,
              fontVariantNumeric: 'tabular-nums',
              fontFeatureSettings: '"tnum" 1, "lnum" 1',
              whiteSpace: 'nowrap',
              animation: flashing ? 'timerPulse 1s infinite' : 'none',
            }}
          >
            {previewValue}
            {showPausedGlobalClock && globalClockParts.period && <span style={PERIOD_STYLE}>{globalClockParts.period}</span>}
          </span>
        </div>
        {showSecondaryText && !showPausedGlobalClock && timerState.sets?.length > 1 && (
          <div className="mt-4 shrink-0 text-xs text-white/70">
            {timerState.activeSetIndex + 1} of {timerState.sets.length}
          </div>
        )}
        {displaySettings.showProgress && !showPausedGlobalClock && (
          <div className="mb-6 mt-8 h-2 w-full shrink-0 overflow-hidden rounded-full bg-white/15">
            <div className="h-full rounded-full" style={{ width: `${progress * 100}%`, backgroundColor: accent }} />
          </div>
        )}
      </div>

      {scheduleMode && (
        <div
          className="flex w-full items-center justify-between gap-6 rounded-md border px-6 py-4"
          style={{
            background: paintToCss(displaySettings.backgroundPaint, displaySettings.backgroundColor || '#000000'),
            borderColor: 'rgba(255,255,255,0.14)',
          }}
        >
          <span className="shrink-0 text-xs font-semibold uppercase tracking-wide text-white/55">Next Schedule Item</span>
          <span className="min-w-0 text-right">
            <span className="block truncate text-sm font-semibold text-white/85">
              {nextScheduleItem?.label || (scheduleItems.length > 0 ? 'End of schedule' : 'No schedule loaded')}
            </span>
            {/* Who leads it, or other operator notes (e.g. sent from a church dashboard); never projected. */}
            {nextScheduleItem?.notes && (
              <span className="mt-0.5 block truncate text-xs text-white/65" title={nextScheduleItem.notes}>
                {nextScheduleItem.notes}
              </span>
            )}
            {nextScheduleItem && (
              <span className="mt-0.5 block text-xs text-white/45">
                Item {nextScheduleIndex + 1} of {scheduleItems.length}
              </span>
            )}
          </span>
        </div>
      )}

      {showSecondaryText && displaySettings.showGlobalClock && !showPausedGlobalClock && (
        <div
          className="flex w-full items-center justify-between rounded-md border px-6 py-4"
          style={{
            background: paintToCss(displaySettings.backgroundPaint, displaySettings.backgroundColor || '#000000'),
            borderColor: 'rgba(255,255,255,0.14)',
          }}
        >
          <span className="text-xs font-semibold uppercase tracking-wide text-white/55">Global Time</span>
          <span
            className="font-mono text-2xl font-semibold text-white/80"
            style={{
              fontVariantNumeric: 'tabular-nums',
              fontFeatureSettings: '"tnum" 1, "lnum" 1',
            }}
          >
            {globalClockParts.time}
            {globalClockParts.period && <span style={PERIOD_STYLE}>{globalClockParts.period}</span>}
          </span>
        </div>
      )}
    </div>
  );
});

TimerPreview.displayName = 'TimerPreview';

const TimerControlModule = () => {
  const {
    emitStageTimerUpdate,
    ready: controlReady,
    isConnected: controlConnected,
    authStatus: controlAuthStatus,
  } = useControlSocket();
  const { showModal } = useModal();
  const { showToast } = useToast();
  const { darkMode } = useDarkModeState();
  const { settings: timerControlSettings, updateSettings: updateTimerControlSettings } = useTimerControlSettings();
  const { settings: timerDisplaySettings, updateSettings: updateTimerDisplaySettings } = useTimerDisplaySettings();
  const appearanceTransitions = useLyricsStore((state) => state.appearanceTransitions);
  const { timerState, actions } = useSharedTimer({
    emitTimerUpdate: emitStageTimerUpdate,
    controller: true,
    tickIntervalMs: 1000,
    renderTickIntervalMs: null,
  });
  const { commitTimerState } = actions;
  const latestTimerStateRef = React.useRef(timerState);
  const latestDisplaySettingsRef = React.useRef(null);
  const scheduleClearedDuringRunRef = React.useRef(false);
  const controlSettings = timerControlSettings || DEFAULT_TIMER_CONTROL_SETTINGS;
  const latestControlSettingsRef = React.useRef(controlSettings);
  const liveControlReady = Boolean(controlReady && controlConnected && controlAuthStatus === 'authenticated');
  const liveControlReadyRef = React.useRef(liveControlReady);

  React.useEffect(() => {
    liveControlReadyRef.current = liveControlReady;
  }, [liveControlReady]);

  React.useEffect(() => {
    const handleTimerRejected = (event) => {
      showToast({
        title: 'Timer update not applied',
        message: event?.detail?.reason || 'The timer changed on another controller. The latest state has been restored.',
        variant: 'warning',
      });
    };
    window.addEventListener('stage-timer-rejected', handleTimerRejected);
    return () => window.removeEventListener('stage-timer-rejected', handleTimerRejected);
  }, [showToast]);

  const {
    mode,
    durationMinutes,
    targetTime,
    targetHourFormat,
    warningSeconds,
    criticalSeconds,
    overrunMode,
    showGlobalClockDuringPause,
    useSets,
    sets = DEFAULT_TIMER_CONTROL_SETTINGS.sets,
    autoStartNext,
    indicatorEnabled,
    indicatorSeconds,
    indicatorLabel,
    scheduleTitle,
    scheduleEventStartTime,
    scheduleEventDate,
    scheduleScheduledStartAt,
    scheduleIdealEndTime,
    scheduleReceivedKey,
    scheduleShowGlobalTimeDuringManualItems,
    scheduleNotificationsEnabled,
  } = controlSettings;

  React.useEffect(() => {
    latestControlSettingsRef.current = controlSettings;
  }, [controlSettings]);

  const restoredScheduleRef = React.useRef(false);
  React.useEffect(() => {
    if (restoredScheduleRef.current) return;
    restoredScheduleRef.current = true;

    const storedSchedule = readTimerScheduleSnapshot();
    if (!storedSchedule) {
      if (controlSettings.sets?.length > 0) saveTimerScheduleSnapshot(controlSettings);
      return;
    }

    const currentHasSchedule = Array.isArray(controlSettings.sets) && controlSettings.sets.length > 0;
    const storedIsNewer = Number(storedSchedule.settingsUpdatedAt) > Number(controlSettings.settingsUpdatedAt || 0);
    if (!currentHasSchedule || storedIsNewer) {
      latestControlSettingsRef.current = normalizeTimerControlSettings({
        ...controlSettings,
        ...storedSchedule,
      });
      updateTimerControlSettings(storedSchedule);
    } else {
      saveTimerScheduleSnapshot(controlSettings);
    }
  }, [controlSettings, updateTimerControlSettings]);

  React.useEffect(() => {
    const handleScheduleStorage = (event) => {
      if (event.key !== TIMER_SCHEDULE_STORAGE_KEY) return;

      if (!event.newValue) {
        const currentTimer = latestTimerStateRef.current;
        scheduleClearedDuringRunRef.current = Boolean(
          (currentTimer?.running || currentTimer?.paused) && currentTimer?.sets?.length > 0
        );
        const clearedSettings = clearTimerScheduleSettings(
          latestControlSettingsRef.current,
          Date.now(),
        );
        latestControlSettingsRef.current = clearedSettings;
        updateTimerControlSettings(clearedSettings, { touch: false });
        return;
      }

      const storedSchedule = readTimerScheduleSnapshot();
      if (!storedSchedule) return;
      const currentUpdatedAt = Number(latestControlSettingsRef.current?.settingsUpdatedAt) || 0;
      const incomingUpdatedAt = Number(storedSchedule.settingsUpdatedAt) || 0;
      if (incomingUpdatedAt < currentUpdatedAt) return;
      latestControlSettingsRef.current = normalizeTimerControlSettings({
        ...latestControlSettingsRef.current,
        ...storedSchedule,
      });
      updateTimerControlSettings(storedSchedule, { touch: false });
    };

    window.addEventListener('storage', handleScheduleStorage);
    return () => window.removeEventListener('storage', handleScheduleStorage);
  }, [updateTimerControlSettings]);

  const setTimerControlSettings = React.useCallback((partial) => {
    const nextSettings = {
      ...latestControlSettingsRef.current,
      ...partial,
      settingsUpdatedAt: Date.now(),
    };
    latestControlSettingsRef.current = nextSettings;
    saveTimerScheduleSnapshot(nextSettings);
    updateTimerControlSettings(partial);
  }, [updateTimerControlSettings]);

  const applyTimerControlSettings = React.useCallback((partial) => {
    setTimerControlSettings(partial);

    const current = latestTimerStateRef.current;
    const isActive = current.running || current.paused;
    if (!isActive) return;

    const liveUpdates = {};
    if (Object.prototype.hasOwnProperty.call(partial, 'warningSeconds')) {
      liveUpdates.warningMs = secondsToMs(partial.warningSeconds);
    }
    if (Object.prototype.hasOwnProperty.call(partial, 'criticalSeconds')) {
      liveUpdates.criticalMs = secondsToMs(partial.criticalSeconds);
    }
    if (Object.prototype.hasOwnProperty.call(partial, 'overrunMode')) {
      liveUpdates.overrunMode = Boolean(partial.overrunMode);
      if (partial.overrunMode === false) {
        liveUpdates.overrunStartedAt = null;
      }
    }
    if (Object.prototype.hasOwnProperty.call(partial, 'showGlobalClockDuringPause')) {
      liveUpdates.showGlobalClockDuringPause = Boolean(partial.showGlobalClockDuringPause);
    }
    if (Object.prototype.hasOwnProperty.call(partial, 'autoStartNext')) {
      liveUpdates.autoStartNext = partial.autoStartNext !== false;
    }
    if (Object.prototype.hasOwnProperty.call(partial, 'indicatorEnabled')) {
      liveUpdates.indicatorEnabled = Boolean(partial.indicatorEnabled);
    }
    if (Object.prototype.hasOwnProperty.call(partial, 'indicatorSeconds')) {
      liveUpdates.indicatorDurationMs = secondsToMs(partial.indicatorSeconds);
    }
    if (Object.prototype.hasOwnProperty.call(partial, 'indicatorLabel')) {
      liveUpdates.indicatorLabel = partial.indicatorLabel;
      if (current.phase === 'indicator') {
        liveUpdates.label = partial.indicatorLabel;
      }
    }
    if (Object.prototype.hasOwnProperty.call(partial, 'scheduleTitle')) {
      liveUpdates.scheduleTitle = partial.scheduleTitle;
    }
    if (Object.prototype.hasOwnProperty.call(partial, 'scheduleIdealEndTime')) {
      liveUpdates.scheduleIdealEndAt = partial.scheduleIdealEndTime
        ? resolveScheduleTime(partial.scheduleIdealEndTime, current.scheduleScheduledStartAt || current.scheduleStartedAt || Date.now())
        : null;
    }
    if (Object.prototype.hasOwnProperty.call(partial, 'scheduleShowGlobalTimeDuringManualItems')) {
      liveUpdates.scheduleShowGlobalTimeDuringManualItems = partial.scheduleShowGlobalTimeDuringManualItems !== false;
    }
    if (Object.prototype.hasOwnProperty.call(partial, 'scheduleNotificationsEnabled')) {
      liveUpdates.scheduleNotificationsEnabled = partial.scheduleNotificationsEnabled !== false;
    }

    if (Object.keys(liveUpdates).length > 0) {
      commitTimerState({
        ...current,
        ...liveUpdates,
      });
    }
  }, [commitTimerState, setTimerControlSettings]);

  const displaySettings = React.useMemo(() => {
    const settings = {
      ...DEFAULT_TIMER_DISPLAY,
      ...(timerDisplaySettings || {}),
    };
    settings.otherItemsScale = timerDisplaySettings?.otherItemsScale ?? timerDisplaySettings?.globalClockScale ?? DEFAULT_TIMER_DISPLAY.otherItemsScale;
    settings.globalClockScale = settings.otherItemsScale;
    return settings;
  }, [timerDisplaySettings]);

  React.useEffect(() => {
    latestDisplaySettingsRef.current = displaySettings;
  }, [displaySettings]);

  const active = timerState.running || timerState.paused;
  const activeTimerUsesSets = active && Array.isArray(timerState.sets) && timerState.sets.length > 0;
  const effectiveAutoStartNext = activeTimerUsesSets ? timerState.autoStartNext !== false : autoStartNext;
  const effectiveIndicatorEnabled = activeTimerUsesSets ? Boolean(timerState.indicatorEnabled) : indicatorEnabled;
  const effectiveIndicatorSeconds = activeTimerUsesSets
    ? Math.max(0, Number(timerState.indicatorDurationMs) || 0) / 1000
    : indicatorSeconds;
  const effectiveIndicatorLabel = activeTimerUsesSets ? timerState.indicatorLabel : indicatorLabel;
  const effectiveNotificationsEnabled = activeTimerUsesSets
    ? timerState.scheduleNotificationsEnabled !== false
    : scheduleNotificationsEnabled;
  const effectiveShowGlobalClockDuringPause = active
    ? Boolean(timerState.showGlobalClockDuringPause)
    : Boolean(showGlobalClockDuringPause);
  const effectiveShowGlobalTimeDuringManualItems = activeTimerUsesSets
    ? timerState.scheduleShowGlobalTimeDuringManualItems !== false
    : scheduleShowGlobalTimeDuringManualItems;
  const effectiveWarningSeconds = activeTimerUsesSets
    ? Math.max(0, Number(timerState.warningMs) || 0) / 1000
    : warningSeconds;
  const effectiveCriticalSeconds = activeTimerUsesSets
    ? Math.max(0, Number(timerState.criticalMs) || 0) / 1000
    : criticalSeconds;
  const effectiveEventStartTime = activeTimerUsesSets
    ? (timerState.scheduleEventStartTime || scheduleEventStartTime)
    : scheduleEventStartTime;
  const effectiveEventDate = activeTimerUsesSets
    ? (timerState.scheduleEventDate || scheduleEventDate)
    : scheduleEventDate;
  const effectiveIdealEndTime = activeTimerUsesSets
    ? timestampToTimeOfDay(timerState.scheduleIdealEndAt)
    : scheduleIdealEndTime;
  const scheduleNow = usePreviewClock(useSets || activeTimerUsesSets, active ? 5_000 : 30_000);
  const projectionItems = activeTimerUsesSets ? timerState.sets : sets;
  const scheduleProjectionNow = activeTimerUsesSets
    ? scheduleNow
    : (resolveScheduleOccurrence({
      eventStartTime: scheduleEventStartTime,
      eventDate: scheduleEventDate,
      boundStartAt: scheduleScheduledStartAt,
      now: scheduleNow,
    }) ?? scheduleNow);
  const currentScheduleRemainingMs = activeTimerUsesSets && timerState.mode !== 'countup'
    ? getRemainingMs(timerState, scheduleNow)
    : null;
  const scheduleProjection = React.useMemo(() => calculateScheduleProjection({
    items: projectionItems,
    active: activeTimerUsesSets,
    activeIndex: timerState.activeSetIndex,
    now: scheduleProjectionNow,
    currentRemainingMs: currentScheduleRemainingMs,
    currentIsTransition: timerState.phase === 'indicator',
    currentIsUnbounded: Boolean(timerState.scheduleReconciliationHold),
    transitionMs: effectiveIndicatorEnabled ? secondsToMs(effectiveIndicatorSeconds) : 0,
    idealEndAt: activeTimerUsesSets ? timerState.scheduleIdealEndAt : null,
    idealEndTime: activeTimerUsesSets ? '' : scheduleIdealEndTime,
  }), [
    activeTimerUsesSets,
    currentScheduleRemainingMs,
    effectiveIndicatorEnabled,
    effectiveIndicatorSeconds,
    projectionItems,
    scheduleEventDate,
    scheduleIdealEndTime,
    scheduleNow,
    scheduleProjectionNow,
    scheduleScheduledStartAt,
    timerState.activeSetIndex,
    timerState.phase,
    timerState.scheduleReconciliationHold,
    timerState.scheduleIdealEndAt,
  ]);

  React.useEffect(() => {
    latestTimerStateRef.current = timerState;
  }, [timerState]);

  const handleTimingAlertsChange = React.useCallback(async (enabled) => {
    applyTimerControlSettings({ scheduleNotificationsEnabled: enabled });
    if (enabled && typeof window.Notification === 'function' && window.Notification.permission === 'default') {
      try { await window.Notification.requestPermission(); } catch { /* In-app alerts remain available. */ }
    }
  }, [applyTimerControlSettings]);

  const applyTimerDisplaySettings = React.useCallback((partial) => {
    const displayUpdatedAt = Date.now();
    const normalizedPartial = { ...partial, displayUpdatedAt };
    if (Object.prototype.hasOwnProperty.call(normalizedPartial, 'otherItemsScale')) {
      normalizedPartial.globalClockScale = normalizedPartial.otherItemsScale;
    }
    const nextDisplay = {
      ...(latestDisplaySettingsRef.current || DEFAULT_TIMER_DISPLAY),
      ...normalizedPartial,
    };
    latestDisplaySettingsRef.current = nextDisplay;
    updateTimerDisplaySettings(normalizedPartial);
    commitTimerState({
      ...latestTimerStateRef.current,
      display: nextDisplay,
    });
  }, [commitTimerState, updateTimerDisplaySettings]);

  const lastAppearanceTimerTransitionRef = React.useRef('');
  React.useEffect(() => {
    if (!appearanceTransitions) return;
    const nextAnimation = appearanceTransitions.timerStateTransitionAnimation;
    const nextDuration = appearanceTransitions.timerStateTransitionDuration;
    const signature = `${nextAnimation}:${nextDuration}`;
    if (lastAppearanceTimerTransitionRef.current === signature) return;
    lastAppearanceTimerTransitionRef.current = signature;
    applyTimerDisplaySettings({
      stateTransitionAnimation: nextAnimation,
      stateTransitionDuration: nextDuration,
    });
  }, [appearanceTransitions, applyTimerDisplaySettings]);

  const applyTimerLabel = React.useCallback((label) => {
    applyTimerDisplaySettings({ label });

    const current = latestTimerStateRef.current;
    if ((current.running || current.paused) && current.phase === 'timer' && (!current.sets || current.sets.length === 0)) {
      commitTimerState({
        ...current,
        label,
      });
    }
  }, [applyTimerDisplaySettings, commitTimerState]);

  const buildDisplay = React.useCallback(() => ({
    ...displaySettings,
  }), [displaySettings]);

  const getTargetTimestamp = React.useCallback(() => {
    if (!targetTime) return null;
    const [hours, minutes] = targetTime.split(':').map((part) => Number(part));
    if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null;
    const next = new Date();
    next.setHours(hours, minutes, 0, 0);
    if (next.getTime() <= Date.now()) {
      next.setDate(next.getDate() + 1);
    }
    return next.getTime();
  }, [targetTime]);

  const canStartTimer = liveControlReady
    && !active
    && (useSets ? sets.length > 0 : (mode !== 'target' || Boolean(targetTime)));

  const handleStart = React.useCallback(() => {
    if (!liveControlReady) return;
    const display = buildDisplay();
    if (useSets) {
      scheduleClearedDuringRunRef.current = false;
      if (scheduleNotificationsEnabled && typeof window.Notification === 'function' && window.Notification.permission === 'default') {
        try { void window.Notification.requestPermission(); } catch { /* In-app alerts remain available. */ }
      }
      const startRequestedAt = Date.now();
      const resolvedScheduledStartAt = resolveScheduleOccurrence({
        eventStartTime: scheduleEventStartTime,
        eventDate: scheduleEventDate,
        boundStartAt: scheduleScheduledStartAt,
        now: startRequestedAt,
      });
      if (resolvedScheduledStartAt !== scheduleScheduledStartAt) {
        setTimerControlSettings({ scheduleScheduledStartAt: resolvedScheduledStartAt });
      }
      const scheduleIdealEndAt = scheduleIdealEndTime
        ? resolveScheduleTime(scheduleIdealEndTime, resolvedScheduledStartAt || startRequestedAt)
        : null;
      const scheduleOptions = {
        sets,
        warningMs: secondsToMs(warningSeconds),
        criticalMs: secondsToMs(criticalSeconds),
        overrunMode: false,
        autoStartNext,
        indicatorEnabled,
        indicatorDurationMs: secondsToMs(indicatorSeconds),
        indicatorLabel,
        scheduleTitle,
        scheduleEventStartTime,
        scheduleEventDate,
        scheduleScheduledStartAt: resolvedScheduledStartAt,
        scheduleIdealEndAt,
        scheduleShowGlobalTimeDuringManualItems,
        showGlobalClockDuringPause,
        scheduleNotificationsEnabled,
        display,
      };

      const shouldReconcile = Boolean(scheduleEventStartTime)
        && Number.isFinite(Number(resolvedScheduledStartAt))
        && startRequestedAt - Number(resolvedScheduledStartAt) > SCHEDULE_START_GRACE_MS;
      if (shouldReconcile) {
        const openingState = latestTimerStateRef.current;
        const openingRevision = Math.max(0, Number(openingState?.revision) || 0);
        const openingSettingsUpdatedAt = Math.max(0, Number(latestControlSettingsRef.current?.settingsUpdatedAt) || 0);
        const schedule = normalizeScheduleDocument({
          title: scheduleTitle,
          eventStartTime: scheduleEventStartTime,
          eventDate: scheduleEventDate,
          idealEndTime: scheduleIdealEndTime,
          autoStartNext,
          showGlobalTimeDuringManualItems: scheduleShowGlobalTimeDuringManualItems,
          showGlobalClockDuringPause,
          notificationsEnabled: scheduleNotificationsEnabled,
          indicator: {
            enabled: indicatorEnabled,
            durationSeconds: indicatorSeconds,
            label: indicatorLabel,
          },
          items: sets,
        });
        showModal({
          title: 'Sync Schedule Progress',
          headerDescription: 'Join an event that is already in progress without replaying earlier schedule items.',
          icon: <CalendarClock className="h-5 w-5" />,
          variant: 'warning',
          size: 'lg',
          className: 'h-full',
          component: 'ScheduleStartReconciliation',
          customLayout: true,
          actions: [],
          dedupeKey: 'schedule-start-reconciliation',
          schedule,
          scheduledStartAt: resolvedScheduledStartAt,
          hourFormat: targetHourFormat,
          getCanCommit: () => {
            const current = latestTimerStateRef.current;
            return liveControlReadyRef.current
              && !current.running
              && !current.paused
              && Math.max(0, Number(current.revision) || 0) === openingRevision
              && Math.max(0, Number(latestControlSettingsRef.current?.settingsUpdatedAt) || 0) === openingSettingsUpdatedAt;
          },
          onConfirmScheduleStart: async (result) => {
            const current = latestTimerStateRef.current;
            if (!liveControlReadyRef.current || current.running || current.paused) {
              throw new Error('The timer changed on another controller before this schedule could start.');
            }
            if (Math.max(0, Number(current.revision) || 0) !== openingRevision) {
              throw new Error('The timer changed while the schedule was being reviewed. Reopen synchronization to use the latest state.');
            }
            if (Math.max(0, Number(latestControlSettingsRef.current?.settingsUpdatedAt) || 0) !== openingSettingsUpdatedAt) {
              throw new Error('The schedule changed while it was being reviewed. Reopen synchronization to use the latest schedule.');
            }
            if (result.action === 'finished') {
              commitTimerState({
                ...current,
                status: 'finished',
                running: false,
                paused: false,
                finished: true,
                mode: 'countdown',
                phase: 'timer',
                label: schedule.items.at(-1)?.label || schedule.title,
                durationMs: 0,
                startTime: null,
                endTime: null,
                elapsedBeforePauseMs: 0,
                pausedRemainingMs: null,
                remaining: '0:00',
                sets: schedule.items,
                activeSetIndex: Math.max(0, schedule.items.length - 1),
                scheduleTitle: schedule.title,
                scheduleRunId: `schedule-run-${result.joinedAt}`,
                scheduleEventStartTime: schedule.eventStartTime,
                scheduleEventDate: schedule.eventDate,
                scheduleScheduledStartAt: result.scheduledStartAt,
                scheduleIdealEndAt,
                scheduleStartedAt: result.actualStartAt,
                scheduleJoinedAt: result.joinedAt,
                scheduleReconciled: true,
                scheduleReconciliationHold: false,
                schedulePausedOverrunMs: 0,
                scheduleAssumedCompletedIds: schedule.items.map((item) => item.id),
                scheduleShowGlobalTimeDuringManualItems,
                showGlobalClockDuringPause,
                scheduleNotificationsEnabled,
                awaitingNext: false,
                display,
              });
              showToast({ title: 'Schedule marked finished', message: `${schedule.title} was recorded as already complete.`, variant: 'info' });
              return;
            }
            actions.startScheduleRun({
              ...scheduleOptions,
              activeSetIndex: result.activeSetIndex,
              phase: result.phase,
              phaseStartAt: result.phaseStartAt,
              joinedAt: result.joinedAt,
              scheduleStartedAt: result.actualStartAt,
              scheduleScheduledStartAt: result.scheduledStartAt,
              scheduleAssumedCompletedIds: result.scheduleAssumedCompletedIds,
            });
            showToast({
              title: 'Schedule synchronized',
              message: `Live control joined ${schedule.items[result.phase === 'indicator' ? result.activeSetIndex + 1 : result.activeSetIndex]?.label || schedule.title}.`,
              variant: 'success',
            });
          },
        });
        return;
      }

      actions.startTimerSet(scheduleOptions);
      return;
    }

    actions.startTimer({
      mode,
      durationMs: minutesToMs(durationMinutes),
      targetTime: mode === 'target' ? getTargetTimestamp() : null,
      label: display.label,
      warningMs: secondsToMs(warningSeconds),
      criticalMs: secondsToMs(criticalSeconds),
      overrunMode,
      showGlobalClockDuringPause,
      display,
    });
  }, [
    actions,
    autoStartNext,
    buildDisplay,
    criticalSeconds,
    durationMinutes,
    getTargetTimestamp,
    indicatorEnabled,
    indicatorLabel,
    indicatorSeconds,
    mode,
    overrunMode,
    showGlobalClockDuringPause,
    scheduleIdealEndTime,
    scheduleShowGlobalTimeDuringManualItems,
    scheduleNotificationsEnabled,
    scheduleEventDate,
    scheduleEventStartTime,
    scheduleScheduledStartAt,
    scheduleTitle,
    setTimerControlSettings,
    showModal,
    showToast,
    sets,
    targetHourFormat,
    useSets,
    warningSeconds,
    liveControlReady,
    commitTimerState,
  ]);

  const stopTimerNow = React.useCallback(() => {
    if (!liveControlReadyRef.current) return;
    const current = latestTimerStateRef.current;
    const runtimeSchedule = Array.isArray(current.sets) ? current.sets : [];
    if ((current.running || current.paused)
      && runtimeSchedule.length > 0
      && sets.length === 0
      && !scheduleClearedDuringRunRef.current) {
      setTimerControlSettings({
        useSets: true,
        sets: runtimeSchedule,
        scheduleTitle: current.scheduleTitle || scheduleTitle,
        scheduleEventStartTime: current.scheduleEventStartTime || scheduleEventStartTime,
        scheduleEventDate: current.scheduleEventDate || scheduleEventDate,
        scheduleScheduledStartAt: current.scheduleScheduledStartAt || scheduleScheduledStartAt,
        scheduleIdealEndTime: timestampToTimeOfDay(current.scheduleIdealEndAt) || scheduleIdealEndTime,
        scheduleShowGlobalTimeDuringManualItems: current.scheduleShowGlobalTimeDuringManualItems !== false,
        showGlobalClockDuringPause: Boolean(current.showGlobalClockDuringPause),
        scheduleNotificationsEnabled: current.scheduleNotificationsEnabled !== false,
        autoStartNext: current.autoStartNext !== false,
        indicatorEnabled: Boolean(current.indicatorEnabled),
        indicatorSeconds: Math.max(0, Number(current.indicatorDurationMs) || 0) / 1000,
        indicatorLabel: current.indicatorLabel || indicatorLabel,
        warningSeconds: Math.max(0, Number(current.warningMs) || 0) / 1000,
        criticalSeconds: Math.max(0, Number(current.criticalMs) || 0) / 1000,
      });
    }
    actions.stopTimer();
  }, [
    actions,
    indicatorLabel,
    scheduleEventDate,
    scheduleEventStartTime,
    scheduleIdealEndTime,
    scheduleShowGlobalTimeDuringManualItems,
    showGlobalClockDuringPause,
    scheduleScheduledStartAt,
    scheduleTitle,
    setTimerControlSettings,
    sets.length,
  ]);

  // A schedule run is the service's running order, so stopping one is confirmed first; a
  // one-off timer still stops at once.
  const handleStop = React.useCallback(async () => {
    if (!liveControlReady) return;
    const current = latestTimerStateRef.current;
    const runningSchedule = (current.running || current.paused)
      && Array.isArray(current.sets)
      && current.sets.length > 0;
    if (!runningSchedule) {
      stopTimerNow();
      return;
    }

    const runId = current.scheduleRunId;
    const itemIndex = Math.min(current.sets.length - 1, Math.max(0, current.activeSetIndex));
    const itemLabel = current.sets[itemIndex]?.label;
    const result = await showModal({
      title: 'Stop schedule?',
      description: `${current.scheduleTitle || 'The schedule'} is on item ${itemIndex + 1} of ${current.sets.length}${itemLabel ? ` (${itemLabel})` : ''}. Stopping ends this run and the time display goes back to idle. Starting the schedule again begins a new run.`,
      variant: 'warn',
      size: 'xs',
      dedupeKey: 'stop-running-schedule',
      // Space is the timer's play/pause key, so the safe choice holds focus.
      actions: [
        { label: 'Keep running', value: 'cancel', variant: 'outline', autoFocus: true },
        { label: 'Stop schedule', value: 'stop', variant: 'destructive' },
      ],
    });
    if (result !== 'stop') return;

    const latest = latestTimerStateRef.current;
    if (!(latest.running || latest.paused) || latest.scheduleRunId !== runId) return;
    stopTimerNow();
  }, [liveControlReady, showModal, stopTimerNow]);

  const toggleTimerPlayback = React.useCallback(() => {
    if (!liveControlReady) return;
    if (timerState.running) {
      if (timerState.awaitingNext) {
        actions.advanceSchedule();
        return;
      }
      if (timerState.paused) {
        actions.resumeTimer();
      } else {
        actions.pauseTimer();
      }
      return;
    }

    if (canStartTimer) {
      handleStart();
    }
  }, [actions, canStartTimer, handleStart, liveControlReady, timerState.awaitingNext, timerState.paused, timerState.running]);

  React.useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.defaultPrevented || event.repeat) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key !== ' ' && event.code !== 'Space') return;
      if (isCommandFocusProtected(event.target, document.activeElement)) return;

      event.preventDefault();
      toggleTimerPlayback();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [toggleTimerPlayback]);

  const handleOpenProjectOutput = React.useCallback(() => {
    showModal({
      title: 'Project Time Display',
      headerDescription: 'Send the timer and clock display to this monitor or an external display.',
      component: 'ProjectOutput',
      variant: 'info',
      size: 'xl',
      actions: [],
      customLayout: true,
      initialOutputKey: 'time',
    });
  }, [showModal]);

  const handleOpenTimeDisplay = React.useCallback(() => {
    window.electronAPI?.display?.openOutputWindow?.('time');
  }, []);

  const handleOpenDisplaySettings = React.useCallback(() => {
    let draftDisplaySettings = { ...displaySettings };
    showModal({
      title: 'Timer Display',
      headerDescription: 'Choose the information shown with the timer.',
      icon: <Settings2 className="h-5 w-5" />,
      variant: 'info',
      size: 'lg',
      component: 'TimerDisplaySettings',
      actions: [
        { label: 'Cancel', value: 'cancel', variant: 'outline' },
        {
          label: 'Save settings',
          value: 'save',
          variant: 'default',
          autoFocus: true,
          onSelect: () => {
            const stateTransitionAnimation = normalizeTransitionAnimation(
              draftDisplaySettings.stateTransitionAnimation,
              DEFAULT_TIMER_DISPLAY.stateTransitionAnimation
            );
            const stateTransitionDuration = normalizeTransitionDuration(
              draftDisplaySettings.stateTransitionDuration,
              DEFAULT_TIMER_DISPLAY.stateTransitionDuration
            );
            // The quick flash toggle lives on the main screen; saving here never changes it.
            const { manualFlash: _manualFlash, ...savedDisplaySettings } = draftDisplaySettings;
            applyTimerDisplaySettings({
              ...savedDisplaySettings,
              stateTransitionAnimation,
              stateTransitionDuration,
            });
            if (window.electronAPI?.preferences?.set) {
              void Promise.all([
                window.electronAPI.preferences.set(
                  'appearance.timerStateTransitionAnimation',
                  stateTransitionAnimation
                ),
                window.electronAPI.preferences.set(
                  'appearance.timerStateTransitionDuration',
                  stateTransitionDuration
                ),
              ]);
            }
          },
        },
      ],
      displaySettings,
      onDraftDisplaySettingsChange: (nextSettings) => {
        draftDisplaySettings = nextSettings;
      },
    });
  }, [applyTimerDisplaySettings, displaySettings, showModal]);

  const handleToggleManualFlash = React.useCallback(() => {
    applyTimerDisplaySettings({ manualFlash: !latestDisplaySettingsRef.current?.manualFlash });
  }, [applyTimerDisplaySettings]);

  const handleSetScheduleItemDuration = React.useCallback((itemId, minutes) => {
    const durationMs = minutesToMs(minutes);
    if (durationMs <= 0) return false;

    const current = latestTimerStateRef.current;
    const liveSchedule = (current.running || current.paused)
      && Array.isArray(current.sets)
      && current.sets.length > 0;
    if (liveSchedule && !liveControlReady) return false;

    const liveState = liveSchedule ? applyScheduleItemDuration(current, itemId, durationMs) : null;
    const savedItems = scheduleClearedDuringRunRef.current
      ? null
      : assignScheduleItemDuration(latestControlSettingsRef.current?.sets, itemId, durationMs);
    if (!liveState && !savedItems) return false;

    if (liveState) commitTimerState(liveState);
    if (savedItems) setTimerControlSettings({ sets: savedItems });

    const item = (liveState?.sets || savedItems).find((entry) => entry.id === itemId);
    const startedCountdown = Boolean(liveState && liveState.mode !== current.mode);
    showToast({
      title: `${item?.label || 'Item'} set to ${formatScheduleDurationSummary(item?.durationMs)}`,
      message: startedCountdown
        ? (current.paused ? 'Its countdown starts when you resume.' : 'Its countdown starts now.')
        : undefined,
      variant: 'success',
    });
    return true;
  }, [commitTimerState, liveControlReady, setTimerControlSettings, showToast]);

  const handleControlViewChange = React.useCallback((nextView) => {
    setTimerControlSettings({ useSets: nextView === 'schedule' });
  }, [setTimerControlSettings]);

  const handleClearSchedule = React.useCallback(async () => {
    if (sets.length === 0) return;
    const result = await showModal({
      title: 'Clear schedule?',
      description: activeTimerUsesSets
        ? 'Remove the saved schedule for future runs? The schedule currently running will continue unchanged.'
        : `Remove all ${sets.length} ${sets.length === 1 ? 'item' : 'items'} and reset the schedule setup?`,
      variant: 'warn',
      size: 'xs',
      actions: [
        { label: 'Cancel', value: 'cancel', variant: 'outline' },
        { label: 'Clear schedule', value: 'clear', variant: 'destructive', autoFocus: true },
      ],
    });
    if (result !== 'clear') return;

    scheduleClearedDuringRunRef.current = activeTimerUsesSets;
    setTimerControlSettings(clearTimerScheduleSettings(latestControlSettingsRef.current));
    showToast({
      title: 'Schedule cleared',
      message: activeTimerUsesSets
        ? 'The saved schedule was cleared. The current run was left unchanged.'
        : 'The timer is ready for a new schedule.',
      variant: 'success',
    });
  }, [activeTimerUsesSets, sets.length, setTimerControlSettings, showModal, showToast]);

  const scheduleItems = activeTimerUsesSets ? timerState.sets : sets;
  const visibleScheduleTitle = activeTimerUsesSets
    ? (timerState.scheduleTitle || scheduleTitle)
    : scheduleTitle;

  const editableSchedule = React.useMemo(() => normalizeScheduleDocument({
    title: visibleScheduleTitle,
    eventStartTime: effectiveEventStartTime,
    eventDate: effectiveEventDate,
    idealEndTime: effectiveIdealEndTime,
    autoStartNext: effectiveAutoStartNext,
    showGlobalTimeDuringManualItems: effectiveShowGlobalTimeDuringManualItems,
    showGlobalClockDuringPause: effectiveShowGlobalClockDuringPause,
    notificationsEnabled: effectiveNotificationsEnabled,
    indicator: {
      enabled: effectiveIndicatorEnabled,
      durationSeconds: effectiveIndicatorSeconds,
      label: effectiveIndicatorLabel,
    },
    items: scheduleItems,
  }), [
    effectiveAutoStartNext,
    effectiveEventDate,
    effectiveEventStartTime,
    effectiveIdealEndTime,
    effectiveIndicatorEnabled,
    effectiveIndicatorLabel,
    effectiveIndicatorSeconds,
    effectiveNotificationsEnabled,
    effectiveShowGlobalClockDuringPause,
    effectiveShowGlobalTimeDuringManualItems,
    scheduleItems,
    visibleScheduleTitle,
  ]);

  // `receivedKey` identifies a schedule sent from another app; edits to the loaded one keep its key.
  const handleApplySchedule = React.useCallback((scheduleInput, { receivedKey = '' } = {}) => {
    const schedule = normalizeScheduleDocument(scheduleInput);
    const scheduledStartAt = resolveScheduleOccurrence({
      eventStartTime: schedule.eventStartTime,
      eventDate: schedule.eventDate,
    });
    scheduleClearedDuringRunRef.current = false;
    if (schedule.notificationsEnabled && typeof window.Notification === 'function' && window.Notification.permission === 'default') {
      try { void window.Notification.requestPermission(); } catch { /* In-app alerts remain available. */ }
    }
    setTimerControlSettings({
      useSets: true,
      sets: schedule.items,
      scheduleTitle: schedule.title,
      scheduleEventStartTime: schedule.eventStartTime,
      scheduleEventDate: schedule.eventDate,
      scheduleScheduledStartAt: scheduledStartAt,
      scheduleIdealEndTime: schedule.idealEndTime,
      ...(receivedKey ? { scheduleReceivedKey: receivedKey } : {}),
      scheduleShowGlobalTimeDuringManualItems: schedule.showGlobalTimeDuringManualItems,
      showGlobalClockDuringPause: schedule.showGlobalClockDuringPause,
      scheduleNotificationsEnabled: schedule.notificationsEnabled,
      autoStartNext: schedule.autoStartNext,
      indicatorEnabled: schedule.indicator.enabled,
      indicatorSeconds: schedule.indicator.durationSeconds,
      indicatorLabel: schedule.indicator.label,
    });

    const current = latestTimerStateRef.current;
    const liveScheduleActive = (current.running || current.paused)
      && Array.isArray(current.sets)
      && current.sets.length > 0;
    if (liveScheduleActive && !liveControlReady) {
      showToast({
        title: 'Schedule saved for the next run',
        message: 'Live control is reconnecting, so the currently running schedule was left unchanged.',
        variant: 'warning',
      });
      return;
    }
    if (liveScheduleActive) {
      const activeId = current.sets?.[current.activeSetIndex]?.id;
      const nextActiveIndex = schedule.items.findIndex((item) => item.id === activeId);
      if (nextActiveIndex >= 0) {
        const activeItem = schedule.items[nextActiveIndex];
        const liveUpdates = {
          sets: schedule.items,
          activeSetIndex: nextActiveIndex,
          scheduleTitle: schedule.title,
          scheduleEventStartTime: schedule.eventStartTime,
          scheduleEventDate: schedule.eventDate,
          scheduleIdealEndAt: schedule.idealEndTime
            ? resolveScheduleTime(schedule.idealEndTime, current.scheduleScheduledStartAt || current.scheduleStartedAt || Date.now())
            : null,
          scheduleShowGlobalTimeDuringManualItems: schedule.showGlobalTimeDuringManualItems,
          showGlobalClockDuringPause: schedule.showGlobalClockDuringPause,
          scheduleNotificationsEnabled: schedule.notificationsEnabled,
          autoStartNext: schedule.autoStartNext,
          indicatorEnabled: schedule.indicator.enabled,
          indicatorDurationMs: secondsToMs(schedule.indicator.durationSeconds),
          indicatorLabel: schedule.indicator.label,
        };
        if (current.phase === 'timer') liveUpdates.label = activeItem.label;
        if (current.phase === 'indicator') liveUpdates.label = schedule.indicator.label;
        commitTimerState({ ...current, ...liveUpdates });
      } else {
        showToast({
          title: 'Schedule saved for the next run',
          message: 'The live item was removed, so the currently running schedule was left unchanged.',
          variant: 'warning',
        });
      }
    }

    showToast({
      title: 'Schedule ready',
      message: `${schedule.title} has ${schedule.items.length} ${schedule.items.length === 1 ? 'item' : 'items'}.`,
      variant: 'success',
    });
  }, [commitTimerState, liveControlReady, setTimerControlSettings, showToast]);

  const openScheduleCreator = React.useCallback(({ initialSchedule = null, initialStep = 0, receivedKey = '' } = {}) => {
    const reviewing = Boolean(initialSchedule);
    const isEditingSchedule = reviewing || scheduleItems.length > 0;
    showModal({
      title: reviewing ? 'Review Schedule' : (isEditingSchedule ? 'Edit Schedule' : 'Schedule Creator'),
      headerDescription: reviewing ? 'Check the schedule, then apply it.' : (isEditingSchedule ? 'Update this timer schedule.' : 'Create a timer schedule.'),
      icon: <CalendarClock className="h-5 w-5" />,
      variant: 'info',
      size: 'lg',
      className: 'h-full',
      component: 'ScheduleCreator',
      customLayout: true,
      actions: [],
      initialSchedule: initialSchedule || editableSchedule,
      initialStep,
      isEditingSchedule,
      onApplySchedule: (schedule) => handleApplySchedule(schedule, { receivedKey }),
    });
  }, [editableSchedule, handleApplySchedule, scheduleItems.length, showModal]);

  const handleOpenScheduleCreator = React.useCallback(() => openScheduleCreator(), [openScheduleCreator]);

  const handleScheduleReceived = React.useCallback((receivedKey) => {
    const saved = latestControlSettingsRef.current;
    // A schedule cleared during its run stays cleared, so its source can offer it again.
    if (!saved?.sets?.length || saved.scheduleReceivedKey === receivedKey) return;
    setTimerControlSettings({ scheduleReceivedKey: receivedKey });
  }, [setTimerControlSettings]);

  const { checkScheduleSource, sourceStatus, refreshSourceStatus } = useScheduleImports({
    currentSchedule: editableSchedule,
    receivedKey: scheduleReceivedKey,
    onScheduleReceived: handleScheduleReceived,
    scheduleRunning: activeTimerUsesSets,
    applySchedule: handleApplySchedule,
    openScheduleCreator,
  });

  const handleOpenScheduleSource = React.useCallback(() => {
    showModal({
      title: 'Schedule Source',
      headerDescription: 'Load today’s schedule from another app.',
      icon: <CloudDownload className="h-5 w-5" />,
      variant: 'info',
      size: 'sm',
      component: 'ScheduleSource',
      customLayout: true,
      actions: [],
      onSourceSaved: ({ reachable } = {}) => {
        if (!reachable) {
          showToast({ title: 'Schedule source saved', message: 'It couldn’t be reached just now. Timer Control will keep trying.', variant: 'warning', duration: 8000 });
          void refreshSourceStatus();
          return;
        }
        showToast({ title: 'Schedule source saved', variant: 'success' });
        // Checked straight away, so the operator sees the outcome: today's schedule, "Already loaded" or "Nothing published".
        void refreshSourceStatus().then(() => checkScheduleSource({ manual: true }));
      },
      onSourceRemoved: () => {
        showToast({ title: 'Schedule source removed', variant: 'info' });
        void refreshSourceStatus();
      },
      onSourceCheckNow: () => { void checkScheduleSource({ manual: true }); },
    });
  }, [checkScheduleSource, refreshSourceStatus, showModal, showToast]);

  const theme = {
    dividerClass: darkMode ? 'border-white/[0.07]' : 'border-black/[0.07]',
    mutedText: darkMode ? 'text-gray-400' : 'text-gray-500',
    inputClass: darkMode
      ? 'bg-white/[0.04] border-white/10 text-gray-100 text-[13px] md:text-[13px]'
      : 'bg-white border-black/15 text-[13px] md:text-[13px]',
    selectTriggerClass: darkMode
      ? 'bg-white/[0.04] border-white/10 text-gray-100 text-[13px] md:text-[13px]'
      : 'bg-white border-black/15 text-[13px] md:text-[13px]',
    selectContentClass: darkMode
      ? 'bg-[#232327] border-white/10 text-gray-100'
      : 'bg-white border-black/10',
    outlineButtonClass: darkMode
      ? 'bg-white/[0.04] border-white/12 text-gray-100 hover:bg-white/10 hover:text-white'
      : '',
    headerIconButtonClass: 'text-gray-500 hover:bg-black/5 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-white/10 dark:hover:text-white',
    subtleButtonClass: darkMode
      ? 'bg-white/[0.06] hover:bg-white/[0.12] text-gray-100 disabled:bg-white/[0.04] disabled:text-gray-500'
      : 'bg-black/[0.04] hover:bg-black/[0.08] text-gray-800 disabled:text-gray-400',
  };

  return (
    <TimerControlLayout
      darkMode={darkMode}
      theme={theme}
      useSets={useSets}
      active={active}
      activeTimerUsesSets={activeTimerUsesSets}
      liveControlReady={liveControlReady}
      timerState={timerState}
      actions={actions}
      preview={<TimerPreview timerState={timerState} displaySettings={displaySettings} scheduleMode={useSets} scheduleItems={scheduleItems} />}
      canStartTimer={canStartTimer}
      handleStart={handleStart}
      handleStop={handleStop}
      handleControlViewChange={handleControlViewChange}
      handleOpenProjectOutput={handleOpenProjectOutput}
      handleOpenTimeDisplay={handleOpenTimeDisplay}
      handleOpenDisplaySettings={handleOpenDisplaySettings}
      handleOpenScheduleCreator={handleOpenScheduleCreator}
      handleOpenScheduleSource={handleOpenScheduleSource}
      scheduleSourceStatus={sourceStatus}
      handleClearSchedule={handleClearSchedule}
      handleTimingAlertsChange={handleTimingAlertsChange}
      handleSetScheduleItemDuration={handleSetScheduleItemDuration}
      handleToggleManualFlash={handleToggleManualFlash}
      mode={mode}
      durationMinutes={durationMinutes}
      targetTime={targetTime}
      targetHourFormat={targetHourFormat}
      warningSeconds={effectiveWarningSeconds}
      criticalSeconds={effectiveCriticalSeconds}
      overrunMode={overrunMode}
      showGlobalClockDuringPause={effectiveShowGlobalClockDuringPause}
      scheduleItems={scheduleItems}
      hasSavedSchedule={sets.length > 0}
      visibleScheduleTitle={visibleScheduleTitle}
      scheduleIdealEndTime={effectiveIdealEndTime}
      scheduleProjection={scheduleProjection}
      autoStartNext={effectiveAutoStartNext}
      indicatorEnabled={effectiveIndicatorEnabled}
      indicatorSeconds={effectiveIndicatorSeconds}
      indicatorLabel={effectiveIndicatorLabel}
      scheduleNotificationsEnabled={effectiveNotificationsEnabled}
      displaySettings={displaySettings}
      setTimerControlSettings={setTimerControlSettings}
      applyTimerControlSettings={applyTimerControlSettings}
      applyTimerDisplaySettings={applyTimerDisplaySettings}
      applyTimerLabel={applyTimerLabel}
    />
  );
};

export default TimerControlModule;
