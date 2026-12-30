import React, { useEffect, useMemo, useRef } from 'react';
import { ChevronRight, FileText, Loader2, LocateFixed, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import {
  getNavigatorHighlightParts,
  locateNavigatorMatch,
} from '../../../shared/fileNavigatorSearch.js';
import { getNavigatorPathKey } from '../../utils/fileNavigatorEvents.js';
import {
  FileTypeIcon,
  formatModified,
  getEntryDisplayName,
  hairlineClass,
  HighlightedText,
  mutedTextClass,
} from './NavigatorResults';

const formatBytes = (value) => {
  const bytes = Number(value) || 0;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const PreviewText = ({ content, darkMode, query, truncated }) => {
  const scrollRef = useRef(null);
  const matchRef = useRef(null);
  const lines = useMemo(() => content.split('\n'), [content]);
  const match = useMemo(() => locateNavigatorMatch(content, query), [content, query]);

  // Bring the matched line into view, with a little of the song above it.
  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    const line = matchRef.current;
    container.scrollTop = line ? Math.max(0, line.offsetTop - container.clientHeight / 3) : 0;
  }, [content, match]);

  return (
    <div ref={scrollRef} className="scrollbar-thin relative min-h-0 flex-1 select-text overflow-y-auto px-4 py-3">
      <div className={cn('wrap-break-word text-[13px] leading-5', darkMode ? 'text-gray-300' : 'text-gray-700')}>
        {lines.map((line, index) => (
          <div key={index} ref={index === match?.lineIndex ? matchRef : undefined} className="min-h-5 whitespace-pre-wrap">
            <HighlightedText darkMode={darkMode} parts={getNavigatorHighlightParts(line, match, index)} />
          </div>
        ))}
      </div>
      {truncated && <p className={cn('mt-3 text-xs', mutedTextClass(darkMode))}>Only the start of this file is shown.</p>}
    </div>
  );
};

/** The highlighted song, or the folder it can open. */
export function SongPreview({ actions, className, darkMode, entry, onOpenFolder, onReveal, preview, query }) {
  const muted = mutedTextClass(darkMode);
  if (!entry) {
    return (
      <div className={cn('flex min-h-0 flex-col items-center justify-center px-8 text-center text-[13px]', muted, className)}>
        <FileText className="mb-2 h-5 w-5" aria-hidden />
        Highlight a song to preview it.
      </div>
    );
  }

  const isFolder = entry.kind === 'folder';
  const details = isFolder ? [] : [entry.fileType?.toUpperCase(), entry.size ? formatBytes(entry.size) : '', formatModified(entry.modifiedMs)];
  return (
    <div className={cn('flex min-h-0 flex-col', className)}>
      <div className={cn('flex shrink-0 items-start gap-3 border-b px-4 py-3', hairlineClass(darkMode))}>
        <FileTypeIcon entry={entry} className="mt-0.5 h-4 w-4 shrink-0" />
        <div className="min-w-0 flex-1">
          <h3 className="wrap-break-word text-[13px] font-semibold leading-5">{getEntryDisplayName(entry)}</h3>
          <p className={cn('truncate text-xs leading-4.5', muted)} title={entry.filePath}>
            {details.filter(Boolean).join(' · ') || entry.parentPath || entry.filePath}
          </p>
        </div>
        {!isFolder && !entry.missing && (
          <Button type="button" size="icon" variant="ghost" className="-mr-1.5 -mt-1 h-7 w-7 rounded-lg" onClick={() => onReveal(entry)} aria-label="Reveal in folder" title="Reveal in folder">
            <LocateFixed className="h-3.5 w-3.5" />
          </Button>
        )}
      </div>

      {isFolder ? (
        <div className="min-h-0 flex-1 p-4">
          <Button type="button" size="sm" variant="outline" className="h-10 w-full justify-between rounded-xl" onClick={() => onOpenFolder(entry)}>
            Open folder <ChevronRight />
          </Button>
        </div>
      ) : preview.available && preview.content ? (
        <PreviewText content={preview.content} darkMode={darkMode} query={query} truncated={preview.truncated} />
      ) : (
        <div className={cn('flex min-h-0 flex-1 flex-col items-center justify-center px-6 text-center text-[13px] leading-5', muted)}>
          {preview.loading
            ? <Loader2 className="h-4 w-4 animate-spin" aria-label="Loading preview" />
            : (entry.missing ? 'This file was moved or deleted.' : preview.reason || 'This song has no lyrics to preview.')}
        </div>
      )}
      {actions}
    </div>
  );
}

/** Songs picked for the setlist, whichever folder or search each one came from. */
export function SelectionTray({
  className,
  darkMode,
  focusedPath,
  limit,
  onClear,
  onFocusPick,
  onRemove,
  picks,
}) {
  const listRef = useRef(null);
  const previousCountRef = useRef(picks.length);
  const muted = mutedTextClass(darkMode);
  const focusedKey = focusedPath ? getNavigatorPathKey(focusedPath) : null;
  const room = limit - picks.length;

  // Show the song that was just added.
  useEffect(() => {
    if (picks.length > previousCountRef.current) listRef.current?.lastElementChild?.scrollIntoView({ block: 'nearest' });
    previousCountRef.current = picks.length;
  }, [picks.length]);

  return (
    <section className={cn('flex min-h-0 flex-col', className)} aria-label="Songs to add to the setlist">
      <div className={cn('flex h-11 shrink-0 items-center justify-between gap-2 border-b pl-4 pr-2', hairlineClass(darkMode))}>
        <h2 className="text-[13px] font-semibold" aria-live="polite">
          {picks.length === 0 ? 'Songs to add' : `${picks.length} ${picks.length === 1 ? 'song' : 'songs'} to add`}
          {room > 0 && room <= 10 && <span className={cn('ml-2 text-xs font-normal', muted)}>Room for {room} more</span>}
        </h2>
        {picks.length > 0 && (
          <Button type="button" size="sm" variant="ghost" className="h-7 rounded-lg px-2" onClick={onClear}>Clear</Button>
        )}
      </div>

      {room <= 0 && (
        <p className={cn('shrink-0 border-b px-4 py-2 text-xs leading-4.5', hairlineClass(darkMode), darkMode ? 'text-amber-300' : 'text-amber-800')} role="status">
          {room === 0
            ? 'The setlist is full with these songs. Remove one to add another.'
            : `The setlist only has room for ${limit}. Remove ${-room} to continue.`}
        </p>
      )}
      {picks.length === 0 ? (
        <p className={cn('px-4 py-3 text-[13px] leading-5', muted)}>
          Click a song to add it here. Songs stay here while you search and switch folders.
        </p>
      ) : (
        <ol ref={listRef} className="scrollbar-thin min-h-0 flex-1 overflow-y-auto p-1.5">
          {picks.map((pick, index) => {
            const focused = getNavigatorPathKey(pick.filePath) === focusedKey;
            return (
              <li
                key={pick.filePath}
                className={cn(
                  'group flex h-9 items-center rounded-xl pr-1 transition-colors',
                  focused
                    ? (darkMode ? 'bg-white/10' : 'bg-black/[0.07]')
                    : (darkMode ? 'hover:bg-white/[0.05]' : 'hover:bg-black/[0.035]')
                )}
              >
                <button
                  type="button"
                  onClick={() => onFocusPick(pick)}
                  title={pick.filePath}
                  className="flex h-full min-w-0 flex-1 items-center gap-2.5 pl-2 text-left text-[13px]"
                >
                  <span className={cn('w-5 shrink-0 text-right text-xs tabular-nums', muted)}>{index + 1}</span>
                  <span className="truncate">{getEntryDisplayName(pick)}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onRemove(pick)}
                  aria-label={`Remove ${getEntryDisplayName(pick)}`}
                  title="Remove"
                  className={cn(
                    'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors',
                    muted,
                    darkMode ? 'hover:bg-white/10 hover:text-gray-100' : 'hover:bg-black/[0.06] hover:text-gray-900'
                  )}
                >
                  <X className="h-3.5 w-3.5" aria-hidden />
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
