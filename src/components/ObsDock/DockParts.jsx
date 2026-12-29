import React from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Loader2, Power, Trash2, X } from 'lucide-react';
import useLyricsStore from '../../context/LyricsStore';
import useLiveLines from '../../hooks/LyricDisplayApp/useLiveLines';
import { cn } from '@/lib/utils';
import { getLyricFormatLabel } from '../../../shared/lyricImportRegistry.js';
import { formatOutputLabel } from '../../utils/outputLabels';

const focusRingClass = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500/50';

export const dockIconButtonClass = cn(
  'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-gray-400 transition-colors hover:bg-white/7 hover:text-gray-100 disabled:pointer-events-none disabled:opacity-40',
  focusRingClass
);

export const dockButtonClass = cn(
  'inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-white/12 bg-white/4 px-3 text-[13px] font-medium text-gray-100 transition-colors hover:bg-white/8 disabled:pointer-events-none disabled:opacity-40',
  focusRingClass
);

export const dockPrimaryButtonClass = cn(
  'inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 text-[13px] font-semibold text-white transition-colors hover:bg-blue-500 disabled:pointer-events-none disabled:opacity-40',
  focusRingClass
);

/** A full-size panel over the dock. OBS docks are too narrow for a floating window. */
export function DockSheet({ title, detail, actions, footer, onClose, bodyClassName, children }) {
  const sheetRef = React.useRef(null);
  const onCloseRef = React.useRef(onClose);
  onCloseRef.current = onClose;

  React.useEffect(() => {
    const previousFocus = document.activeElement;
    if (!sheetRef.current?.contains(previousFocus)) sheetRef.current?.focus();
    return () => previousFocus?.focus?.();
  }, []);

  React.useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      // A menu or picker opened from this sheet covers it, and closes before it does.
      const topmost = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
      if (topmost && !sheetRef.current?.contains(topmost)) return;
      event.preventDefault();
      onCloseRef.current();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <div
      ref={sheetRef}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      tabIndex={-1}
      className="fixed inset-0 z-50 flex h-dvh flex-col bg-gray-900 text-gray-100 outline-none"
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-white/8 py-2 pl-3 pr-2">
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold leading-5">{title}</div>
          {detail && <div className="truncate text-xs text-gray-400">{detail}</div>}
        </div>
        {actions}
        <button type="button" onClick={onClose} className={dockIconButtonClass} aria-label={`Close ${title}`} title="Close">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className={cn('dock-scrollbar min-h-0 flex-1 overflow-y-auto p-3', bodyClassName)}>{children}</div>
      {footer && <div className="flex shrink-0 items-center gap-2 border-t border-white/8 p-3">{footer}</div>}
    </div>
  );
}

const getConnectionMessage = (runtime) => {
  if (!runtime || (runtime.ready && runtime.localAuth)) {
    return { title: 'Connecting to LyricDisplay...', busy: true };
  }
  if (!runtime.ready) {
    return {
      title: 'Waiting for LyricDisplay',
      detail: 'This reconnects by itself when Dock Mode starts. If LyricDisplay is already running, restart OBS.',
      busy: true,
    };
  }
  if (runtime.canSwitchModes) {
    return {
      title: 'LyricDisplay is open in desktop mode',
      detail: 'Switch it to Dock Mode to control it from here.',
      canSwitch: true,
    };
  }
  return {
    title: 'This dock is not signed in',
    detail: 'Open the dock with a current join code from LyricDisplay.',
  };
};

/** Says why the dock cannot control LyricDisplay, and what to do about it. */
export function DockConnectionNotice({ runtime, onReconnect, onSwitchToDockMode }) {
  const { title, detail, busy, canSwitch } = getConnectionMessage(runtime);

  return (
    <div role="status" className="shrink-0 border-b border-white/8 bg-white/3 px-3 py-2.5">
      <div className="flex items-center gap-2 text-[13px] font-medium text-gray-100">
        {busy && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-gray-400" aria-hidden />}
        <span>{title}</span>
      </div>
      {detail && <p className="mt-0.5 text-xs leading-5 text-gray-400">{detail}</p>}
      {!busy && (
        <div className="mt-2 flex flex-wrap gap-2">
          {canSwitch && (
            <button type="button" onClick={onSwitchToDockMode} className={cn(dockPrimaryButtonClass, 'h-8 text-xs')}>
              Switch to Dock Mode
            </button>
          )}
          <button type="button" onClick={onReconnect} className={cn(dockButtonClass, 'h-8 text-xs')}>
            Try again
          </button>
        </div>
      )}
    </div>
  );
}

/** One output: its name opens its settings, the power button shows or hides it. */
export function DockOutputChip({ outputId, disabled, onOpen, onToggle }) {
  const enabled = useLyricsStore((state) => (
    outputId === 'stage' ? state.stageEnabled : state[`${outputId}Enabled`] ?? true
  ));
  const label = outputId === 'stage' ? 'Stage' : formatOutputLabel(outputId);
  const toggleLabel = `${enabled ? 'Turn off' : 'Turn on'} ${label}`;

  return (
    <div className="flex h-8 shrink-0 items-stretch overflow-hidden rounded-lg border border-white/10 text-xs">
      <button
        type="button"
        onClick={() => onOpen(outputId)}
        title={`${label} settings`}
        className={cn('px-2.5 font-medium transition-colors hover:bg-white/7', focusRingClass, enabled ? 'text-gray-100' : 'text-gray-500')}
      >
        {label}
      </button>
      <button
        type="button"
        onClick={() => onToggle(outputId, !enabled)}
        disabled={disabled}
        aria-label={toggleLabel}
        aria-pressed={enabled}
        title={toggleLabel}
        className={cn(
          'flex w-7 items-center justify-center border-l border-white/10 transition-colors disabled:pointer-events-none disabled:opacity-40',
          focusRingClass,
          enabled ? 'text-green-400 hover:bg-white/7' : 'bg-red-500/15 text-red-300 hover:bg-red-500/25'
        )}
      >
        <Power className="h-3.5 w-3.5" aria-hidden />
      </button>
    </div>
  );
}

/** What the audience sees now and next, with buttons to move through the song. */
export function DockTransport({ disabled, onSelectLine }) {
  const { isOutputOn, liveText, nextText, previousIndex, nextIndex } = useLiveLines();
  const step = (index) => {
    onSelectLine(index);
    window.dispatchEvent(new CustomEvent('scroll-to-lyric-line', { detail: { lineIndex: index } }));
  };
  const onAir = isOutputOn && Boolean(liveText);

  return (
    <div className="flex shrink-0 items-stretch gap-2 border-t border-white/8 p-2">
      <button
        type="button"
        onClick={() => step(previousIndex)}
        disabled={disabled || previousIndex === null}
        aria-label="Previous line"
        title="Previous line"
        className={cn(dockButtonClass, 'h-12 w-11 shrink-0 px-0')}
      >
        <ChevronLeft className="h-5 w-5" aria-hidden />
      </button>
      <div className="flex min-w-0 flex-1 flex-col justify-center" role="status" aria-label="Live output status">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', onAir ? 'bg-red-500' : 'bg-gray-600')} aria-hidden />
          <span className={cn('truncate text-[13px] font-medium', liveText ? 'text-gray-100' : 'text-gray-500')}>
            {!isOutputOn && <span className="text-gray-400">Output off{liveText ? ' - ' : ''}</span>}
            {liveText || (isOutputOn ? 'No line selected' : '')}
          </span>
        </div>
        <div className="truncate pl-3 text-xs text-gray-500">{nextText ? `Next: ${nextText}` : 'End of song'}</div>
      </div>
      <button
        type="button"
        onClick={() => step(nextIndex)}
        disabled={disabled || nextIndex === null}
        aria-label="Next line"
        title="Next line"
        className={cn(dockPrimaryButtonClass, 'h-12 w-14 shrink-0 px-0')}
      >
        <ChevronRight className="h-5 w-5" aria-hidden />
      </button>
    </div>
  );
}

const rowButtonClass = cn(
  'inline-flex h-8 w-7 items-center justify-center rounded-lg text-gray-500 transition-colors hover:bg-white/7 hover:text-gray-100 disabled:pointer-events-none disabled:opacity-30',
  focusRingClass
);

export function DockSetlist({ files, loadedItemId, isOutputOn, disabled, onLoad, onMove, onRemove }) {
  if (files.length === 0) {
    return (
      <p className="px-4 py-12 text-center text-[13px] leading-5 text-gray-400">
        No songs yet. Add lyric files to load them quickly during the service.
      </p>
    );
  }

  return (
    <ol className="divide-y divide-white/[0.06] overflow-hidden rounded-2xl border border-white/8 bg-white/2">
      {files.map((file, index) => {
        const name = file.displayName || file.originalName;
        const isLoaded = Boolean(loadedItemId) && loadedItemId === file.id;
        return (
          <li key={file.id} className={cn('flex items-center gap-1 pr-1.5', isLoaded && 'bg-white/5')}>
            <button
              type="button"
              onClick={() => onLoad(file.id)}
              disabled={disabled}
              aria-current={isLoaded ? 'true' : undefined}
              className={cn('flex min-w-0 flex-1 items-center gap-2.5 py-2.5 pl-3 text-left transition-colors hover:bg-white/4 disabled:opacity-50', focusRingClass)}
            >
              <span className="w-5 shrink-0 text-right text-xs tabular-nums text-gray-500">{index + 1}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium text-gray-100">{name}</span>
                <span className="flex items-center gap-1.5 text-xs text-gray-500">
                  {isLoaded ? (
                    <>
                      <span className={cn('h-1.5 w-1.5 rounded-full', isOutputOn ? 'bg-red-500' : 'bg-gray-500')} aria-hidden />
                      <span className="text-gray-300">Loaded</span>
                    </>
                  ) : getLyricFormatLabel(file.fileType)}
                </span>
              </span>
            </button>
            <button type="button" onClick={() => onMove(index, -1)} disabled={disabled || index === 0} className={rowButtonClass} aria-label={`Move ${name} up`} title="Move up">
              <ArrowUp className="h-3.5 w-3.5" />
            </button>
            <button type="button" onClick={() => onMove(index, 1)} disabled={disabled || index === files.length - 1} className={rowButtonClass} aria-label={`Move ${name} down`} title="Move down">
              <ArrowDown className="h-3.5 w-3.5" />
            </button>
            <button type="button" onClick={() => onRemove(file.id)} disabled={disabled} className={cn(rowButtonClass, 'hover:bg-red-500/15 hover:text-red-300')} aria-label={`Remove ${name}`} title="Remove from setlist">
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </li>
        );
      })}
    </ol>
  );
}
