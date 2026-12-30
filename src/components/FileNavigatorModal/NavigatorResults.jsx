import React, { useCallback, useEffect, useMemo } from 'react';
import { List, useListRef } from 'react-window';
import {
  Check,
  ChevronRight,
  FileCode2,
  FileMusic,
  FileText,
  Folder,
  Music2,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  getNavigatorHighlightParts,
  locateNavigatorMatch,
} from '../../../shared/fileNavigatorSearch.js';
import { stripLyricImportExtension } from '../../../shared/lyricImportRegistry.js';
import { getNavigatorPathKey } from '../../utils/fileNavigatorEvents.js';
import { getFormattingLocale } from '../../lib/i18n';

const ROW_HEIGHT = 54;
const FOLDER_ROW_HEIGHT = 38;
const SNIPPET_LINE_HEIGHT = 18;
// Long prose lines start near their match, so the matched words are never cut off.
const MAX_TEXT_BEFORE_MATCH = 32;

// Songs are listed by name; the icon and type label already show the format.
export const getEntryDisplayName = (entry) => (
  entry.kind === 'folder' ? entry.fileName : (stripLyricImportExtension(entry.fileName) || entry.fileName)
);

export const mutedTextClass = (darkMode) => (darkMode ? 'text-gray-400' : 'text-gray-500');
export const hairlineClass = (darkMode) => (darkMode ? 'border-white/[0.07]' : 'border-black/[0.07]');

export const formatModified = (value) => {
  if (!Number(value)) return '';
  try {
    return new Intl.DateTimeFormat(getFormattingLocale(), {
      month: 'short',
      day: 'numeric',
      year: new Date(value).getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
    }).format(new Date(value));
  } catch {
    return '';
  }
};

/** Where a song is, starting from its indexed folder: "Final All Songs › Hymns". */
const describeLocation = (entry, rootNames) => {
  const rootName = entry.rootPath && rootNames.get(getNavigatorPathKey(entry.rootPath));
  if (!rootName) return entry.parentPath || entry.filePath;
  return [rootName, ...String(entry.relativePath || '').split(/[\\/]/).filter(Boolean).slice(0, -1)].join(' › ');
};

export const FileTypeIcon = ({ entry, className = 'h-4 w-4' }) => {
  if (entry.kind === 'folder') return <Folder className={cn(className, 'text-amber-500')} aria-hidden />;
  if (entry.fileType === 'ldsong') return <FileMusic className={cn(className, 'text-rose-500')} aria-hidden />;
  if (entry.fileType === 'lrc') return <Music2 className={cn(className, 'text-violet-500')} aria-hidden />;
  if (entry.fileType === 'txt') return <FileText className={cn(className, 'text-blue-500')} aria-hidden />;
  return <FileCode2 className={cn(className, 'text-emerald-500')} aria-hidden />;
};

export const HighlightedText = ({ darkMode, parts }) => parts.map((part, index) => (
  part.highlighted
    ? <mark key={index} className={cn('rounded-sm font-medium', darkMode ? 'bg-amber-400/25 text-amber-100' : 'bg-amber-200/80 text-gray-950')}>{part.text}</mark>
    : <React.Fragment key={index}>{part.text}</React.Fragment>
));

const startNearMatch = (parts) => {
  const [first, ...rest] = parts;
  if (rest.length === 0 || first.highlighted || first.text.length <= MAX_TEXT_BEFORE_MATCH) return parts;
  const tail = first.text.slice(-MAX_TEXT_BEFORE_MATCH);
  return [{ ...first, text: `…${tail.slice(tail.indexOf(' ') + 1)}` }, ...rest];
};

const snippetLines = (entry) => (entry.matchSnippet ? entry.matchSnippet.split('\n') : []);

const ResultRow = ({
  activeIndex,
  compact,
  darkMode,
  entries,
  index,
  onDoubleClick,
  onRowClick,
  pickedKeys,
  query,
  rootNames,
  selectable,
  setlistKeys,
  style,
}) => {
  const entry = entries[index];
  const isFolder = entry.kind === 'folder';
  const active = index === activeIndex;
  const key = getNavigatorPathKey(entry.filePath);
  const picked = !isFolder && pickedKeys.has(key);
  const pickedInside = selectable && isFolder
    ? [...pickedKeys].filter((pickedKey) => pickedKey.startsWith(`${key}/`)).length
    : 0;
  const name = getEntryDisplayName(entry);
  const nameParts = useMemo(() => getNavigatorHighlightParts(name, locateNavigatorMatch(name, query), 0), [name, query]);
  const lines = useMemo(() => {
    const match = locateNavigatorMatch(entry.matchSnippet, query);
    return snippetLines(entry).map((line, lineIndex) => (
      startNearMatch(getNavigatorHighlightParts(line, match, lineIndex))
    ));
  }, [entry, query]);
  const muted = mutedTextClass(darkMode);

  return (
    <div style={style} className="px-2 py-px">
      <div
        id={`file-navigator-result-${index}`}
        role="option"
        aria-selected={selectable ? picked : active}
        aria-disabled={entry.missing || undefined}
        aria-posinset={index + 1}
        aria-setsize={entries.length}
        onClick={(event) => onRowClick(event, index)}
        onDoubleClick={() => onDoubleClick(index)}
        className={cn(
          'flex h-full cursor-default items-start gap-3 rounded-xl px-3 py-2 transition-colors',
          active
            ? (darkMode ? 'bg-white/10 text-white' : 'bg-black/[0.07] text-gray-950')
            : (darkMode ? 'text-gray-200 hover:bg-white/[0.05]' : 'text-gray-800 hover:bg-black/[0.035]'),
          entry.missing && 'opacity-45'
        )}
      >
        {selectable && (
          <span
            className={cn(
              'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border',
              isFolder && 'invisible',
              picked
                ? 'border-blue-500 bg-blue-500 text-white'
                : (darkMode ? 'border-white/25' : 'border-black/25')
            )}
            aria-hidden
          >
            {picked && <Check className="h-3 w-3" strokeWidth={3} />}
          </span>
        )}
        <FileTypeIcon entry={entry} className="mt-0.5 h-4 w-4 shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="flex h-5 items-center gap-2">
            <span className="truncate text-[13px] font-medium"><HighlightedText darkMode={darkMode} parts={nameParts} /></span>
            {entry.matchedField === 'content' && <span className={cn('shrink-0 text-xs', muted)}>Lyric match</span>}
          </span>
          {!compact && (
            <span className={cn('block h-4.5 truncate text-xs leading-4.5', muted)} title={entry.filePath}>
              {entry.missing ? 'File moved or deleted' : describeLocation(entry, rootNames)}
            </span>
          )}
          {lines.map((parts, lineIndex) => (
            <span key={lineIndex} className={cn('block h-4.5 truncate text-xs leading-4.5', darkMode ? 'text-gray-300' : 'text-gray-700')}>
              <HighlightedText darkMode={darkMode} parts={parts} />
            </span>
          ))}
        </span>
        <span className={cn('flex h-5 shrink-0 items-center gap-2 text-xs', muted)}>
          {pickedInside > 0 && <span>{pickedInside} selected</span>}
          {!isFolder && setlistKeys.has(key) && <span>In setlist</span>}
          {compact && !isFolder && <span className="tabular-nums">{formatModified(entry.modifiedMs)}</span>}
          {isFolder ? <ChevronRight className="h-4 w-4" aria-hidden /> : <span className={cn('uppercase', compact && 'w-13 text-right')}>{entry.fileType}</span>}
        </span>
      </div>
    </div>
  );
};

/** Songs and folders. Only the rows on screen are rendered, so a folder of thousands opens at once. */
export function NavigatorResults({ activeIndex, entries, listKey, ...rowProps }) {
  const listRef = useListRef();
  const rowHeight = useCallback((index, { compact, entries: rows }) => (
    compact ? FOLDER_ROW_HEIGHT : ROW_HEIGHT + snippetLines(rows[index]).length * SNIPPET_LINE_HEIGHT
  ), []);

  // Another folder or search starts at the top, even when the highlighted row number is the same.
  useEffect(() => {
    if (entries.length > 0) listRef.current?.scrollToRow({ index: 0, align: 'start' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listKey]);

  useEffect(() => {
    if (activeIndex >= 0 && activeIndex < entries.length) {
      listRef.current?.scrollToRow({ index: activeIndex, align: 'auto' });
    }
    // Following the highlight must not fight the wheel when the list merely refreshes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeIndex, listKey]);

  return (
    <List
      id="file-navigator-results"
      role="listbox"
      aria-label="Songs and folders"
      aria-multiselectable={rowProps.selectable || undefined}
      className="scrollbar-thin"
      style={{ height: '100%', width: '100%', overflowX: 'hidden' }}
      defaultHeight={560}
      listRef={listRef}
      overscanCount={6}
      rowComponent={ResultRow}
      rowCount={entries.length}
      rowHeight={rowHeight}
      rowProps={{ ...rowProps, activeIndex, entries }}
    />
  );
}
