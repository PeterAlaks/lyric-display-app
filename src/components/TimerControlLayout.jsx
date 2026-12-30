import React from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  AppWindowMac,
  ClockPlus,
  CloudDownload,
  MonitorUp,
  Pause,
  PencilLine,
  Play,
  Plus,
  Settings2,
  SkipBack,
  SkipForward,
  Square,
  Trash2,
  Zap,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { SegmentGroup, SettingsGroup, SettingsRow, segmentButtonClass } from '@/components/ui/settings-group';
import { Switch } from '@/components/ui/switch';
import { Tooltip } from '@/components/ui/tooltip';
import { ColorPicker } from '@/components/ui/color-picker';
import { PaintPicker } from '@/components/ui/paint-picker';
import { TimePicker } from '@/components/ui/time-picker';
import { cn } from '@/lib/utils';
import FontSelect from './FontSelect';
import useHasActiveProjection from '../hooks/useHasActiveProjection';
import { describeScheduleSourceCheck, isTimedScheduleItem } from '../../shared/scheduleUtils.js';
import { getFormattingLocale, t } from '../lib/i18n';

const QUICK_MINUTES = [1, 3, 5, 10, 15, 30];
const SOURCE_ICON_TONES = { ok: 'text-emerald-500', warn: 'text-amber-500', error: 'text-rose-500' };
const ALIGN_OPTIONS = [
  { value: 'left', label: 'Align timer left', icon: AlignLeft },
  { value: 'center', label: 'Align timer center', icon: AlignCenter },
  { value: 'right', label: 'Align timer right', icon: AlignRight },
];

const formatScheduleClock = (timestamp) => new Intl.DateTimeFormat(getFormattingLocale(), {
  hour: 'numeric',
  minute: '2-digit',
}).format(new Date(timestamp));

const formatScheduleVariance = (varianceMs) => {
  const minutes = Math.max(1, Math.ceil(Math.abs(Number(varianceMs) || 0) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder ? `${hours}h ${remainder}m` : `${hours}h`;
};

const describeScheduleVariance = (projection) => {
  if (!Number.isFinite(projection.varianceMs)) return null;
  if (projection.varianceMs > 0) {
    const variance = [formatScheduleVariance(projection.varianceMs)];
    return projection.isEstimate ? t('At least {0} behind the ideal end.', variance) : t('{0} behind the ideal end.', variance);
  }
  return projection.varianceMs < -60_000
    ? t('{0} available before the ideal end.', [formatScheduleVariance(projection.varianceMs)])
    : t('Aligned with the ideal end time.');
};

const getTimerStatus = (timerState) => {
  if (!timerState.running) return { label: 'Stopped', dot: 'bg-gray-400 dark:bg-gray-500' };
  if (timerState.awaitingNext) return { label: 'Waiting for next item', dot: 'bg-amber-500' };
  if (timerState.paused) return { label: 'Paused', dot: 'bg-amber-500' };
  return { label: 'Running', dot: 'bg-emerald-500' };
};

const BADGE_TONES = {
  green: { dark: 'bg-emerald-400/10 text-emerald-300', light: 'bg-emerald-50 text-emerald-700' },
  amber: { dark: 'bg-amber-400/10 text-amber-200', light: 'bg-amber-50 text-amber-700' },
  blue: { dark: 'bg-blue-400/10 text-blue-300', light: 'bg-blue-50 text-blue-700' },
  gray: { dark: 'bg-white/[0.06] text-gray-300', light: 'bg-black/[0.05] text-gray-600' },
};

const StatusBadge = ({ tone = 'gray', darkMode, children }) => (
  <span className={cn(
    'inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-medium',
    darkMode ? BADGE_TONES[tone].dark : BADGE_TONES[tone].light
  )}>
    {children}
  </span>
);

const panelClass = (darkMode) => cn(
  'overflow-hidden rounded-lg border',
  darkMode ? 'border-white/[0.08] bg-white/[0.02]' : 'border-black/[0.09] bg-white'
);

const TimerControlLayout = ({
  darkMode,
  theme,
  useSets,
  active,
  activeTimerUsesSets,
  liveControlReady,
  timerState,
  actions,
  preview,
  canStartTimer,
  handleStart,
  handleStop,
  handleControlViewChange,
  handleOpenProjectOutput,
  handleOpenTimeDisplay,
  handleOpenDisplaySettings,
  handleOpenScheduleCreator,
  handleOpenScheduleSource,
  scheduleSourceStatus,
  handleClearSchedule,
  handleTimingAlertsChange,
  handleSetScheduleItemDuration,
  handleToggleManualFlash,
  mode,
  durationMinutes,
  targetTime,
  targetHourFormat,
  warningSeconds,
  criticalSeconds,
  overrunMode,
  showGlobalClockDuringPause,
  scheduleItems,
  hasSavedSchedule,
  visibleScheduleTitle,
  scheduleIdealEndTime,
  scheduleProjection,
  autoStartNext,
  indicatorEnabled,
  indicatorSeconds,
  indicatorLabel,
  scheduleNotificationsEnabled,
  displaySettings,
  setTimerControlSettings,
  applyTimerControlSettings,
  applyTimerDisplaySettings,
  applyTimerLabel,
}) => {
  const hasActiveProjection = useHasActiveProjection();
  // The saved schedule source's latest check, for the header icon (none when no source is saved).
  const sourceStatus = scheduleSourceStatus?.url
    ? describeScheduleSourceCheck(scheduleSourceStatus.lastCheck, (at) => new Intl.DateTimeFormat(getFormattingLocale(), { hour: 'numeric', minute: '2-digit' }).format(new Date(at)))
    : null;
  const { dividerClass, mutedText, outlineButtonClass, headerIconButtonClass } = theme;
  const status = getTimerStatus(timerState);
  const itemCount = activeTimerUsesSets && timerState.sets?.length > 0
    ? `Item ${timerState.activeSetIndex + 1} of ${timerState.sets.length}`
    : null;

  return (
    <div className={`flex h-full flex-col ${darkMode ? 'bg-gray-900 text-gray-100' : 'bg-gray-50 text-gray-900'}`}>
      <header className={`grid h-14 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-4 border-b px-6 ${darkMode ? 'border-white/[0.07] bg-white/[0.02]' : 'border-black/[0.07] bg-white'}`}>
        <div className="flex min-w-0 items-center gap-3">
          <h1 className="truncate text-[15px] font-semibold tracking-[-0.01em]">Timer Control</h1>
          {!liveControlReady && <StatusBadge tone="amber" darkMode={darkMode}>Reconnecting</StatusBadge>}
        </div>

        <div
          className={`timer-control-mode-tabs relative grid grid-cols-2 items-center rounded-full border p-1 ${darkMode ? 'border-white/[0.08] bg-black/30' : 'border-black/[0.06] bg-black/[0.04]'}`}
          role="tablist"
          aria-label="Timer control mode"
        >
          <span
            aria-hidden="true"
            className={`timer-control-mode-indicator absolute bottom-1 left-1 top-1 w-[calc(50%-0.25rem)] rounded-full shadow-sm transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${darkMode ? 'bg-gray-700' : 'bg-white'}`}
            style={{ transform: useSets ? 'translateX(100%)' : 'translateX(0)' }}
          />
          {[
            { value: 'manual', label: 'Manual' },
            { value: 'schedule', label: 'Schedule' },
          ].map((view) => {
            const selected = (useSets ? 'schedule' : 'manual') === view.value;
            return (
              <button
                key={view.value}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => handleControlViewChange(view.value)}
                className={`relative z-10 min-w-28 rounded-full px-4 py-1 text-[13px] font-medium transition-colors duration-200 ${selected
                  ? (darkMode ? 'text-white' : 'text-gray-950')
                  : (darkMode ? 'text-gray-400 hover:text-gray-200' : 'text-gray-500 hover:text-gray-800')}`}
              >
                <span className="inline-flex items-center gap-2">
                  {view.label}
                  {view.value === 'schedule' && activeTimerUsesSets && (
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" title="Schedule running" />
                  )}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-end gap-1">
          <Tooltip content="Project time display to this monitor or an external display" side="bottom">
            <Button type="button" variant="ghost" size="icon" className={`h-8 w-8 ${headerIconButtonClass}`} onClick={handleOpenProjectOutput} aria-label="Project Time Display">
              <MonitorUp className={`h-4 w-4 ${hasActiveProjection ? 'text-emerald-500' : ''}`} />
            </Button>
          </Tooltip>
          <Tooltip content="Open time display window" side="bottom">
            <Button type="button" variant="ghost" size="icon" className={`h-8 w-8 ${headerIconButtonClass}`} onClick={handleOpenTimeDisplay} aria-label="Open Time Display">
              <AppWindowMac className="h-4 w-4" />
            </Button>
          </Tooltip>
          {handleOpenScheduleSource && (
            <Tooltip content={sourceStatus ? `Schedule source · ${sourceStatus.text}` : 'Schedule source'} side="bottom">
              <Button type="button" variant="ghost" size="icon" className={`h-8 w-8 ${headerIconButtonClass}`} onClick={handleOpenScheduleSource} aria-label={sourceStatus ? `Schedule source: ${sourceStatus.text}` : 'Schedule source'}>
                {/* Coloured like the auth and projection icons: green when working, amber when it can't be reached, rose when the token is refused. */}
                <CloudDownload className={`h-4 w-4 ${SOURCE_ICON_TONES[sourceStatus?.tone] || ''}`} />
              </Button>
            </Tooltip>
          )}
          <span aria-hidden="true" className={`mx-1 h-5 w-px ${darkMode ? 'bg-white/10' : 'bg-black/10'}`} />
          <Tooltip content="Timer display settings" side="bottom">
            <Button type="button" variant="ghost" size="icon" className={`h-8 w-8 ${headerIconButtonClass}`} onClick={handleOpenDisplaySettings} aria-label="Timer display settings">
              <Settings2 className="h-4 w-4" />
            </Button>
          </Tooltip>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto" style={{ scrollbarGutter: 'stable' }}>
        <main className="mx-auto grid max-w-[1560px] grid-cols-[minmax(280px,360px)_minmax(420px,1fr)_minmax(260px,340px)] items-start gap-6 px-6 py-6">
          <section className="min-w-0 space-y-6" aria-label={useSets ? 'Schedule' : 'Manual timer'}>
            {!useSets ? (
              <ManualControls
                darkMode={darkMode}
                theme={theme}
                mode={mode}
                durationMinutes={durationMinutes}
                targetTime={targetTime}
                targetHourFormat={targetHourFormat}
                warningSeconds={warningSeconds}
                criticalSeconds={criticalSeconds}
                overrunMode={overrunMode}
                showGlobalClockDuringPause={showGlobalClockDuringPause}
                displaySettings={displaySettings}
                setTimerControlSettings={setTimerControlSettings}
                applyTimerControlSettings={applyTimerControlSettings}
                applyTimerLabel={applyTimerLabel}
              />
            ) : (
              <ScheduleControls
                darkMode={darkMode}
                theme={theme}
                activeTimerUsesSets={activeTimerUsesSets}
                liveControlReady={liveControlReady}
                scheduleItems={scheduleItems}
                hasSavedSchedule={hasSavedSchedule}
                visibleScheduleTitle={visibleScheduleTitle}
                scheduleIdealEndTime={scheduleIdealEndTime}
                scheduleProjection={scheduleProjection}
                targetHourFormat={targetHourFormat}
                autoStartNext={autoStartNext}
                indicatorEnabled={indicatorEnabled}
                indicatorSeconds={indicatorSeconds}
                indicatorLabel={indicatorLabel}
                scheduleNotificationsEnabled={scheduleNotificationsEnabled}
                warningSeconds={warningSeconds}
                criticalSeconds={criticalSeconds}
                handleOpenScheduleCreator={handleOpenScheduleCreator}
                handleClearSchedule={handleClearSchedule}
                handleTimingAlertsChange={handleTimingAlertsChange}
                handleSetScheduleItemDuration={handleSetScheduleItemDuration}
                activeSetIndex={timerState.activeSetIndex}
                activePhase={timerState.phase}
                setTimerControlSettings={setTimerControlSettings}
                applyTimerControlSettings={applyTimerControlSettings}
              />
            )}
          </section>

          <section className={cn('min-w-0', panelClass(darkMode))} aria-label="Preview and transport">
            <div className={`flex h-11 items-center justify-between gap-3 border-b px-4 ${dividerClass}`}>
              <h2 className="text-[13px] font-semibold">Preview</h2>
              <span className={`flex min-w-0 items-center gap-2 text-xs ${mutedText}`} aria-live="polite">
                <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${status.dot}`} />
                <span className={`font-medium ${darkMode ? 'text-gray-200' : 'text-gray-800'}`}>{status.label}</span>
                {itemCount && <span className="truncate tabular-nums">· {itemCount}</span>}
              </span>
            </div>
            <div className="p-4">{preview}</div>
            <div className={`border-t p-4 ${dividerClass}`}>
              <TimerTransport
                darkMode={darkMode}
                useSets={useSets}
                active={active}
                activeTimerUsesSets={activeTimerUsesSets}
                liveControlReady={liveControlReady}
                timerState={timerState}
                actions={actions}
                canStartTimer={canStartTimer}
                handleStart={handleStart}
                handleStop={handleStop}
                manualFlash={Boolean(displaySettings.manualFlash)}
                handleToggleManualFlash={handleToggleManualFlash}
                outlineButtonClass={outlineButtonClass}
                mutedText={mutedText}
              />
            </div>
          </section>

          <StylingControls
            darkMode={darkMode}
            theme={theme}
            displaySettings={displaySettings}
            applyTimerDisplaySettings={applyTimerDisplaySettings}
          />
        </main>
      </div>
    </div>
  );
};

const ThresholdRows = ({ darkMode, theme, disabled = false, warningSeconds, criticalSeconds, applyTimerControlSettings }) => {
  const { mutedText, inputClass } = theme;
  return (
    <>
      <SettingsRow label="Warn at" description="Seconds left when the timer shows its warning state." darkMode={darkMode} disabled={disabled}>
        <Input disabled={disabled} type="number" min="0" aria-label="Warn at, in seconds" value={warningSeconds} onChange={(event) => applyTimerControlSettings({ warningSeconds: event.target.value })} className={cn('w-20', inputClass)} />
        <span className={`w-7 text-[13px] ${mutedText}`}>sec</span>
      </SettingsRow>
      <SettingsRow label="Critical at" description="Seconds left when the timer turns red." darkMode={darkMode} disabled={disabled}>
        <Input disabled={disabled} type="number" min="0" aria-label="Critical at, in seconds" value={criticalSeconds} onChange={(event) => applyTimerControlSettings({ criticalSeconds: event.target.value })} className={cn('w-20', inputClass)} />
        <span className={`w-7 text-[13px] ${mutedText}`}>sec</span>
      </SettingsRow>
    </>
  );
};

const ManualControls = ({
  darkMode,
  theme,
  mode,
  durationMinutes,
  targetTime,
  targetHourFormat,
  warningSeconds,
  criticalSeconds,
  overrunMode,
  showGlobalClockDuringPause,
  displaySettings,
  setTimerControlSettings,
  applyTimerControlSettings,
  applyTimerLabel,
}) => {
  const { mutedText, inputClass, selectTriggerClass, selectContentClass, subtleButtonClass } = theme;
  return (
    <>
      <SettingsGroup title="Timer" darkMode={darkMode}>
        <SettingsRow label="Mode" darkMode={darkMode}>
          <Select value={mode} onValueChange={(value) => setTimerControlSettings({ mode: value })}>
            <SelectTrigger className={cn('w-36', selectTriggerClass)} aria-label="Timer mode"><SelectValue /></SelectTrigger>
            <SelectContent className={selectContentClass}>
              <SelectItem value="countdown">Countdown</SelectItem>
              <SelectItem value="countup">Count up</SelectItem>
              <SelectItem value="target">Until time</SelectItem>
            </SelectContent>
          </Select>
        </SettingsRow>
        {mode !== 'target' && mode !== 'countup' && (
          <SettingsRow label="Duration" layout="stacked" darkMode={darkMode}>
            <div className="flex items-center gap-2">
              <Input type="number" min="0" step="0.5" aria-label="Duration in minutes" value={durationMinutes} onChange={(event) => setTimerControlSettings({ durationMinutes: event.target.value })} className={cn('w-24', inputClass)} />
              <span className={`text-[13px] ${mutedText}`}>minutes</span>
            </div>
            <div className="mt-2.5 grid grid-cols-6 gap-1.5">
              {QUICK_MINUTES.map((minutes) => (
                <button key={minutes} type="button" onClick={() => setTimerControlSettings({ durationMinutes: minutes })} className={`h-7 rounded-md text-xs font-medium tabular-nums transition-colors ${subtleButtonClass}`}>
                  {minutes}m
                </button>
              ))}
            </div>
          </SettingsRow>
        )}
        {mode === 'target' && (
          <SettingsRow label="Target time" layout="stacked" darkMode={darkMode}>
            <TimePicker
              value={targetTime}
              onChange={(value) => setTimerControlSettings({ targetTime: value })}
              darkMode={darkMode}
              hourFormat={targetHourFormat}
              onHourFormatChange={(value) => setTimerControlSettings({ targetHourFormat: value })}
              ariaLabel="Target time"
              placeholder="Select target time"
              relativePreview
            />
          </SettingsRow>
        )}
        <SettingsRow label="Display label" layout="stacked" darkMode={darkMode}>
          <Input value={displaySettings.label || ''} onChange={(event) => applyTimerLabel(event.target.value)} className={inputClass} />
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup title="Alerts" darkMode={darkMode}>
        <ThresholdRows
          darkMode={darkMode}
          theme={theme}
          warningSeconds={warningSeconds}
          criticalSeconds={criticalSeconds}
          applyTimerControlSettings={applyTimerControlSettings}
        />
      </SettingsGroup>

      <SettingsGroup title="Behavior" darkMode={darkMode}>
        <SettingsRow label="Continue as overrun" description="Count beyond zero instead of ending." darkMode={darkMode}>
          <Switch checked={overrunMode} onCheckedChange={(checked) => applyTimerControlSettings({ overrunMode: checked })} size="small" variant="control" />
        </SettingsRow>
        <SettingsRow label="Show global clock during timer pause" description="Replace the paused timer with the current time." darkMode={darkMode}>
          <Switch checked={showGlobalClockDuringPause} onCheckedChange={(checked) => applyTimerControlSettings({ showGlobalClockDuringPause: checked })} size="small" variant="control" />
        </SettingsRow>
      </SettingsGroup>
    </>
  );
};

const ScheduleControls = ({
  darkMode,
  theme,
  activeTimerUsesSets,
  liveControlReady,
  scheduleItems,
  hasSavedSchedule,
  visibleScheduleTitle,
  scheduleIdealEndTime,
  scheduleProjection,
  targetHourFormat,
  autoStartNext,
  indicatorEnabled,
  indicatorSeconds,
  indicatorLabel,
  scheduleNotificationsEnabled,
  warningSeconds,
  criticalSeconds,
  handleOpenScheduleCreator,
  handleClearSchedule,
  handleTimingAlertsChange,
  handleSetScheduleItemDuration,
  activeSetIndex,
  activePhase,
  setTimerControlSettings,
  applyTimerControlSettings,
}) => {
  const { mutedText, inputClass, outlineButtonClass } = theme;
  const timedCount = scheduleItems.filter(isTimedScheduleItem).length;
  const scheduleControlsDisabled = scheduleItems.length === 0 || (activeTimerUsesSets && !liveControlReady);
  // During a run only the item on screen and those still to come can take a duration.
  const liveItemId = activeTimerUsesSets && activePhase === 'timer' ? scheduleItems[activeSetIndex]?.id : null;
  const manualItems = scheduleItems.filter((item, index) => !isTimedScheduleItem(item) && (
    !activeTimerUsesSets
    || index > activeSetIndex
    || item.id === liveItemId
  ));
  const varianceText = describeScheduleVariance(scheduleProjection);
  return (
    <>
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="truncate text-[15px] font-semibold tracking-[-0.01em]">{visibleScheduleTitle || 'Service Schedule'}</h2>
            <p className={`mt-0.5 text-[13px] ${mutedText}`}>
              {scheduleItems.length} {scheduleItems.length === 1 ? 'item' : 'items'} · {timedCount} timed
            </p>
          </div>
          <StatusBadge tone={activeTimerUsesSets ? 'green' : (hasSavedSchedule ? 'blue' : 'gray')} darkMode={darkMode}>
            {activeTimerUsesSets ? 'Running' : (hasSavedSchedule ? 'Ready' : 'Empty')}
          </StatusBadge>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" className={`min-w-0 flex-1 text-[13px] shadow-none ${outlineButtonClass}`} onClick={handleOpenScheduleCreator}>
            {scheduleItems.length > 0 ? <PencilLine className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
            {scheduleItems.length > 0 ? (activeTimerUsesSets ? 'Edit running schedule' : 'Edit schedule') : 'Create schedule'}
          </Button>
          <ManualItemDurationsButton
            darkMode={darkMode}
            theme={theme}
            items={manualItems}
            liveItemId={liveItemId}
            disabled={activeTimerUsesSets && !liveControlReady}
            onSetDuration={handleSetScheduleItemDuration}
          />
          {hasSavedSchedule && (
            <Tooltip content="Clear saved schedule" side="bottom">
              <Button variant="outline" size="icon" className={`h-8 w-8 shadow-none ${outlineButtonClass}`} onClick={handleClearSchedule} aria-label="Clear saved schedule">
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </Tooltip>
          )}
        </div>
      </div>

      {scheduleItems.length > 0 && (
        <SettingsGroup title="Progress" darkMode={darkMode}>
          <SettingsRow label="Projected end" description={varianceText} darkMode={darkMode}>
            <span className="text-sm font-semibold tabular-nums">
              {formatScheduleClock(scheduleProjection.projectedEndAt)}{scheduleProjection.isEstimate ? ' or later' : ''}
            </span>
            {scheduleProjection.status !== 'unconfigured' && (
              <StatusBadge tone={scheduleProjection.status === 'behind' ? 'amber' : 'green'} darkMode={darkMode}>
                {scheduleProjection.status === 'behind' ? 'Behind' : 'On track'}
              </StatusBadge>
            )}
          </SettingsRow>
        </SettingsGroup>
      )}

      <div className="space-y-6" aria-disabled={scheduleControlsDisabled || undefined}>
        <SettingsGroup title="Timing" darkMode={darkMode}>
          <SettingsRow label="Ideal end time" layout="stacked" darkMode={darkMode} disabled={scheduleControlsDisabled}>
            <TimePicker
              value={scheduleIdealEndTime}
              onChange={(value) => applyTimerControlSettings({ scheduleIdealEndTime: value })}
              disabled={scheduleControlsDisabled}
              darkMode={darkMode}
              hourFormat={targetHourFormat}
              onHourFormatChange={(value) => setTimerControlSettings({ targetHourFormat: value })}
              ariaLabel="Ideal end time"
              placeholder="Select ideal end"
              relativePreview
            />
          </SettingsRow>
          <SettingsRow label="Auto-start timed items" darkMode={darkMode} disabled={scheduleControlsDisabled}>
            <Switch disabled={scheduleControlsDisabled} checked={autoStartNext} onCheckedChange={(checked) => applyTimerControlSettings({ autoStartNext: checked })} size="small" variant="control" />
          </SettingsRow>
          <SettingsRow label="Transition indicator" darkMode={darkMode} disabled={scheduleControlsDisabled}>
            <Switch disabled={scheduleControlsDisabled} checked={indicatorEnabled} onCheckedChange={(checked) => applyTimerControlSettings({ indicatorEnabled: checked })} size="small" variant="control" />
          </SettingsRow>
          {indicatorEnabled && (
            <>
              <SettingsRow label="Indicator text" darkMode={darkMode} disabled={scheduleControlsDisabled} className="pl-8">
                <Input disabled={scheduleControlsDisabled} value={indicatorLabel} onChange={(event) => applyTimerControlSettings({ indicatorLabel: event.target.value })} className={cn('w-36', inputClass)} />
              </SettingsRow>
              <SettingsRow label="Indicator length" darkMode={darkMode} disabled={scheduleControlsDisabled} className="pl-8">
                <Input disabled={scheduleControlsDisabled} type="number" min="0" aria-label="Indicator length, in seconds" value={indicatorSeconds} onChange={(event) => applyTimerControlSettings({ indicatorSeconds: event.target.value })} className={cn('w-20', inputClass)} />
                <span className={`w-7 text-[13px] ${mutedText}`}>sec</span>
              </SettingsRow>
            </>
          )}
        </SettingsGroup>

        <SettingsGroup title="Alerts" darkMode={darkMode}>
          <SettingsRow label="Timing alerts" darkMode={darkMode} disabled={scheduleControlsDisabled}>
            <Switch disabled={scheduleControlsDisabled} checked={scheduleNotificationsEnabled} onCheckedChange={handleTimingAlertsChange} size="small" variant="control" />
          </SettingsRow>
          <ThresholdRows
            darkMode={darkMode}
            theme={theme}
            disabled={scheduleControlsDisabled}
            warningSeconds={warningSeconds}
            criticalSeconds={criticalSeconds}
            applyTimerControlSettings={applyTimerControlSettings}
          />
        </SettingsGroup>
      </div>
    </>
  );
};

const QUICK_ITEM_MINUTES = [5, 10, 15, 30];

// Gives a manual item a duration from a popover, so the operator does not reopen the editor.
const ManualItemDurationsButton = ({ darkMode, theme, items, liveItemId, disabled, onSetDuration }) => {
  const { mutedText, inputClass, outlineButtonClass, subtleButtonClass } = theme;
  const [draftMinutes, setDraftMinutes] = React.useState({});
  if (items.length === 0) return null;

  const setDuration = (itemId, minutes) => {
    if (!(Number(minutes) > 0)) return;
    if (onSetDuration(itemId, Number(minutes))) {
      setDraftMinutes(({ [itemId]: _applied, ...rest }) => rest);
    }
  };
  const liveItemIsManual = items.some((item) => item.id === liveItemId);
  const label = `${items.length} ${items.length === 1 ? 'item has' : 'items have'} no duration`;

  return (
    <Popover>
      <Tooltip content={`${label}. Add one without opening the editor.`} side="bottom">
        <PopoverTrigger asChild>
          <Button variant="outline" size="icon" className={`relative h-8 w-8 shadow-none ${outlineButtonClass}`} aria-label={label}>
            <ClockPlus className="h-3.5 w-3.5" />
            <span
              className={`absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold leading-none text-white ${liveItemIsManual ? 'bg-emerald-500' : 'bg-blue-500'}`}
              aria-hidden="true"
            >
              {items.length}
            </span>
          </Button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent
        align="start"
        sideOffset={6}
        className={`z-1600 w-80 rounded-lg p-0 shadow-lg ${darkMode ? 'border-white/10 bg-[#232327] text-gray-100' : 'border-black/10 bg-white text-gray-900'}`}
      >
        <div className={`border-b px-4 py-3 ${theme.dividerClass}`}>
          <p className="text-[13px] font-semibold">Add a duration</p>
          <p className={`mt-0.5 text-xs ${mutedText}`}>Minutes turn a manual item into a countdown.</p>
        </div>
        <ul className={`max-h-80 divide-y overflow-y-auto ${darkMode ? 'divide-white/[0.06]' : 'divide-black/[0.06]'}`}>
          {items.map((item) => {
            const minutes = draftMinutes[item.id] ?? '';
            const isLive = item.id === liveItemId;
            return (
              <li key={item.id} className="space-y-2 px-4 py-2.5">
                <form
                  className="flex items-center gap-2"
                  onSubmit={(event) => { event.preventDefault(); setDuration(item.id, minutes); }}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium" title={item.label}>{item.label}</span>
                    {isLive && <span className="block text-xs font-medium text-emerald-500">On screen · counts down from now</span>}
                  </span>
                  <Input
                    type="number"
                    min="0"
                    step="0.5"
                    inputMode="decimal"
                    placeholder="min"
                    aria-label={`Minutes for ${item.label}`}
                    value={minutes}
                    disabled={disabled}
                    onChange={(event) => setDraftMinutes((current) => ({ ...current, [item.id]: event.target.value }))}
                    className={`h-8 w-16 ${inputClass}`}
                  />
                  <Button
                    type="submit"
                    variant="outline"
                    size="sm"
                    disabled={disabled || !(Number(minutes) > 0)}
                    className={`h-8 px-2.5 text-xs shadow-none ${outlineButtonClass}`}
                  >
                    Set
                  </Button>
                </form>
                {isLive && (
                  <div className="grid grid-cols-4 gap-1.5">
                    {QUICK_ITEM_MINUTES.map((quickMinutes) => (
                      <button
                        key={quickMinutes}
                        type="button"
                        disabled={disabled}
                        onClick={() => setDuration(item.id, quickMinutes)}
                        className={`h-7 rounded-md text-xs font-medium tabular-nums transition-colors ${subtleButtonClass}`}
                      >
                        {quickMinutes}m
                      </button>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </PopoverContent>
    </Popover>
  );
};

const TransportRow = ({ label, mutedText, children }) => (
  <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-3">
    <span className={`text-xs font-medium ${mutedText}`}>{label}</span>
    <div className="min-w-0">{children}</div>
  </div>
);

const TimerTransport = ({ darkMode, useSets, active, activeTimerUsesSets, liveControlReady, timerState, actions, canStartTimer, handleStart, handleStop, manualFlash, handleToggleManualFlash, outlineButtonClass, mutedText }) => {
  const scheduleTransport = useSets || activeTimerUsesSets;
  const adjustDisabled = !liveControlReady || !active || timerState.mode === 'countup';
  const primaryClass = 'h-11 w-full text-sm font-semibold text-white shadow-none';
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-2">
        {!timerState.running ? (
          <Button onClick={handleStart} disabled={!canStartTimer} className={`${primaryClass} bg-green-600 hover:bg-green-700`}><Play className="h-4 w-4" />{useSets ? 'Start schedule' : 'Start'}</Button>
        ) : timerState.awaitingNext ? (
          <Button onClick={actions.advanceSchedule} disabled={!liveControlReady} className={`${primaryClass} bg-green-600 hover:bg-green-700`}><SkipForward className="h-4 w-4" />Next item</Button>
        ) : timerState.paused ? (
          <Button onClick={actions.resumeTimer} disabled={!liveControlReady} className={`${primaryClass} bg-green-600 hover:bg-green-700`}><Play className="h-4 w-4" />Resume</Button>
        ) : (
          <Button onClick={actions.pauseTimer} disabled={!liveControlReady} className={`${primaryClass} bg-amber-600 hover:bg-amber-700`}><Pause className="h-4 w-4" />Pause</Button>
        )}
        <Button variant="destructive" onClick={handleStop} disabled={!active || !liveControlReady} className="h-11 w-full text-sm font-semibold shadow-none"><Square className="h-4 w-4" />Stop</Button>
      </div>

      <TransportRow label="Adjust" mutedText={mutedText}>
        <SegmentGroup darkMode={darkMode} label="Adjust time" className={`grid h-9 w-full ${scheduleTransport ? 'grid-cols-4' : 'grid-cols-3'}`}>
          {scheduleTransport && (
            <button type="button" className={segmentButtonClass(darkMode)} onClick={() => actions.addTime(-300000)} disabled={adjustDisabled}>-5m</button>
          )}
          <button type="button" className={segmentButtonClass(darkMode)} onClick={() => actions.addTime(-60000)} disabled={adjustDisabled}>-1m</button>
          <button type="button" className={segmentButtonClass(darkMode)} onClick={() => actions.addTime(60000)} disabled={adjustDisabled}>+1m</button>
          <button type="button" className={segmentButtonClass(darkMode)} onClick={() => actions.addTime(300000)} disabled={adjustDisabled}>+5m</button>
        </SegmentGroup>
      </TransportRow>

      {scheduleTransport && (
        <TransportRow label="Schedule" mutedText={mutedText}>
          <div className="grid grid-cols-2 gap-2">
            <Button
              variant="outline"
              className={`h-9 text-[13px] shadow-none ${outlineButtonClass}`}
              onClick={() => actions.jumpToSet(timerState.activeSetIndex - 1)}
              disabled={!liveControlReady || !activeTimerUsesSets || timerState.activeSetIndex <= 0}
            >
              <SkipBack className="h-4 w-4" />Previous
            </Button>
            <Button variant="outline" className={`h-9 text-[13px] shadow-none ${outlineButtonClass}`} onClick={actions.advanceSchedule} disabled={!liveControlReady || !activeTimerUsesSets}>
              <SkipForward className="h-4 w-4" />{timerState.sets?.[timerState.activeSetIndex + 1] ? 'Next' : 'Finish'}
            </Button>
          </div>
        </TransportRow>
      )}

      <TransportRow label="Display" mutedText={mutedText}>
        <Tooltip content="Pulse the time display now, whether it shows a timer or the clock" side="bottom">
          <Button
            variant={manualFlash ? 'default' : 'outline'}
            aria-pressed={manualFlash}
            onClick={handleToggleManualFlash}
            className={`h-9 w-full text-[13px] shadow-none ${manualFlash ? 'bg-amber-500 text-white hover:bg-amber-600' : outlineButtonClass}`}
          >
            <Zap className="h-4 w-4" />{manualFlash ? 'Stop flashing' : 'Flash display'}
          </Button>
        </Tooltip>
      </TransportRow>
    </div>
  );
};

const StylingControls = ({ darkMode, theme, displaySettings, applyTimerDisplaySettings }) => {
  const { mutedText, inputClass, selectTriggerClass, selectContentClass } = theme;
  const timerAlign = displaySettings.timerAlign || 'center';
  return (
    <section className="min-w-0 space-y-6" aria-label="Appearance">
      <SettingsGroup title="Colours" darkMode={darkMode}>
        <SettingsRow label="Timer" darkMode={darkMode}>
          <ColorPicker value={displaySettings.textColor} onChange={(value) => applyTimerDisplaySettings({ textColor: value })} darkMode={darkMode} showHex aria-label="Timer colour" className={cn('w-28', inputClass)} />
        </SettingsRow>
        <SettingsRow label="Label and accent" darkMode={darkMode}>
          <ColorPicker value={displaySettings.accentColor} onChange={(value) => applyTimerDisplaySettings({ accentColor: value })} darkMode={darkMode} showHex aria-label="Label and accent colour" className={cn('w-28', inputClass)} />
        </SettingsRow>
        <SettingsRow label="Background" darkMode={darkMode}>
          <PaintPicker value={displaySettings.backgroundPaint} fallbackColor={displaySettings.backgroundColor || '#000000'} onChange={(value) => applyTimerDisplaySettings({ backgroundPaint: value, ...(value?.type === 'solid' ? { backgroundColor: value.color } : {}) })} darkMode={darkMode} showValue aria-label="Background" className={cn('w-28', inputClass)} />
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup title="Typography" darkMode={darkMode}>
        <SettingsRow label="Timer font" layout="stacked" darkMode={darkMode}>
          <FontSelect value={displaySettings.timerFontFamily} onChange={(value) => applyTimerDisplaySettings({ timerFontFamily: value })} darkMode={darkMode} containerClassName="relative w-full min-w-0" triggerClassName={`w-full min-w-0 ${inputClass}`} />
        </SettingsRow>
        <SettingsRow label="Secondary text font" layout="stacked" darkMode={darkMode}>
          <FontSelect value={displaySettings.fontFamily} onChange={(value) => applyTimerDisplaySettings({ fontFamily: value })} darkMode={darkMode} containerClassName="relative w-full min-w-0" triggerClassName={`w-full min-w-0 ${inputClass}`} />
        </SettingsRow>
        <SettingsRow label="Timer size" darkMode={darkMode}>
          <Select value={displaySettings.timerFontSizeMode} onValueChange={(value) => applyTimerDisplaySettings({ timerFontSizeMode: value })}>
            <SelectTrigger className={cn('w-28', selectTriggerClass)} aria-label="Timer size"><SelectValue /></SelectTrigger>
            <SelectContent className={selectContentClass}>
              <SelectItem value="auto">Auto-fit</SelectItem>
              <SelectItem value="manual">Manual</SelectItem>
            </SelectContent>
          </Select>
        </SettingsRow>
        {displaySettings.timerFontSizeMode === 'manual' && (
          <SettingsRow label="Size" className="pl-8" darkMode={darkMode}>
            <Input type="number" min="48" max="420" aria-label="Timer size in pixels" value={displaySettings.timerFontSize} onChange={(event) => applyTimerDisplaySettings({ timerFontSize: event.target.value })} className={cn('w-20', inputClass)} />
            <span className={`w-7 text-[13px] ${mutedText}`}>px</span>
          </SettingsRow>
        )}
        <SettingsRow label="Alignment" darkMode={darkMode}>
          <SegmentGroup darkMode={darkMode} label="Timer alignment">
            {ALIGN_OPTIONS.map(({ value, label, icon: Icon }) => (
              <button
                key={value}
                type="button"
                aria-label={label}
                aria-pressed={timerAlign === value}
                onClick={() => applyTimerDisplaySettings({ timerAlign: value })}
                className={segmentButtonClass(darkMode, timerAlign === value)}
              >
                <Icon className="h-3.5 w-3.5" />
              </button>
            ))}
          </SegmentGroup>
        </SettingsRow>
        <SettingsRow label="Emphasis" darkMode={darkMode}>
          <SegmentGroup darkMode={darkMode} label="Timer emphasis">
            <button type="button" aria-label="Bold timer text" aria-pressed={Boolean(displaySettings.timerBold)} onClick={() => applyTimerDisplaySettings({ timerBold: !displaySettings.timerBold })} className={cn(segmentButtonClass(darkMode, Boolean(displaySettings.timerBold)), 'font-bold')}>B</button>
            <button type="button" aria-label="Italic timer text" aria-pressed={Boolean(displaySettings.timerItalic)} onClick={() => applyTimerDisplaySettings({ timerItalic: !displaySettings.timerItalic })} className={cn(segmentButtonClass(darkMode, Boolean(displaySettings.timerItalic)), 'font-serif italic')}>I</button>
            <button type="button" aria-label="Underline timer text" aria-pressed={Boolean(displaySettings.timerUnderline)} onClick={() => applyTimerDisplaySettings({ timerUnderline: !displaySettings.timerUnderline })} className={cn(segmentButtonClass(darkMode, Boolean(displaySettings.timerUnderline)), 'underline')}>U</button>
          </SegmentGroup>
        </SettingsRow>
        <SettingsRow label="Secondary text scale" darkMode={darkMode}>
          <Input type="number" min="0.08" max="2" step="0.01" value={displaySettings.otherItemsScale} onChange={(event) => applyTimerDisplaySettings({ otherItemsScale: event.target.value })} className={cn('w-20', inputClass)} />
        </SettingsRow>
      </SettingsGroup>
    </section>
  );
};

export default TimerControlLayout;
