import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createTimerSlice } from '../src/context/lyricsStore/timerSlice.js';
import {
  createLatestElementRef,
  doesTextElementFit,
  getTextFitShape,
  getWorstCaseFitText,
} from '../src/hooks/useAutoFitText.js';
import {
  MAX_TIMER_SETS,
  applyScheduleItemDuration,
  getTimerDisplay,
  getTimerProgress,
  isTimerVisiblyActive,
  normalizeTimerControlSettings,
  normalizeTimerDisplaySettings,
  normalizeTimerState,
  resetActiveTimerRuntime,
  shouldShowGlobalClockDuringPause,
  shouldShowGlobalTimeForManualScheduleItem,
  shouldFlashTimerDisplay,
} from '../src/utils/timerUtils.js';

function createTimerStoreHarness() {
  let currentState;
  let updateCount = 0;
  const set = (update) => {
    const next = typeof update === 'function' ? update(currentState) : update;
    if (!next || Object.keys(next).length === 0) return;
    updateCount += 1;
    currentState = { ...currentState, ...next };
  };

  currentState = createTimerSlice(set, (settings) => settings);

  return {
    getState: () => currentState,
    getUpdateCount: () => updateCount,
  };
}

test('timer autofit measures intrinsic overflow instead of a clipped or transformed box', () => {
  assert.equal(doesTextElementFit({
    scrollWidth: 720,
    scrollHeight: 180,
    offsetWidth: 480,
    offsetHeight: 180,
  }, 500, 240), false);

  assert.equal(doesTextElementFit({
    scrollWidth: 480,
    scrollHeight: 180,
    offsetWidth: 480,
    offsetHeight: 180,
  }, 500, 240), true);
});

test('timer autofit keeps the entering display refs when the previous display exits', () => {
  let currentElement = null;
  const setElement = (next) => {
    currentElement = typeof next === 'function' ? next(currentElement) : next;
  };
  const attachElement = createLatestElementRef(setElement);
  const exitingElement = { id: 'global-clock' };
  const enteringElement = { id: 'timer' };

  const releaseExitingElement = attachElement(exitingElement);
  const releaseEnteringElement = attachElement(enteringElement);
  releaseExitingElement();

  assert.equal(currentElement, enteringElement);

  releaseEnteringElement();
  assert.equal(currentElement, null);
});

test('timer autofit sizes digits against the widest glyph so later same-shape values cannot overflow', () => {
  const digitWidths = { 0: 10, 1: 4, 2: 9, 3: 9, 4: 10, 5: 9, 6: 10, 7: 8, 8: 11, 9: 10 };
  const measureDigit = (digit) => digitWidths[digit];

  assert.equal(getWorstCaseFitText('1:11', measureDigit), '8:88');
  assert.equal(getWorstCaseFitText('10:42 PM', measureDigit), '88:88 PM');
  assert.equal(getWorstCaseFitText('Waiting for time...', measureDigit), 'Waiting for time...');
  assert.equal(getWorstCaseFitText('', measureDigit), '');
});

test('time display fits each keyed display state separately during state transitions', async () => {
  const timeDisplaySource = await readFile(
    new URL('../src/pages/TimeDisplay.jsx', import.meta.url),
    'utf8',
  );
  const frameStart = timeDisplaySource.indexOf('const TimeDisplayFrame');
  // The output frame holds the keyed states; the /time page and previews both render it.
  const pageStart = timeDisplaySource.indexOf('export function TimeOutputFrame');

  // AnimatePresence can re-enter an exiting display without re-running refs, so a single
  // page-level measurement can end up sizing a display that is no longer on screen.
  assert.notEqual(frameStart, -1);
  assert.match(timeDisplaySource.slice(frameStart, pageStart), /useAutoFitText\(/);
  assert.doesNotMatch(timeDisplaySource.slice(pageStart), /useAutoFitText\(/);
  assert.match(timeDisplaySource.slice(pageStart), /<AnimatePresence[\s\S]*<TimeDisplayFrame[\s\S]*key=\{displayModeKey\}/);
});

test('timer-control preview auto-fits hour-long timer values to its own bounds', async () => {
  const timerControlSource = await readFile(
    new URL('../src/components/TimerControlModule.jsx', import.meta.url),
    'utf8',
  );

  assert.match(timerControlSource, /useAutoFitText/);
  assert.match(timerControlSource, /getTextFitShape\(previewValue\)/);
  assert.match(timerControlSource, /ref=\{containerRef\}/);
  assert.match(timerControlSource, /ref=\{textRef\}/);
  assert.doesNotMatch(timerControlSource, /clamp\(4rem, 12vw, 10rem\)/);
  assert.notEqual(getTextFitShape('59:59'), getTextFitShape('1:00:00'));
  assert.equal(getTextFitShape('1:00:00'), getTextFitShape('9:59:59'));
});

test('timer-control preview ticks on the projected display\'s second boundaries regardless of focus', async () => {
  const timerControlSource = await readFile(
    new URL('../src/components/TimerControlModule.jsx', import.meta.url),
    'utf8',
  );
  const previewStart = timerControlSource.indexOf('const TimerPreview');
  const previewSource = timerControlSource.slice(previewStart, timerControlSource.indexOf('TimerPreview.displayName'));

  assert.match(timerControlSource, /createTimerRenderClock\(\{[\s\S]*activeRenderIntervalMs:\s*1000/);
  assert.match(previewSource, /useTimerPreviewNow\(timerState, needsClock\)/);
  // The preview used to slow to 2 s when unfocused and 5–15 s otherwise.
  assert.doesNotMatch(timerControlSource, /useWindowActive|previewTickMs|document\.hasFocus\(\)/);
});

test('timer autofit invalidates cached measurements after projection routing and visibility flicker', async () => {
  const [autoFitSource, outputRegistrySource, projectOutputSource] = await Promise.all([
    readFile(new URL('../src/hooks/useAutoFitText.js', import.meta.url), 'utf8'),
    readFile(new URL('../shared/outputRegistry.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/ProjectOutputModal.jsx', import.meta.url), 'utf8'),
  ]);

  assert.match(outputRegistrySource, /PROJECTION_SYNC_CHANNEL/);
  assert.match(projectOutputSource, /new BroadcastChannel\(PROJECTION_SYNC_CHANNEL\)/);
  assert.match(autoFitSource, /new BroadcastChannel\(PROJECTION_SYNC_CHANNEL\)/);
  assert.match(autoFitSource, /addEventListener\('resize', scheduleRecoveryFit\)/);
  assert.match(autoFitSource, /addEventListener\('pageshow', scheduleRecoveryFit\)/);
  assert.match(autoFitSource, /addEventListener\('visibilitychange', recoverWhenVisible\)/);
  assert.match(autoFitSource, /scheduleFit\(\{ ignoreCache: true \}\)/);
});

test('schedule timer transport keeps time adjustments separate from previous and next navigation', async () => {
  const timerLayoutSource = await readFile(
    new URL('../src/components/TimerControlLayout.jsx', import.meta.url),
    'utf8',
  );

  assert.match(timerLayoutSource, /actions\.addTime\(-300000\)[\s\S]*?>-5m</);
  assert.match(timerLayoutSource, /actions\.jumpToSet\(timerState\.activeSetIndex - 1\)/);
  assert.match(timerLayoutSource, /<SkipBack[^>]*\s\/>Previous/);
  assert.match(timerLayoutSource, /grid grid-cols-2 gap-2[\s\S]*?<SkipForward[^>]*\s\/>\{[^\n]*'Next'[^\n]*'Finish'/);
});

test('timer progress advances for normalized stage panel countdown state', () => {
  const startTime = 1_000_000;
  const durationMs = 5 * 60_000;
  const timerState = {
    status: 'running',
    running: true,
    paused: false,
    mode: 'countdown',
    phase: 'timer',
    durationMs,
    startTime,
    endTime: startTime + durationMs,
  };

  assert.equal(getTimerProgress(timerState, startTime), 0);
  assert.equal(getTimerProgress(timerState, startTime + (durationMs / 2)), 0.5);
  assert.equal(getTimerProgress(timerState, startTime + durationMs), 1);
});

test('timer progress is zero for legacy stage payload without duration', () => {
  const now = 1_000_000;
  assert.equal(getTimerProgress({
    running: true,
    paused: false,
    endTime: now + 60_000,
    remaining: null,
  }, now), 0);
});

test('expired terminal countdown is not visibly active', () => {
  const startTime = 1_000_000;
  const durationMs = 60_000;
  assert.equal(isTimerVisiblyActive({
    status: 'running',
    running: true,
    paused: false,
    mode: 'countdown',
    phase: 'timer',
    durationMs,
    startTime,
    endTime: startTime + durationMs,
    overrunMode: false,
    sets: [],
  }, startTime + durationMs + 1), false);
});

test('expired countdown remains visibly active when a next set should auto-start', () => {
  const startTime = 1_000_000;
  const durationMs = 60_000;
  assert.equal(isTimerVisiblyActive({
    status: 'running',
    running: true,
    paused: false,
    mode: 'countdown',
    phase: 'timer',
    durationMs,
    startTime,
    endTime: startTime + durationMs,
    activeSetIndex: 0,
    autoStartNext: true,
    sets: [
      { id: 'set-1', label: 'Timer 1', durationMs },
      { id: 'set-2', label: 'Timer 2', durationMs },
    ],
  }, startTime + durationMs + 1), true);
});

test('overrun and paused timers remain visibly active', () => {
  const startTime = 1_000_000;
  const durationMs = 60_000;
  const expired = {
    status: 'running',
    running: true,
    paused: false,
    mode: 'countdown',
    phase: 'timer',
    durationMs,
    startTime,
    endTime: startTime + durationMs,
  };

  assert.equal(isTimerVisiblyActive({
    ...expired,
    overrunMode: true,
  }, startTime + durationMs + 1), true);

  assert.equal(isTimerVisiblyActive({
    ...expired,
    paused: true,
    pausedRemainingMs: 10_000,
  }, startTime + durationMs + 1), true);
});

test('reconciled overdue schedule items display overtime and remain visibly active', () => {
  const state = {
    status: 'running',
    running: true,
    paused: false,
    mode: 'countdown',
    phase: 'timer',
    durationMs: 60_000,
    startTime: 1_000_000,
    endTime: 1_060_000,
    scheduleReconciliationHold: true,
    overrunMode: false,
  };

  assert.equal(getTimerDisplay(state, 1_090_000), '+0:30');
  assert.equal(isTimerVisiblyActive(state, 1_090_000), true);
  assert.equal(getTimerDisplay({
    ...state,
    paused: true,
    endTime: null,
    pausedRemainingMs: 0,
    schedulePausedOverrunMs: 45_000,
  }, 1_090_000), '+0:45');
});

test('timer display scale normalization preserves defaults, migrations, and custom settings', () => {
  const defaults = normalizeTimerDisplaySettings({});

  assert.equal(defaults.otherItemsScale, 0.1);
  assert.equal(defaults.globalClockScale, 0.1);

  const untouchedLegacy = normalizeTimerDisplaySettings({
    otherItemsScale: 0.15,
    globalClockScale: 0.15,
    displayUpdatedAt: 0,
  });

  assert.equal(untouchedLegacy.otherItemsScale, 0.1);
  assert.equal(untouchedLegacy.globalClockScale, 0.1);

  const customLegacySized = normalizeTimerDisplaySettings({
    otherItemsScale: 0.15,
    globalClockScale: 0.15,
    displayUpdatedAt: 1_000_000,
  });

  assert.equal(customLegacySized.otherItemsScale, 0.15);
  assert.equal(customLegacySized.globalClockScale, 0.15);

  const state = normalizeTimerState({
    display: {
      otherItemsScale: 0.15,
      globalClockScale: 0.15,
      displayUpdatedAt: 0,
    },
  });

  assert.equal(state.display.otherItemsScale, 0.1);
  assert.equal(state.display.globalClockScale, 0.1);
});

test('the timer look upgrades only where the old default was never changed', () => {
  const fresh = normalizeTimerDisplaySettings({});
  assert.notEqual(fresh.timerFontFamily, 'Bebas Neue');
  assert.notEqual(fresh.accentColor, fresh.warningColor);

  const oldDefault = {
    fontFamily: 'Bebas Neue', timerFontFamily: 'Bebas Neue', textColor: '#FFFFFF', accentColor: '#FFA500',
    warningColor: '#F59E0B', criticalColor: '#EF4444', backgroundColor: '#000000', timerBold: true,
    otherItemsScale: 0.1, globalClockScale: 0.1,
  };
  // Using "Flash display" stamps the settings without restyling anything.
  const flashed = normalizeTimerDisplaySettings({ ...oldDefault, displayUpdatedAt: 1_000_000, clockHour12: true });
  assert.equal(flashed.timerFontFamily, fresh.timerFontFamily);
  assert.equal(flashed.accentColor, fresh.accentColor);
  assert.equal(flashed.clockHour12, true);
  assert.equal(flashed.displayUpdatedAt, 1_000_000);

  const customised = normalizeTimerDisplaySettings({ ...oldDefault, textColor: '#00FF00' });
  assert.equal(customised.timerFontFamily, 'Bebas Neue');
  assert.equal(customised.accentColor, '#FFA500');

  // Choosing the old look again afterwards sticks.
  const chosen = normalizeTimerDisplaySettings({ ...fresh, ...oldDefault });
  assert.equal(chosen.timerFontFamily, 'Bebas Neue');
  assert.deepEqual(normalizeTimerDisplaySettings(chosen), chosen);
});

test('timer display sync ignores equal timestamped settings', () => {
  const store = createTimerStoreHarness();
  const firstSettings = normalizeTimerDisplaySettings({
    label: 'Service Timer',
    accentColor: '#22C55E',
    displayUpdatedAt: 1_000_000,
  });

  store.getState().updateTimerDisplaySettings(firstSettings, { touch: false });
  assert.equal(store.getUpdateCount(), 1);
  const syncedSettingsRef = store.getState().timerDisplaySettings;

  store.getState().updateTimerDisplaySettings(firstSettings, { touch: false });

  assert.equal(store.getUpdateCount(), 1);
  assert.equal(store.getState().timerDisplaySettings, syncedSettingsRef);
});

test('timer control settings cap timer sets at the schedule limit', () => {
  const settings = normalizeTimerControlSettings({
    sets: Array.from({ length: MAX_TIMER_SETS + 2 }, (_, index) => ({
      id: `set-${index + 1}`,
      label: `Timer ${index + 1}`,
      durationMs: 60_000,
    })),
  });

  assert.equal(settings.sets.length, MAX_TIMER_SETS);
  assert.equal(settings.sets.at(-1).label, `Timer ${MAX_TIMER_SETS}`);
});

test('timer control settings preserve an empty schedule as a clean slate', () => {
  assert.deepEqual(normalizeTimerControlSettings({}).sets, []);
  assert.deepEqual(normalizeTimerControlSettings({ sets: [] }).sets, []);
  assert.deepEqual(normalizeTimerControlSettings({
    sets: [
      { id: 'timer-set-1', label: 'Timer 1', durationMs: 300_000 },
      { id: 'timer-set-2', label: 'Timer 2', durationMs: 300_000 },
    ],
  }).sets, []);
});

test('timer control settings preserve a valid optional schedule event start', () => {
  assert.equal(normalizeTimerControlSettings({ scheduleEventStartTime: '09:30' }).scheduleEventStartTime, '09:30');
  assert.equal(normalizeTimerControlSettings({ scheduleEventStartTime: '25:00' }).scheduleEventStartTime, '');
  assert.equal(normalizeTimerControlSettings({ scheduleEventDate: '2026-07-22' }).scheduleEventDate, '2026-07-22');
  assert.equal(normalizeTimerControlSettings({ scheduleEventDate: '2026-02-30' }).scheduleEventDate, '');
});

test('timer control settings preserve threshold ordering and unique schedule item ids', () => {
  const settings = normalizeTimerControlSettings({
    warningSeconds: 10,
    criticalSeconds: 30,
    sets: [
      { id: 'same', label: 'First', durationMs: 60_000 },
      { id: 'same', label: 'Second', durationMs: 60_000 },
    ],
  });

  assert.equal(settings.warningSeconds, 10);
  assert.equal(settings.criticalSeconds, 10);
  assert.deepEqual(settings.sets.map((item) => item.id), ['same', 'same-2']);
});

test('timer state normalization caps runtime timer sets at the schedule limit', () => {
  const state = normalizeTimerState({
    activeSetIndex: MAX_TIMER_SETS + 4,
    sets: Array.from({ length: MAX_TIMER_SETS + 3 }, (_, index) => ({
      id: `runtime-${index + 1}`,
      label: `Runtime ${index + 1}`,
      durationMs: 60_000,
    })),
  });

  assert.equal(state.sets.length, MAX_TIMER_SETS);
  assert.equal(state.activeSetIndex, MAX_TIMER_SETS - 1);
});

test('timer normalization preserves manual schedule items', () => {
  const state = normalizeTimerState({
    sets: [
      { id: 'manual', label: 'Open ministry', durationMs: null, timed: false },
    ],
  });

  assert.equal(state.sets.length, 1);
  assert.equal(state.sets[0].timed, false);
  assert.equal(state.sets[0].durationMs, null);
});

test('manual schedule items show global time by default and respect the schedule opt-out', () => {
  const manualState = normalizeTimerState({
    status: 'running',
    running: true,
    mode: 'countup',
    phase: 'timer',
    sets: [{ id: 'manual', label: 'Open ministry', durationMs: null, timed: false }],
  });

  assert.equal(manualState.scheduleShowGlobalTimeDuringManualItems, true);
  assert.equal(shouldShowGlobalTimeForManualScheduleItem(manualState), true);
  assert.equal(shouldShowGlobalTimeForManualScheduleItem({
    ...manualState,
    scheduleShowGlobalTimeDuringManualItems: false,
  }), false);
  assert.equal(shouldShowGlobalTimeForManualScheduleItem({
    ...manualState,
    phase: 'indicator',
  }), false);
  assert.equal(shouldShowGlobalTimeForManualScheduleItem({
    ...manualState,
    mode: 'countdown',
    sets: [{ id: 'timed', label: 'Welcome', durationMs: 60_000, timed: true }],
  }), false);
});

test('paused timers show the global clock only when the explicit option is enabled', () => {
  const pausedTimer = normalizeTimerState({
    status: 'paused',
    running: true,
    paused: true,
    showGlobalClockDuringPause: true,
  });

  assert.equal(shouldShowGlobalClockDuringPause(pausedTimer), true);
  assert.equal(shouldShowGlobalClockDuringPause({ ...pausedTimer, showGlobalClockDuringPause: false }), false);
  assert.equal(shouldShowGlobalClockDuringPause({ ...pausedTimer, paused: false }), false);
  assert.equal(shouldShowGlobalClockDuringPause({ ...pausedTimer, running: false }), false);
});

test('timer state normalization keeps runtime schedule fields internally consistent', () => {
  const state = normalizeTimerState({
    warningMs: 10_000,
    criticalMs: 30_000,
    activeSetIndex: 1.8,
    scheduleEventStartTime: '09:30',
    indicatorDurationMs: 0,
    sets: [
      { id: 'same', label: 'First', durationMs: 60_000 },
      { id: 'same', label: 'Second', durationMs: 60_000 },
    ],
  });

  assert.equal(state.criticalMs, 10_000);
  assert.equal(state.activeSetIndex, 1);
  assert.equal(state.scheduleEventStartTime, '09:30');
  assert.equal(state.indicatorDurationMs, 0);
  assert.deepEqual(state.sets.map((item) => item.id), ['same', 'same-2']);
});

test('active timer runtime is reset when hydrating a new app session', () => {
  const startTime = 1_000_000;
  const state = resetActiveTimerRuntime({
    status: 'running',
    running: true,
    paused: false,
    mode: 'countdown',
    durationMs: 5 * 60_000,
    startTime,
    endTime: startTime + (5 * 60_000),
    display: {
      label: 'Service Timer',
      displayUpdatedAt: 10,
    },
  });

  assert.equal(state.status, 'idle');
  assert.equal(state.running, false);
  assert.equal(state.paused, false);
  assert.equal(state.endTime, null);
  assert.equal(state.remaining, null);
  assert.equal(state.durationMs, 0);
  assert.equal(state.display.label, 'Service Timer');
});

test('timer flash modes: off, critical only (default), critical and after zero, and always', () => {
  const startTime = 1_000_000;
  const durationMs = 120_000;
  const running = {
    status: 'running',
    running: true,
    paused: false,
    mode: 'countdown',
    phase: 'timer',
    durationMs,
    startTime,
    endTime: startTime + durationMs,
    warningMs: 60_000,
    criticalMs: 30_000,
    sets: [],
  };
  const early = startTime + 10_000;
  const critical = startTime + durationMs - 10_000;
  const pastZero = startTime + durationMs + 5_000;
  const finished = { ...running, status: 'finished', running: false, finished: true };
  const idle = { ...running, status: 'idle', running: false, endTime: null, startTime: null };
  const flash = (state, now, flashMode) => shouldFlashTimerDisplay(state, { flashMode }, now);

  assert.equal(normalizeTimerDisplaySettings({}).flashMode, 'critical');
  assert.equal(normalizeTimerDisplaySettings({ flashMode: 'sometimes' }).flashMode, 'critical');
  assert.equal(normalizeTimerDisplaySettings({ flashMode: 'afterZero' }).flashMode, 'afterZero');

  for (const now of [early, critical, pastZero]) assert.equal(flash(running, now, 'off'), false);

  assert.equal(flash(running, early, undefined), false);
  assert.equal(flash(running, critical, undefined), true);
  assert.equal(flash(running, pastZero, 'critical'), false);
  assert.equal(flash(finished, pastZero, 'critical'), false);

  assert.equal(flash(running, early, 'afterZero'), false);
  assert.equal(flash(running, critical, 'afterZero'), true);
  assert.equal(flash(running, pastZero, 'afterZero'), true);
  assert.equal(flash({ ...running, overrunMode: true }, pastZero, 'afterZero'), true);
  assert.equal(flash(finished, pastZero, 'afterZero'), true);
  assert.equal(flash(idle, pastZero, 'afterZero'), false);

  assert.equal(flash(running, early, 'always'), true);
  assert.equal(flash({ ...running, mode: 'countup', endTime: null }, early, 'always'), true);
  assert.equal(flash({ ...running, paused: true, status: 'paused', pausedRemainingMs: 60_000 }, early, 'always'), false);
  assert.equal(flash(idle, early, 'always'), false);
});

test('a manual flash pulses the display whatever it shows, independent of the flash mode', () => {
  const startTime = 1_000_000;
  const running = {
    status: 'running',
    running: true,
    paused: false,
    mode: 'countdown',
    phase: 'timer',
    durationMs: 600_000,
    startTime,
    endTime: startTime + 600_000,
    warningMs: 60_000,
    criticalMs: 30_000,
    sets: [],
  };
  const paused = { ...running, status: 'paused', paused: true, endTime: null, pausedRemainingMs: 300_000 };
  const idle = { status: 'idle', running: false, paused: false };
  const finished = { ...running, status: 'finished', running: false, finished: true, endTime: null };
  const now = startTime + 10_000;

  assert.equal(normalizeTimerDisplaySettings({}).manualFlash, false);
  assert.equal(normalizeTimerDisplaySettings({ manualFlash: 'yes' }).manualFlash, false);
  assert.equal(normalizeTimerDisplaySettings({ manualFlash: true }).manualFlash, true);

  for (const state of [running, paused, idle, finished]) {
    for (const flashMode of ['off', 'critical', 'afterZero', 'always']) {
      assert.equal(shouldFlashTimerDisplay(state, { flashMode, manualFlash: true }, now), true);
    }
  }
  assert.equal(shouldFlashTimerDisplay(idle, { flashMode: 'always', manualFlash: false }, now), false);
});

test('giving the live manual schedule item a duration turns its count-up into a countdown from now', () => {
  const startTime = 1_000_000;
  const now = startTime + 4 * 60_000;
  const sets = [
    { id: 'welcome', label: 'Welcome', durationMs: 5 * 60_000 },
    { id: 'sermon', label: 'Sermon', timed: false },
    { id: 'offering', label: 'Offering', timed: false },
  ];
  const live = normalizeTimerState({
    status: 'running',
    running: true,
    paused: false,
    mode: 'countup',
    phase: 'timer',
    label: 'Sermon',
    durationMs: 0,
    startTime,
    endTime: null,
    sets,
    activeSetIndex: 1,
    revision: 7,
  });

  const timed = applyScheduleItemDuration(live, 'sermon', 30 * 60_000, now);
  assert.equal(timed.mode, 'countdown');
  assert.equal(timed.durationMs, 30 * 60_000);
  assert.equal(timed.startTime, now);
  assert.equal(timed.endTime, now + 30 * 60_000);
  assert.equal(timed.running, true);
  assert.equal(timed.activeSetIndex, 1);
  assert.equal(timed.revision, 7);
  assert.equal(timed.sets[1].timed, true);
  assert.equal(timed.sets[1].durationMs, 30 * 60_000);
  assert.equal(getTimerDisplay(timed, now), '30:00');

  const pausedLive = { ...live, status: 'paused', paused: true, elapsedBeforePauseMs: 4 * 60_000 };
  const timedWhilePaused = applyScheduleItemDuration(pausedLive, 'sermon', 10 * 60_000, now);
  assert.equal(timedWhilePaused.mode, 'countdown');
  assert.equal(timedWhilePaused.paused, true);
  assert.equal(timedWhilePaused.endTime, null);
  assert.equal(timedWhilePaused.elapsedBeforePauseMs, 0);
  assert.equal(timedWhilePaused.pausedRemainingMs, 10 * 60_000);
  assert.equal(getTimerDisplay(timedWhilePaused, now), '10:00');

  const upcoming = applyScheduleItemDuration(live, 'offering', 5 * 60_000, now);
  assert.equal(upcoming.mode, 'countup', 'an upcoming item leaves the live count-up alone');
  assert.equal(upcoming.startTime, startTime);
  assert.equal(upcoming.sets[2].durationMs, 5 * 60_000);

  const duringTransition = { ...live, phase: 'indicator', mode: 'countdown', activeSetIndex: 0, endTime: now + 5_000 };
  const nextDuringTransition = applyScheduleItemDuration(duringTransition, 'sermon', 20 * 60_000, now);
  assert.equal(nextDuringTransition.phase, 'indicator');
  assert.equal(nextDuringTransition.endTime, now + 5_000);
  assert.equal(nextDuringTransition.sets[1].durationMs, 20 * 60_000);

  assert.equal(applyScheduleItemDuration(live, 'welcome', 60_000, now), null);
  assert.equal(applyScheduleItemDuration(live, 'missing', 60_000, now), null);
});
