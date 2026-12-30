import React from 'react';
import { useLocation } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import useSocket from '../hooks/useSocket';
import useSharedTimer from '../hooks/useSharedTimer';
import {
  DEFAULT_TIMER_DISPLAY,
  formatGlobalClock,
  getRemainingMs,
  isTimerVisiblyActive,
  shouldShowGlobalClockDuringPause,
  shouldFlashTimerDisplay,
  shouldShowGlobalTimeForManualScheduleItem,
  splitClockPeriod,
} from '../utils/timerUtils';
import { useTimerDisplaySettings } from '../hooks/useStoreSelectors';
import { paintToCss } from '../utils/paint';
import { toViewportLength } from '../utils/outputLabels';
import ProjectionExitHint from '../components/ProjectionExitHint';
import useAutoFitText, { getTextFitShape } from '../hooks/useAutoFitText';
import { calculateScheduleProjection } from '../../shared/scheduleUtils.js';
import {
  getTransitionVariants,
  normalizeTransitionDuration,
} from '../../shared/transitionSettings.js';
import { t } from '../lib/i18n';

const PERIOD_STYLE = {
  fontSize: '0.38em',
  marginLeft: '0.12em',
  verticalAlign: 'baseline',
  lineHeight: 1,
};

const ClockValue = ({ value }) => {
  const { time, period } = splitClockPeriod(value);

  return (
    <>
      {time}
      {period && <span style={PERIOD_STYLE}>{period}</span>}
    </>
  );
};

const getDisplayUpdatedAt = (display) => {
  const updatedAt = Number(display?.displayUpdatedAt);
  return Number.isFinite(updatedAt) ? updatedAt : 0;
};

const getFontFitKey = (display) => [
  display.timerFontFamily || display.fontFamily || DEFAULT_TIMER_DISPLAY.fontFamily,
  display.timerBold === false ? '400' : '700',
  display.timerItalic ? 'italic' : 'normal',
  display.timerUnderline ? 'underline' : 'none',
  display.timerAlign || 'center',
].join('|');

// Each keyed display state measures its own elements. AnimatePresence can re-enter an
// exiting state without re-running refs, so one shared measurement could size a display
// that is no longer on screen and leave the visible digits clipped with an ellipsis.
const TimeDisplayFrame = ({
  display,
  value,
  label,
  accentColor,
  textColor,
  intensity,
  flashing,
  timerState,
  progress,
  clockParts,
  clockValue,
  isWaitingForTime,
  isFullScreenClock,
  isBehindSchedule,
  hasActiveTimer,
  showSecondaryText,
  showPausedGlobalClock,
  showManualItemGlobalTime,
  showActiveSecondaryGlobalClock,
  stateTransitionVariants,
  stateTransitionDuration,
  otherItemsFontFamily,
  alignItems,
  viewport,
}) => {
  const vh = (amount) => toViewportLength(viewport, 'vh', amount);
  const vw = (amount) => toViewportLength(viewport, 'vw', amount);
  const timerFontSizeMode = display.timerFontSizeMode || 'auto';
  const autoFitEnabled = timerFontSizeMode !== 'manual';
  const autoFitKey = React.useMemo(() => [
    'time-display',
    getTextFitShape(value),
    getFontFitKey(display),
    showActiveSecondaryGlobalClock ? 'active-with-clock' : 'primary',
  ].join('|'), [display, showActiveSecondaryGlobalClock, value]);
  const { containerRef, textRef, fontSize: autoFontSize } = useAutoFitText({
    enabled: autoFitEnabled,
    fitKey: autoFitKey,
  });
  const mainFontSize = autoFitEnabled ? (autoFontSize || 220) : (Number(display.timerFontSize) || 180);
  const otherItemsScale = Math.min(2, Math.max(0.08, Number(display.otherItemsScale ?? display.globalClockScale) || 0.1));
  const otherItemsFontSize = Math.max(16, mainFontSize * otherItemsScale);

  return (
    <motion.div
      className="absolute inset-0 flex items-center justify-center"
      variants={stateTransitionVariants || undefined}
      initial={stateTransitionVariants ? 'hidden' : false}
      animate={stateTransitionVariants ? 'visible' : undefined}
      exit={stateTransitionVariants ? 'exit' : undefined}
      transition={{ duration: stateTransitionVariants ? stateTransitionDuration : 0, ease: [0.25, 0.46, 0.45, 0.94] }}
    >
      {label && (
      <div className="absolute inset-x-0 flex justify-center" style={{ top: vh(7), paddingInline: vw(1) }}>
        <div
          className="font-bold leading-none text-center"
          style={{
            color: accentColor,
            fontSize: `${otherItemsFontSize}px`,
            fontFamily: otherItemsFontFamily,
            maxWidth: '100%',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            animation: flashing ? 'timerPulse 1s infinite' : 'none',
          }}
        >
          {label}
        </div>
      </div>
      )}

      <div className="w-full" style={{ paddingInline: vw(1), paddingTop: vh(3) }}>
        <div
          ref={containerRef}
          className="w-full flex flex-col justify-center overflow-hidden"
          style={{
            alignItems,
            height: showActiveSecondaryGlobalClock ? vh(70) : vh(86),
            contain: 'layout paint',
          }}
        >
          <div
            ref={textRef}
            className="leading-none whitespace-nowrap"
            style={{
              color: textColor,
              fontFamily: display.timerFontFamily || display.fontFamily || DEFAULT_TIMER_DISPLAY.fontFamily,
              fontSize: `${mainFontSize}px`,
              fontWeight: display.timerBold === false ? 400 : 700,
              fontStyle: display.timerItalic ? 'italic' : 'normal',
              textDecoration: display.timerUnderline ? 'underline' : 'none',
              textAlign: display.timerAlign || 'center',
              letterSpacing: 0,
              fontVariantNumeric: 'tabular-nums',
              fontFeatureSettings: '"tnum" 1, "lnum" 1',
              maxWidth: '100%',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              opacity: isWaitingForTime ? 0.45 : 1,
              animation: flashing ? 'timerPulse 1s infinite' : 'none',
              contain: 'layout paint',
            }}
          >
            {value}
          </div>
          {showSecondaryText && isFullScreenClock && clockParts.period && (
            <div
              className="font-bold leading-none text-center"
              style={{
                color: accentColor,
                fontSize: `${otherItemsFontSize}px`,
                fontFamily: otherItemsFontFamily,
                marginTop: '0.08em',
                maxWidth: '100%',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {clockParts.period}
            </div>
          )}
        </div>

        {display.showProgress !== false && hasActiveTimer && !showPausedGlobalClock && !showManualItemGlobalTime && (
          <div
            className="mx-auto rounded-full overflow-hidden"
            style={{
              marginTop: vh(1.5),
              width: vw(76),
              height: `max(6px, ${vh(1.1)})`,
              backgroundColor: 'rgba(255,255,255,0.16)',
            }}
          >
            <div
              className="h-full rounded-full"
              style={{
                width: `${Math.max(0, Math.min(1, progress)) * 100}%`,
                backgroundColor: accentColor,
              }}
            />
          </div>
        )}

        {showSecondaryText && hasActiveTimer && !showPausedGlobalClock && timerState.sets?.length > 1 && (
          <div className="flex justify-center" style={{ marginTop: vh(2.4) }}>
            <div
              className="font-medium leading-none text-white/60"
              style={{ fontFamily: otherItemsFontFamily, fontSize: `${Math.max(14, otherItemsFontSize * 0.55)}px` }}
            >
              {timerState.phase === 'indicator'
                ? `Next: ${timerState.sets[timerState.activeSetIndex + 1]?.label || 'Timer'}`
                : `${timerState.activeSetIndex + 1} of ${timerState.sets.length}`}
            </div>
          </div>
        )}
        {showActiveSecondaryGlobalClock && (
          <div
            className="mx-auto flex w-full items-center justify-center gap-[0.65em] text-center font-semibold leading-none"
            style={{
              color: 'rgba(255,255,255,0.72)',
              marginTop: vh(2.4),
              fontSize: `${otherItemsFontSize}px`,
              fontFamily: otherItemsFontFamily,
              fontVariantNumeric: 'tabular-nums',
              fontFeatureSettings: '"tnum" 1, "lnum" 1',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {isBehindSchedule && (
              <>
                <span style={{ color: display.warningColor || '#F59E0B' }}>Behind schedule</span>
                <span aria-hidden="true" style={{ color: 'rgba(255,255,255,0.28)' }}>&middot;</span>
              </>
            )}
            <span><ClockValue value={clockValue} /></span>
          </div>
        )}
      </div>
    </motion.div>
  );
};

/**
 * Everything the Time display draws, driven by the shared timer and store. The /time window
 * wraps it with its socket; previews render it directly and pass the screen size they draw.
 */
export function TimeOutputFrame({
  viewport = null,
  isProjectionMode = false,
  showProjectionExitHint = false,
  className = 'relative h-full w-full overflow-hidden flex items-center justify-center',
}) {
  const { timerState, displayValue, intensity, now, progress } = useSharedTimer({
    renderTickIntervalMs: 1000,
  });
  const { settings: timerDisplaySettings } = useTimerDisplaySettings();

  const display = React.useMemo(() => {
    const localDisplay = timerDisplaySettings || {};
    const stateDisplay = timerState.display || {};
    return getDisplayUpdatedAt(stateDisplay) >= getDisplayUpdatedAt(localDisplay)
      ? { ...localDisplay, ...stateDisplay }
      : { ...stateDisplay, ...localDisplay };
  }, [timerDisplaySettings, timerState.display]);
  const hasActiveTimer = isTimerVisiblyActive(timerState, now);
  const showPausedGlobalClock = shouldShowGlobalClockDuringPause(timerState);
  const showManualItemGlobalTime = shouldShowGlobalTimeForManualScheduleItem(timerState);
  const shouldShowClock = showPausedGlobalClock
    || showManualItemGlobalTime
    || (!hasActiveTimer && display.showClockWhenIdle !== false);
  const clockValue = React.useMemo(() => formatGlobalClock(now, display), [display, now]);
  const clockParts = React.useMemo(() => splitClockPeriod(clockValue), [clockValue]);
  const showGlobalClock = display.showGlobalClock !== false;
  const showSecondaryText = display.showSecondaryText !== false;
  const hasRunningSchedule = timerState.running && Array.isArray(timerState.sets) && timerState.sets.length > 0;
  const scheduleRemainingMs = hasRunningSchedule && timerState.mode !== 'countup'
    ? getRemainingMs(timerState, now)
    : null;
  const scheduleProjection = React.useMemo(() => calculateScheduleProjection({
    items: timerState.sets,
    active: hasRunningSchedule,
    activeIndex: timerState.activeSetIndex,
    now,
    currentRemainingMs: scheduleRemainingMs,
    currentIsTransition: timerState.phase === 'indicator',
    currentIsUnbounded: Boolean(timerState.scheduleReconciliationHold),
    transitionMs: timerState.indicatorEnabled ? timerState.indicatorDurationMs : 0,
    idealEndAt: timerState.scheduleIdealEndAt,
  }), [
    hasRunningSchedule,
    now,
    scheduleRemainingMs,
    timerState.activeSetIndex,
    timerState.indicatorDurationMs,
    timerState.indicatorEnabled,
    timerState.phase,
    timerState.scheduleReconciliationHold,
    timerState.scheduleIdealEndAt,
    timerState.sets,
  ]);
  const isBehindSchedule = hasRunningSchedule && scheduleProjection.status === 'behind';
  const isWaitingForTime = !hasActiveTimer && !showGlobalClock;
  const isFullScreenClock = shouldShowClock && !isWaitingForTime;
  const showActiveSecondaryGlobalClock = showSecondaryText
    && showGlobalClock
    && hasActiveTimer
    && !showPausedGlobalClock
    && !showManualItemGlobalTime;

  const value = isWaitingForTime ? t('Waiting for time...') : (isFullScreenClock ? clockParts.time : displayValue);
  const displayModeKey = isWaitingForTime ? 'waiting' : (isFullScreenClock ? 'global-clock' : 'timer');
  const stateTransitionVariants = getTransitionVariants(display.stateTransitionAnimation);
  const stateTransitionDuration = normalizeTransitionDuration(display.stateTransitionDuration, 300) / 1000;
  const label = !showSecondaryText || isWaitingForTime
    ? ''
    : shouldShowClock
    ? 'Current Time'
    : (timerState.phase === 'indicator' ? timerState.indicatorLabel : (timerState.label || display.label || 'Time Left'));

  const accentColor = intensity === 'critical'
    ? (display.criticalColor || '#EF4444')
    : intensity === 'warning'
      ? (display.warningColor || '#F59E0B')
      : (display.accentColor || '#FFA500');

  const textColor = intensity === 'critical'
    ? (display.criticalColor || '#EF4444')
    : (display.textColor || '#FFFFFF');
  const otherItemsFontFamily = display.fontFamily || DEFAULT_TIMER_DISPLAY.fontFamily;
  const alignItems = display.timerAlign === 'left'
    ? 'flex-start'
    : display.timerAlign === 'right'
      ? 'flex-end'
      : 'center';

  return (
    <div
      className={className}
      style={{
        background: paintToCss(display.backgroundPaint, display.backgroundColor || '#000000'),
        fontFamily: otherItemsFontFamily,
        contain: 'layout paint style',
        isolation: 'isolate',
      }}
    >
      <ProjectionExitHint visible={isProjectionMode && showProjectionExitHint} />
      <AnimatePresence initial={false} mode="sync">
        <TimeDisplayFrame
          key={displayModeKey}
          display={display}
          value={value}
          label={label}
          accentColor={accentColor}
          textColor={textColor}
          intensity={intensity}
          flashing={shouldFlashTimerDisplay(timerState, display, now)}
          timerState={timerState}
          progress={progress}
          clockParts={clockParts}
          clockValue={clockValue}
          isWaitingForTime={isWaitingForTime}
          isFullScreenClock={isFullScreenClock}
          isBehindSchedule={isBehindSchedule}
          hasActiveTimer={hasActiveTimer}
          showSecondaryText={showSecondaryText}
          showPausedGlobalClock={showPausedGlobalClock}
          showManualItemGlobalTime={showManualItemGlobalTime}
          showActiveSecondaryGlobalClock={showActiveSecondaryGlobalClock}
          stateTransitionVariants={stateTransitionVariants}
          stateTransitionDuration={stateTransitionDuration}
          otherItemsFontFamily={otherItemsFontFamily}
          alignItems={alignItems}
          viewport={viewport}
        />
      </AnimatePresence>
    </div>
  );
}

const TimeDisplay = () => {
  const location = useLocation();
  const searchParams = new URLSearchParams(location.search);
  const isPreviewMode = searchParams.get('preview') === 'true';
  const isProjectionMode = ['1', 'true'].includes((searchParams.get('projection') || '').toLowerCase());
  const showProjectionExitHint = ['1', 'true'].includes((searchParams.get('escapeHint') || '').toLowerCase());

  const { isConnected, isAuthenticated, emitOutputMetrics } = useSocket('stage', {
    preview: isPreviewMode,
    purpose: 'time-display',
  });

  const publishTimeMetrics = React.useCallback(() => {
    if (isPreviewMode || !isConnected || !isAuthenticated) return;
    emitOutputMetrics('time', {
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      timestamp: Date.now(),
    });
  }, [emitOutputMetrics, isAuthenticated, isConnected, isPreviewMode]);

  React.useEffect(() => {
    publishTimeMetrics();
    if (isPreviewMode || !isConnected || !isAuthenticated) return undefined;
    const interval = window.setInterval(publishTimeMetrics, 5000);
    return () => window.clearInterval(interval);
  }, [isAuthenticated, isConnected, isPreviewMode, publishTimeMetrics]);

  return (
    <TimeOutputFrame
      isProjectionMode={isProjectionMode}
      showProjectionExitHint={showProjectionExitHint}
      className="relative w-screen h-screen overflow-hidden flex items-center justify-center"
    />
  );
};

export default TimeDisplay;
