import React from 'react';
import { LayoutGrid, MonitorUp, Network, Power, Tv2, PictureInPicture2, Loader2, Timer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SettingsGroup, SettingsNotice } from '@/components/ui/settings-group';
import useToast from '@/hooks/useToast';
import useLyricsStore from '@/context/LyricsStore';
import { formatOutputLabel } from '@/utils/outputLabels';
import { cn } from '@/lib/utils';
import { ModalActionButton, ModalFooter } from '@/components/modal/modalActions';
import {
  DEFAULT_OUTPUT_IDS,
  PROJECTION_STATE_CHANGED_MESSAGE,
  PROJECTION_SYNC_CHANNEL,
} from '../../shared/outputRegistry.js';
import { t } from '../lib/i18n';

const DESKTOP_TARGET = 'desktop';

const displayResolution = (display) => {
  const width = display?.bounds?.width;
  const height = display?.bounds?.height;
  return width && height ? `${width} × ${height}` : null;
};

const displayAspectRatio = (display) => {
  const width = display?.bounds?.width;
  const height = display?.bounds?.height;
  return width && height ? `${width} / ${height}` : '16 / 9';
};

const toDisplayId = (value) => {
  if (value === null || typeof value === 'undefined') return null;
  const num = Number(value);
  return Number.isNaN(num) ? value : num;
};

const displayLabel = (display, fallbackIndex = 0) => {
  if (!display) return `Display ${fallbackIndex + 1}`;
  const baseName = display.name || display.label || t('Display {0}', [fallbackIndex + 1]);
  const width = display?.bounds?.width;
  const height = display?.bounds?.height;
  if (width && height) return `${baseName} (${width}×${height})`;
  return baseName;
};

const projectionTargetValue = (projection) => {
  if (!projection) return null;
  if (projection.targetType === 'desktop') return DESKTOP_TARGET;
  if (projection.displayId === null || typeof projection.displayId === 'undefined') return null;
  return String(projection.displayId);
};

const projectionTargetLabel = (projection) => {
  if (!projection) return 'Unknown';
  if (projection.targetType === 'desktop') return 'This Monitor';
  return projection.displayName || 'External Display';
};

const projectionKey = (projection) => (
  `${projection?.outputKey}-${projection?.windowId ?? projection?.displayId ?? projection?.targetType}`
);

const outputHint = (value, option = {}) => {
  if (option.hint) return option.hint;
  if (value === 'lyric-video-studio') return 'Live studio preview';
  if (value === 'preview') return 'All output previews';
  if (value === 'stage') return 'Presenter view';
  if (value === 'time') return 'Clock and timer';
  if (value === 'output1') return 'Main lyrics display';
  if (value === 'output2') return 'Alternate lyrics display';
  return 'Custom lyrics display';
};

const outputIcon = (value) => {
  if (value === 'stage') return PictureInPicture2;
  if (value === 'time') return Timer;
  if (value === 'lyric-video-studio') return MonitorUp;
  if (value === 'preview') return LayoutGrid;
  return Tv2;
};

const mutedText = (d) => (d ? 'text-gray-400' : 'text-gray-500');
const strongText = (d) => (d ? 'text-gray-100' : 'text-gray-900');

/* ─── Source row (left rail) ──────────────────────────────── */
function SourceRow({ selected, onClick, icon: Icon, label, description, live, darkMode }) {
  const d = darkMode;
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        'flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/50',
        selected
          ? (d ? 'bg-white/[0.08]' : 'bg-black/[0.05]')
          : (d ? 'hover:bg-white/[0.04]' : 'hover:bg-black/[0.03]')
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-colors',
          selected
            ? (d ? 'border-blue-400/50 text-blue-300' : 'border-blue-500/50 text-blue-600')
            : (d ? 'border-white/10 text-gray-400' : 'border-black/10 text-gray-500')
        )}
      >
        <Icon className="h-4 w-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn('block truncate text-sm font-medium leading-5', strongText(d))}>{label}</span>
        <span className={cn('block truncate text-[13px] leading-5', live ? (d ? 'text-emerald-400' : 'text-emerald-700') : mutedText(d))}>
          {description}
        </span>
      </span>
      {live && <span aria-label="Live" className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" />}
    </button>
  );
}

function SourceSection({ title, darkMode, children }) {
  return (
    <div className="space-y-1">
      <div className={cn('px-2.5 pb-1 pt-2 text-xs font-medium', mutedText(darkMode))}>{title}</div>
      {children}
    </div>
  );
}

/* ─── Destination screen tile ─────────────────────────────── */
function ScreenTile({
  selected,
  onClick,
  name,
  detail,
  aspectRatio,
  occupantLabel,
  occupantIsSelectedOutput,
  selectedOutputLabel,
  darkMode,
}) {
  const d = darkMode;
  let screen;
  if (occupantLabel && occupantIsSelectedOutput) {
    screen = (
      <>
        <span className="text-sm font-semibold text-gray-100">{occupantLabel}</span>
        <span className="mt-1 inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          Live
        </span>
      </>
    );
  } else if (selected && occupantLabel) {
    screen = (
      <>
        <span className="text-sm font-medium text-gray-500 line-through">{occupantLabel}</span>
        <span className="mt-1 text-xs font-medium text-amber-300">Replace with {selectedOutputLabel}</span>
      </>
    );
  } else if (selected) {
    screen = (
      <>
        <span className="text-sm font-semibold text-blue-300">{selectedOutputLabel}</span>
        <span className="mt-1 text-xs text-gray-400">will show here</span>
      </>
    );
  } else if (occupantLabel) {
    screen = (
      <>
        <span className="text-sm font-semibold text-gray-200">{occupantLabel}</span>
        <span className="mt-1 inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          Live
        </span>
      </>
    );
  } else {
    screen = <span className="text-xs text-gray-500">Nothing showing</span>;
  }

  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className="group block w-full rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/50 focus-visible:ring-offset-4 focus-visible:ring-offset-transparent"
    >
      {/* The screen itself is always dark, like a powered display. */}
      <span
        className={cn(
          'relative flex w-full flex-col items-center justify-center rounded-lg border-2 bg-[#0e0e10] px-3 text-center transition-colors',
          selected
            ? 'border-blue-500'
            : (d ? 'border-white/10 group-hover:border-white/25' : 'border-black/15 group-hover:border-black/30')
        )}
        style={{ aspectRatio }}
      >
        {screen}
      </span>
      <span aria-hidden="true" className={cn('mx-auto block h-1.5 w-12 rounded-b-md', d ? 'bg-white/10' : 'bg-black/10')} />
      <span className="mt-2 flex items-start gap-2">
        <span
          aria-hidden="true"
          className={cn(
            'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors',
            selected ? 'border-blue-500 bg-blue-500' : (d ? 'border-white/25' : 'border-black/25')
          )}
        >
          {selected && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className={cn('block truncate text-sm font-medium leading-5', strongText(d))}>{name}</span>
          <span className={cn('block truncate text-[13px] leading-5', mutedText(d))}>{detail}</span>
        </span>
      </span>
    </button>
  );
}

/* ─── Main component ──────────────────────────────────────── */
const ProjectOutputModal = ({
  darkMode,
  onClose,
  preferredDisplayId = null,
  triggerSource = 'manual',
  detectedDisplays = [],
  onOpenIntegrationGuide,
  initialOutputKey = null,
  extraOutputOptions = [],
}) => {
  const { showToast } = useToast();
  const customOutputIds = useLyricsStore((state) => state.customOutputIds || []);
  const syncSenderIdRef = React.useRef(`projection-modal-${Date.now()}-${Math.random().toString(36).slice(2)}`);

  const outputOptions = React.useMemo(() => {
    const baseOptions = [...DEFAULT_OUTPUT_IDS, ...customOutputIds, 'stage', 'time', 'preview']
      .map((value) => ({ value, label: formatOutputLabel(value) }));
    const byValue = new Map(baseOptions.map((option) => [option.value, option]));

    extraOutputOptions.forEach((option) => {
      if (!option?.value) return;
      byValue.set(option.value, {
        ...option,
        label: option.label || formatOutputLabel(option.value),
      });
    });

    return Array.from(byValue.values());
  }, [customOutputIds, extraOutputOptions]);

  const [selectedOutput, setSelectedOutput] = React.useState(initialOutputKey || outputOptions[0]?.value || 'output1');
  const [selectedTarget, setSelectedTarget] = React.useState(DESKTOP_TARGET);
  const [externalDisplays, setExternalDisplays] = React.useState([]);
  const [primaryDisplay, setPrimaryDisplay] = React.useState(null);
  const [projections, setProjections] = React.useState([]);
  const [loadingState, setLoadingState] = React.useState(false);
  const [isProjecting, setIsProjecting] = React.useState(false);
  const [stoppingKey, setStoppingKey] = React.useState(null);
  const [hasLoadedProjections, setHasLoadedProjections] = React.useState(false);

  React.useEffect(() => {
    if (!outputOptions.some((o) => o.value === selectedOutput)) {
      setSelectedOutput(outputOptions[0]?.value || 'output1');
    }
  }, [outputOptions, selectedOutput]);

  const loadProjectionState = React.useCallback(async ({ excludedWindowIds = [] } = {}) => {
    if (!window?.electronAPI?.display) return;
    setLoadingState(true);
    try {
      const result = await window.electronAPI.display.getProjectionState();
      if (!result?.success) return;
      const externals = Array.isArray(result.externalDisplays)
        ? result.externalDisplays
        : (Array.isArray(result.displays) ? result.displays.filter((d) => !d.primary) : []);
      const excluded = new Set(excludedWindowIds);
      const nextProjections = (Array.isArray(result.projections) ? result.projections : [])
        .filter((e) => e?.outputKey && !excluded.has(e.windowId));
      setExternalDisplays(externals);
      setPrimaryDisplay(Array.isArray(result.displays) ? (result.displays.find((d) => d.primary) || null) : null);
      setProjections(nextProjections);
      setHasLoadedProjections(true);
      return { projections: nextProjections, externalDisplays: externals };
    } catch (err) {
      console.warn('Failed to load projection state:', err);
    } finally {
      setLoadingState(false);
    }
  }, []);

  React.useEffect(() => { loadProjectionState(); }, [loadProjectionState]);

  const notifyProjectionStateChanged = React.useCallback(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    try {
      const channel = new BroadcastChannel(PROJECTION_SYNC_CHANNEL);
      channel.postMessage({
        type: PROJECTION_STATE_CHANGED_MESSAGE,
        senderId: syncSenderIdRef.current,
        sentAt: Date.now(),
      });
      channel.close();
    } catch { }
  }, []);

  React.useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return undefined;
    const channel = new BroadcastChannel(PROJECTION_SYNC_CHANNEL);
    channel.onmessage = (event) => {
      if (
        event?.data?.type === PROJECTION_STATE_CHANGED_MESSAGE
        && event.data.senderId !== syncSenderIdRef.current
      ) {
        loadProjectionState();
      }
    };
    return () => channel.close();
  }, [loadProjectionState]);

  React.useEffect(() => {
    const refreshOnWindowActive = () => loadProjectionState();
    const refreshOnVisible = () => {
      if (document.visibilityState === 'visible') {
        loadProjectionState();
      }
    };

    window.addEventListener('focus', refreshOnWindowActive);
    document.addEventListener('visibilitychange', refreshOnVisible);
    return () => {
      window.removeEventListener('focus', refreshOnWindowActive);
      document.removeEventListener('visibilitychange', refreshOnVisible);
    };
  }, [loadProjectionState]);

  React.useEffect(() => {
    if (!preferredDisplayId) return;
    if (!externalDisplays.some((d) => String(d.id) === String(preferredDisplayId))) return;
    setSelectedTarget(String(preferredDisplayId));
  }, [preferredDisplayId, externalDisplays]);

  const outputProjections = React.useMemo(
    () => projections.filter((e) => e?.outputKey === selectedOutput),
    [projections, selectedOutput]
  );

  // Jump to a screen the output is live on when it is picked, but not on every refresh, which
  // would undo a screen the operator has just chosen.
  const targetSyncedForOutputRef = React.useRef(null);
  React.useEffect(() => {
    if (!hasLoadedProjections || targetSyncedForOutputRef.current === selectedOutput) return;
    targetSyncedForOutputRef.current = selectedOutput;
    const next = projectionTargetValue(outputProjections[0]);
    if (next) setSelectedTarget((prev) => (prev === next ? prev : next));
  }, [hasLoadedProjections, outputProjections, selectedOutput]);

  const targetOptions = React.useMemo(() => {
    const primaryResolution = displayResolution(primaryDisplay);
    const base = [{
      value: DESKTOP_TARGET,
      label: 'This Monitor',
      name: t('This monitor'),
      detail: primaryResolution ? `${primaryResolution} · Esc to exit` : 'Fullscreen · Esc to exit',
      aspectRatio: displayAspectRatio(primaryDisplay),
    }];
    externalDisplays.forEach((display, i) => {
      const resolution = displayResolution(display);
      base.push({
        value: String(display.id),
        label: displayLabel(display, i),
        name: display.name || display.label || t('Display {0}', [i + 1]),
        detail: resolution ? `${resolution} · External` : 'External display',
        aspectRatio: displayAspectRatio(display),
      });
    });
    return base;
  }, [externalDisplays, primaryDisplay]);

  const selectedTargetInfo = React.useMemo(
    () => targetOptions.find((o) => o.value === selectedTarget) || targetOptions[0],
    [targetOptions, selectedTarget]
  );

  React.useEffect(() => {
    if (!targetOptions.some((o) => o.value === selectedTarget)) setSelectedTarget(DESKTOP_TARGET);
  }, [selectedTarget, targetOptions]);

  const activeProjections = React.useMemo(
    () => projections.filter((e) => e && e.outputKey),
    [projections]
  );

  const targetOccupant = React.useMemo(() => (
    activeProjections.find((e) => e.outputKey !== selectedOutput && projectionTargetValue(e) === selectedTarget) || null
  ), [activeProjections, selectedOutput, selectedTarget]);

  const projectionOnSelectedTarget = React.useMemo(() => (
    outputProjections.find((e) => projectionTargetValue(e) === selectedTarget) || null
  ), [outputProjections, selectedTarget]);

  const isLiveElsewhere = outputProjections.length > 0;
  const showProjectAction = !projectionOnSelectedTarget;
  // Moving is only unambiguous while the output is on a single screen.
  const moveSource = showProjectAction && outputProjections.length === 1 ? outputProjections[0] : null;
  const isStopping = Boolean(stoppingKey);

  const projectActionLabel = React.useMemo(() => {
    if (isProjecting) return 'Starting…';
    const ol = formatOutputLabel(selectedOutput);
    const tl = selectedTargetInfo?.name || t('this screen');
    if (targetOccupant) return isLiveElsewhere ? `Also replace with ${ol}` : `Replace with ${ol}`;
    if (isLiveElsewhere) return `Also show on ${tl}`;
    return `Project to ${tl}`;
  }, [isProjecting, targetOccupant, isLiveElsewhere, selectedOutput, selectedTargetInfo]);

  const handleProject = async ({ move = false } = {}) => {
    if (!window?.electronAPI?.display?.projectOutput) {
      showToast({ title: 'Projection unavailable', message: 'Display projection API is not available.', variant: 'error' });
      return;
    }
    setIsProjecting(true);
    try {
      const payload = {
        outputKey: selectedOutput,
        targetType: selectedTarget === DESKTOP_TARGET ? 'desktop' : 'display',
        displayId: selectedTarget === DESKTOP_TARGET ? null : toDisplayId(selectedTarget),
        ...(move && moveSource?.windowId ? { moveFromWindowId: moveSource.windowId } : {}),
      };
      const result = await window.electronAPI.display.projectOutput(payload);
      if (!result?.success) throw new Error(result?.error || 'Could not start projection.');
      const displaced = result?.displacedOutputKey || null;
      showToast({
        title: move ? 'Moved' : 'Projecting',
        message: `${formatOutputLabel(selectedOutput)} → ${selectedTargetInfo?.label || 'target'}.${displaced ? ` ${formatOutputLabel(displaced)} was turned off.` : ''}`,
        variant: 'success',
      });
      const nextState = await loadProjectionState();
      notifyProjectionStateChanged();
      if (!isLiveElsewhere && nextState?.projections) {
        const projected = new Set(nextState.projections.map((e) => e.outputKey));
        const nextOutput = outputOptions.find((o) => !projected.has(o.value));
        if (nextOutput?.value) setSelectedOutput(nextOutput.value);
      }
    } catch (err) {
      showToast({ title: 'Projection failed', message: err?.message || 'Could not start projection.', variant: 'error' });
      await loadProjectionState();
    } finally {
      setIsProjecting(false);
    }
  };

  // Turns the output off on one screen; it stays live on any others.
  const handleStopProjection = async (projection) => {
    if (!projection?.outputKey) return;
    if (!window?.electronAPI?.display?.stopProjection) {
      showToast({ title: 'Unavailable', message: 'Display projection API is not available.', variant: 'error' });
      return;
    }
    const { outputKey, windowId } = projection;
    setStoppingKey(projectionKey(projection));
    try {
      const result = await window.electronAPI.display.stopProjection(windowId ? { outputKey, windowId } : { outputKey });
      if (!result?.success) throw new Error(result?.error || 'Could not stop projection.');
      showToast({
        title: 'Output stopped',
        message: `${formatOutputLabel(outputKey)} has been turned off on ${projectionTargetLabel(projection)}.`,
        variant: 'success',
      });
      setProjections((cur) => cur.filter((e) => (windowId ? e?.windowId !== windowId : e?.outputKey !== outputKey)));
      await loadProjectionState({ excludedWindowIds: windowId ? [windowId] : [] });
      notifyProjectionStateChanged();
    } catch (err) {
      showToast({ title: 'Stop failed', message: err?.message || 'Could not stop projection.', variant: 'error' });
    } finally {
      setStoppingKey(null);
    }
  };

  const detectionBanner = triggerSource !== 'manual' && Array.isArray(detectedDisplays) && detectedDisplays.length > 0;
  const d = darkMode;
  const selectedOutputLabel = formatOutputLabel(selectedOutput);
  const lyricSources = outputOptions.filter((option) => option.value.startsWith('output'));
  const otherSources = outputOptions.filter((option) => !option.value.startsWith('output'));

  const renderSource = (option) => {
    const live = activeProjections.filter((e) => e.outputKey === option.value);
    let description = outputHint(option.value, option);
    if (live.length === 1) description = `On ${projectionTargetLabel(live[0])}`;
    if (live.length > 1) description = `On ${live.length} screens`;
    return (
      <SourceRow
        key={option.value}
        selected={option.value === selectedOutput}
        onClick={() => setSelectedOutput(option.value)}
        icon={outputIcon(option.value)}
        label={option.label}
        description={description}
        live={live.length > 0}
        darkMode={d}
      />
    );
  };

  return (
    <div
      className="flex min-h-0 flex-col"
      style={{
        height: 'min(clamp(32rem, 72vh, 46rem), calc(100vh - var(--top-menu-height, 0px) - 190px))',
        maxHeight: 'calc(100vh - var(--top-menu-height, 0px) - 190px)',
      }}
    >
      <div className="flex min-h-0 flex-1">
        <aside
          aria-label="Outputs"
          className={cn(
            'w-[clamp(15rem,22vw,18rem)] shrink-0 overflow-y-auto border-r px-3 py-3',
            d ? 'border-white/[0.07] bg-black/[0.12]' : 'border-black/[0.07] bg-gray-50/70'
          )}
        >
          <SourceSection title="Lyrics outputs" darkMode={d}>
            {lyricSources.map(renderSource)}
          </SourceSection>
          {otherSources.length > 0 && (
            <SourceSection title="Other screens" darkMode={d}>
              {otherSources.map(renderSource)}
            </SourceSection>
          )}
        </aside>

        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 py-5" style={{ scrollbarGutter: 'stable' }}>
          {detectionBanner && (
            <SettingsNotice darkMode={d}>
              <span className={cn('font-medium', strongText(d))}>
                {detectedDisplays.length > 1 ? `${detectedDisplays.length} external displays found.` : 'External display found.'}
              </span>{' '}
              {detectedDisplays.length > 1
                ? 'Pick an output on the left and choose a screen for each.'
                : 'Pick an output on the left, then choose the detected screen.'}
            </SettingsNotice>
          )}

          <section className="space-y-3">
            <div className="flex items-baseline justify-between gap-3">
              <h4 className={cn('text-[13px] font-semibold', d ? 'text-gray-200' : 'text-gray-800')}>
                Send {selectedOutputLabel} to
              </h4>
              <span className={cn('inline-flex items-center gap-1.5 text-xs', mutedText(d))}>
                {loadingState && <Loader2 className="h-3 w-3 animate-spin" aria-label="Refreshing" />}
                {targetOptions.length === 1 ? '1 screen' : `${targetOptions.length} screens`}
              </span>
            </div>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(12rem,15rem))] gap-x-5 gap-y-6">
              {targetOptions.map((option) => {
                const occupant = activeProjections.find((e) => projectionTargetValue(e) === option.value);
                return (
                  <ScreenTile
                    key={option.value}
                    selected={option.value === selectedTarget}
                    onClick={() => setSelectedTarget(option.value)}
                    name={option.name}
                    detail={option.detail}
                    aspectRatio={option.aspectRatio}
                    occupantLabel={occupant ? formatOutputLabel(occupant.outputKey) : null}
                    occupantIsSelectedOutput={occupant?.outputKey === selectedOutput}
                    selectedOutputLabel={selectedOutputLabel}
                    darkMode={d}
                  />
                );
              })}
            </div>
            {externalDisplays.length === 0 && !loadingState && (
              <p className={cn('text-[13px] leading-5', mutedText(d))}>
                Connect a projector or second display and it will appear here.
              </p>
            )}
          </section>

          {targetOccupant && (
            <SettingsNotice tone="warning" darkMode={d}>
              <strong className="font-semibold">{formatOutputLabel(targetOccupant.outputKey)}</strong> is already using this screen and will be replaced by <strong className="font-semibold">{selectedOutputLabel}</strong>.
            </SettingsNotice>
          )}

          <SettingsGroup
            title="Live now"
            meta={activeProjections.length > 0 ? t('{0} projecting', [activeProjections.length]) : null}
            darkMode={d}
          >
            {activeProjections.length === 0 ? (
              <p className={cn('px-4 py-3.5 text-[13px]', mutedText(d))}>
                {loadingState ? 'Checking projected outputs…' : 'Nothing is projecting yet.'}
              </p>
            ) : activeProjections.map((entry) => {
              const isStoppingEntry = stoppingKey === projectionKey(entry);
              return (
                <div
                  key={projectionKey(entry)}
                  className="flex min-h-12 items-center gap-3 px-4 py-2"
                >
                  <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
                  <button
                    type="button"
                    onClick={() => setSelectedOutput(entry.outputKey)}
                    className="min-w-0 flex-1 truncate text-left text-sm"
                    title="Select this output"
                  >
                    <span className={cn('font-medium', strongText(d))}>{formatOutputLabel(entry.outputKey)}</span>
                    <span className={mutedText(d)}> on {projectionTargetLabel(entry)}</span>
                  </button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => handleStopProjection(entry)}
                    disabled={isProjecting || isStopping}
                    className={cn(
                      'h-7 shrink-0 gap-1.5 rounded-lg px-2.5 text-xs shadow-none',
                      d ? 'border-white/12 bg-transparent text-rose-300 hover:bg-rose-500/10 hover:text-rose-200' : 'border-black/12 bg-white text-rose-600 hover:bg-rose-50 hover:text-rose-700'
                    )}
                  >
                    {isStoppingEntry ? 'Stopping…' : <><Power className="h-3 w-3" />Turn off</>}
                  </Button>
                </div>
              );
            })}
          </SettingsGroup>
        </div>
      </div>

      <ModalFooter
        darkMode={d}
        leading={(
          <button
            type="button"
            onClick={() => onOpenIntegrationGuide?.()}
            className={cn('inline-flex max-w-full items-center gap-1.5 truncate transition-colors', d ? 'hover:text-gray-200' : 'hover:text-gray-800')}
          >
            <Network className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">Using OBS, vMix, or Wirecast? <span className={d ? 'text-blue-400' : 'text-blue-600'}>Use a browser source</span></span>
          </button>
        )}
      >
        <ModalActionButton
          type="button"
          tone="secondary"
          darkMode={d}
          onClick={() => onClose?.({ dismissed: true })}
        >
          Close
        </ModalActionButton>
        {projectionOnSelectedTarget && (
          <ModalActionButton
            type="button"
            tone="destructive"
            darkMode={d}
            onClick={() => handleStopProjection(projectionOnSelectedTarget)}
            disabled={isStopping || isProjecting}
            className="gap-1.5"
          >
            <Power className="h-3.5 w-3.5" />
            {stoppingKey === projectionKey(projectionOnSelectedTarget) ? 'Stopping…' : 'Turn Off'}
          </ModalActionButton>
        )}
        {moveSource && (
          <ModalActionButton
            type="button"
            tone="secondary"
            darkMode={d}
            onClick={() => handleProject({ move: true })}
            disabled={isProjecting || isStopping}
            title={`Turn ${selectedOutputLabel} off on ${projectionTargetLabel(moveSource)} and show it here instead`}
          >
            Move here
          </ModalActionButton>
        )}
        {showProjectAction && (
          <ModalActionButton
            type="button"
            tone="primary"
            darkMode={d}
            onClick={() => handleProject()}
            disabled={isProjecting || isStopping}
            className="gap-1.5"
          >
            {isProjecting
              ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
              : <MonitorUp className="h-3.5 w-3.5" />}
            {projectActionLabel}
          </ModalActionButton>
        )}
      </ModalFooter>
    </div>
  );
};

export default ProjectOutputModal;
