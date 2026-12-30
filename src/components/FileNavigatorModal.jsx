import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  ArrowUpDown,
  Check,
  Folder,
  FolderPlus,
  History,
  LibraryBig,
  Loader2,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import useLyricsStore from '../context/LyricsStore';
import { useDarkModeState } from '../hooks/useStoreSelectors';
import useModal from '../hooks/useModal';
import useToast from '../hooks/useToast';
import { REQUEST_MODAL_CLOSE_EVENT } from '../constants/modalEvents';
import {
  addNavigatorPicks,
  collectNavigatorPickFiles,
  getFolderSelectionNotice,
  getNavigatorPathKey,
  isNavigatorPathWithin,
  mergeFileNavigatorStatus,
  OPEN_FILE_NAVIGATOR_EVENT,
  removeNavigatorPicks,
  toggleNavigatorPick,
} from '../utils/fileNavigatorEvents';
import { NavigatorResults, hairlineClass, mutedTextClass } from './FileNavigatorModal/NavigatorResults';
import { SelectionTray, SongPreview } from './FileNavigatorModal/NavigatorDetails';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';
import { Tooltip } from './ui/tooltip';
import { SlidingTabIndicator } from './ui/sliding-tab-indicator';
import { FILE_NAVIGATOR_LIMITS } from '../../shared/fileNavigatorLimits.js';
import { createNavigatorPreview } from '../../shared/fileNavigatorSearch.js';
import { getFormattingLocale } from '../lib/i18n';

const MODAL_ANIMATION_DURATION = 220;
const SEARCH_LIMIT = 100;
const SEARCH_DELAY_MS = 40;
// Loading is only worth showing when it takes long enough to notice.
const SLOW_LOAD_MS = 200;
const EMPTY_ENTRIES = [];
const NO_PREVIEW = { loading: false, content: '', available: false, reason: '' };

const FILTERS = [
  { id: 'all', label: 'All', types: [] },
  { id: 'ldsong', label: 'LDSONG', types: ['ldsong'] },
  { id: 'txt', label: 'TXT', types: ['txt'] },
  { id: 'lrc', label: 'LRC', types: ['lrc'] },
  { id: 'documents', label: 'Documents', types: ['md', 'rtf', 'docx'] },
];

const SORT_OPTIONS = [
  { id: 'name-asc', label: 'Name (A to Z)' },
  { id: 'name-desc', label: 'Name (Z to A)' },
  { id: 'modified-desc', label: 'Date modified (newest)' },
  { id: 'modified-asc', label: 'Date modified (oldest)' },
  { id: 'size-desc', label: 'Size (largest)' },
  { id: 'size-asc', label: 'Size (smallest)' },
  { id: 'type-asc', label: 'File type' },
];
const DEFAULT_SORT_ID = 'name-asc';
const SORT_PREFERENCE_PATH = 'fileHandling.fileNavigatorSort';
const isValidSortId = (value) => SORT_OPTIONS.some((option) => option.id === value);

const fileNameCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

const sortFolderEntries = (entries, sortId) => [...entries].sort((first, second) => {
  if (first.kind !== second.kind) return first.kind === 'folder' ? -1 : 1;

  let comparison = 0;
  if (sortId === 'name-desc') {
    comparison = fileNameCollator.compare(second.fileName || '', first.fileName || '');
  } else if (first.kind === 'file' && sortId === 'modified-desc') {
    comparison = (Number(second.modifiedMs) || 0) - (Number(first.modifiedMs) || 0);
  } else if (first.kind === 'file' && sortId === 'modified-asc') {
    comparison = (Number(first.modifiedMs) || 0) - (Number(second.modifiedMs) || 0);
  } else if (first.kind === 'file' && sortId === 'size-desc') {
    comparison = (Number(second.size) || 0) - (Number(first.size) || 0);
  } else if (first.kind === 'file' && sortId === 'size-asc') {
    comparison = (Number(first.size) || 0) - (Number(second.size) || 0);
  } else if (first.kind === 'file' && sortId === 'type-asc') {
    comparison = fileNameCollator.compare(first.fileType || '', second.fileType || '');
  }

  return comparison
    || fileNameCollator.compare(first.fileName || '', second.fileName || '')
    || fileNameCollator.compare(first.filePath || '', second.filePath || '');
});

const filterByType = (entries, types) => (
  types.length === 0 ? entries : entries.filter((entry) => entry.kind === 'folder' || types.includes(entry.fileType))
);

const pathName = (value = '') => String(value || '').split(/[\\/]/).filter(Boolean).pop() || value;
const songCountLabel = (count) => `${count.toLocaleString(getFormattingLocale())} ${count === 1 ? 'song' : 'songs'}`;

export default function FileNavigatorModal() {
  const location = useLocation();
  const navigate = useNavigate();
  const { darkMode } = useDarkModeState();
  const { showModal } = useModal();
  const { showToast } = useToast();
  const inputRef = useRef(null);
  const openRef = useRef(false);
  const directoryRef = useRef(null);
  const directoryRequestRef = useRef(0);
  const searchRequestRef = useRef(0);
  const searchKeyRef = useRef('');
  const stateRequestRef = useRef(0);
  const enterQueuedRef = useRef(false);
  const rangeAnchorRef = useRef(null);
  const closeTimerRef = useRef(null);
  const enterFrameRef = useRef(null);
  const removalConfirmationTimerRef = useRef(null);
  const sortPreferenceSequenceRef = useRef(0);

  const [open, setOpen] = useState(false);
  const [transitioning, setTransitioning] = useState(false);
  const [query, setQuery] = useState('');
  const [filterId, setFilterId] = useState('all');
  const [sortId, setSortId] = useState(DEFAULT_SORT_ID);
  const [sortPopoverOpen, setSortPopoverOpen] = useState(false);
  const [destination, setDestination] = useState('control');
  const [navigatorState, setNavigatorState] = useState({ loaded: false, roots: [], recents: [], status: {} });
  const [directory, setDirectory] = useState(null);
  const [search, setSearch] = useState(null);
  const [slowLoad, setSlowLoad] = useState(false);
  const [activePath, setActivePath] = useState(null);
  const [folderAction, setFolderAction] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [opening, setOpening] = useState(false);
  const [removalConfirmationOpen, setRemovalConfirmationOpen] = useState(false);
  const [maxSelections, setMaxSelections] = useState(100);
  // Kept while the navigator is closed, so closing it by accident does not lose the selection.
  const [picks, setPicks] = useState([]);
  const [focusedPick, setFocusedPick] = useState(null);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState(NO_PREVIEW);

  openRef.current = open;
  directoryRef.current = directory;
  const setlistMode = destination === 'setlist';
  const videoMode = destination === 'video';
  const { roots, status } = navigatorState;
  const revision = status.revision || 0;
  const setlistFiles = useLyricsStore((state) => (open && setlistMode ? state.setlistFiles : EMPTY_ENTRIES));
  const activeFilter = FILTERS.find((filter) => filter.id === filterId) || FILTERS[0];
  const activeSort = SORT_OPTIONS.find((option) => option.id === sortId) || SORT_OPTIONS[0];

  // The previous list stays up until the next one is ready, so nothing flashes empty.
  const trimmedQuery = query.trim();
  const view = trimmedQuery && search ? 'search' : directory ? 'folder' : 'recent';
  const searchKey = `${filterId}:${trimmedQuery}`;
  const resultsCurrent = !trimmedQuery || search?.key === searchKey;
  const entries = useMemo(() => {
    if (view === 'search') return search.results;
    if (view === 'folder') return sortFolderEntries(filterByType(directory.items, activeFilter.types), sortId);
    return filterByType(navigatorState.recents, activeFilter.types);
  }, [activeFilter.types, directory, navigatorState.recents, search, sortId, view]);
  const listKey = view === 'search' ? `search:${search.key}` : `${view}:${directory?.path || ''}:${filterId}:${sortId}`;
  const shownQuery = view === 'search' ? search.query : '';

  // Tracked by path so songs appearing or disappearing around it do not move the highlight.
  const activeIndex = useMemo(() => (
    Math.max(0, entries.findIndex((entry) => entry.filePath === activePath))
  ), [activePath, entries]);
  const activeEntry = entries[activeIndex] || null;
  const previewEntry = (setlistMode && focusedPick) || activeEntry;

  const pickedKeys = useMemo(() => new Set(picks.map((pick) => getNavigatorPathKey(pick.filePath))), [picks]);
  const setlistKeys = useMemo(() => new Set((setlistFiles || EMPTY_ENTRIES)
    .map((file) => file?.metadata?.filePath)
    .filter(Boolean)
    .map(getNavigatorPathKey)), [setlistFiles]);
  const rootNames = useMemo(() => new Map(roots.map((root) => [getNavigatorPathKey(root.path), root.name])), [roots]);
  const pickableEntries = useMemo(() => (
    setlistMode ? entries.filter((entry) => entry.kind === 'file' && !entry.missing) : EMPTY_ENTRIES
  ), [entries, setlistMode]);

  const focusSearch = useCallback(() => {
    window.requestAnimationFrame(() => inputRef.current?.focus());
  }, []);

  useEffect(() => {
    const api = window.electronAPI?.preferences;
    if (!api?.get) return undefined;

    let active = true;
    const sequence = ++sortPreferenceSequenceRef.current;
    void api.get(SORT_PREFERENCE_PATH).then((result) => {
      if (!active || sequence !== sortPreferenceSequenceRef.current) return;
      const storedSortId = result?.success ? result.value : null;
      if (isValidSortId(storedSortId)) setSortId(storedSortId);
    }).catch((nextError) => {
      console.warn('Failed to load the file navigator sort preference:', nextError);
    });

    return () => {
      active = false;
    };
  }, []);

  const close = useCallback(() => {
    if (closeTimerRef.current !== null) return;
    if (enterFrameRef.current !== null) {
      window.cancelAnimationFrame(enterFrameRef.current);
      enterFrameRef.current = null;
    }
    setTransitioning(true);
    setOpening(false);
    setSortPopoverOpen(false);
    setError('');
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setOpen(false);
      setTransitioning(false);
    }, MODAL_ANIMATION_DURATION);
  }, []);

  useEffect(() => () => {
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    if (enterFrameRef.current !== null) window.cancelAnimationFrame(enterFrameRef.current);
    if (removalConfirmationTimerRef.current !== null) window.clearTimeout(removalConfirmationTimerRef.current);
  }, []);

  const applyState = useCallback((result) => {
    if (!result?.success) return false;
    setNavigatorState((previous) => ({
      loaded: true,
      roots: result.roots || [],
      recents: result.recents || [],
      status: mergeFileNavigatorStatus(previous.status, result.status || {}),
    }));
    return true;
  }, []);

  const loadState = useCallback(async (options) => {
    const api = window.electronAPI?.fileNavigator;
    if (!api?.getState) return;
    const sequence = ++stateRequestRef.current;
    try {
      const result = await api.getState(options);
      if (sequence !== stateRequestRef.current) return;
      if (!applyState(result)) throw new Error(result?.error || 'Could not load the file navigator');
    } catch (nextError) {
      if (sequence === stateRequestRef.current && openRef.current) {
        setError(nextError?.message || 'Could not load the file navigator');
      }
    }
  }, [applyState]);

  // Fetched ahead of time, so the first opening is as quick as every later one.
  useEffect(() => {
    const api = window.electronAPI;
    void loadState({ prefetch: true });
    const unsubscribe = api?.fileNavigator?.onChange?.((nextStatus) => {
      setNavigatorState((previous) => {
        const merged = mergeFileNavigatorStatus(previous.status, nextStatus);
        return merged === previous.status ? previous : { ...previous, status: merged };
      });
    });
    const unsubscribeRecents = api?.recents?.onChange?.(() => { void loadState({ prefetch: true }); });
    return () => {
      unsubscribe?.();
      unsubscribeRecents?.();
    };
  }, [loadState]);

  useEffect(() => {
    const handleOpenRequest = (event) => {
      const requestedDestination = event?.detail?.destination;
      setDestination(['canvas', 'control', 'setlist', 'video'].includes(requestedDestination)
        ? requestedDestination
        : location.pathname === '/new-song' ? 'canvas' : 'control');
      setQuery('');
      setSearch(null);
      setFilterId(requestedDestination === 'video' ? 'lrc' : 'all');
      setSortPopoverOpen(false);
      setMaxSelections(Math.max(1, Math.min(100, Number(event?.detail?.maxSelections) || 100)));
      setDirectory(null);
      setActivePath(null);
      setFocusedPick(null);
      setError('');
      rangeAnchorRef.current = null;
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      if (enterFrameRef.current !== null) window.cancelAnimationFrame(enterFrameRef.current);
      setTransitioning(true);
      setOpen(true);
      // What is already known shows immediately; this checks it in the background.
      void loadState();
    };
    window.addEventListener(OPEN_FILE_NAVIGATOR_EVENT, handleOpenRequest);
    return () => window.removeEventListener(OPEN_FILE_NAVIGATOR_EVENT, handleOpenRequest);
  }, [loadState, location.pathname]);

  useEffect(() => {
    if (!open) return undefined;
    const focusFrame = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(focusFrame);
  }, [open]);

  useEffect(() => {
    if (!open || !transitioning || closeTimerRef.current !== null) return undefined;
    enterFrameRef.current = window.requestAnimationFrame(() => {
      enterFrameRef.current = null;
      setTransitioning(false);
    });
    return () => {
      if (enterFrameRef.current !== null) {
        window.cancelAnimationFrame(enterFrameRef.current);
        enterFrameRef.current = null;
      }
    };
  }, [open, transitioning]);

  useEffect(() => {
    if (!open) return undefined;
    const handleCloseRequest = (event) => {
      if (!Array.isArray(event?.detail?.candidates)) return;
      event.detail.candidates.push({ close, priority: 250 });
    };
    window.addEventListener(REQUEST_MODAL_CLOSE_EVENT, handleCloseRequest);
    return () => window.removeEventListener(REQUEST_MODAL_CLOSE_EVENT, handleCloseRequest);
  }, [close, open]);

  const openDirectory = useCallback(async (directoryPath, { refresh = false, highlightPath = null } = {}) => {
    const api = window.electronAPI?.fileNavigator;
    if (!api?.browse || !directoryPath) return;
    const sequence = ++directoryRequestRef.current;
    const slowTimer = refresh ? null : window.setTimeout(() => setSlowLoad(true), SLOW_LOAD_MS);
    try {
      const result = await api.browse(directoryPath);
      if (sequence !== directoryRequestRef.current) return;
      if (!result?.success) throw new Error(result?.error || 'Could not open this folder');
      setDirectory({ path: result.directoryPath, parentPath: result.parentPath || null, items: result.items || [] });
      setError('');
      if (refresh) return;
      setQuery('');
      setActivePath(highlightPath);
      setFocusedPick(null);
      rangeAnchorRef.current = null;
    } catch (nextError) {
      if (sequence !== directoryRequestRef.current) return;
      setError(nextError?.message || 'Could not open this folder');
      if (refresh) setDirectory((previous) => (previous ? { ...previous, items: [] } : previous));
    } finally {
      if (slowTimer !== null) window.clearTimeout(slowTimer);
      if (sequence === directoryRequestRef.current) setSlowLoad(false);
    }
  }, []);

  const showRecents = useCallback(() => {
    directoryRequestRef.current += 1;
    setQuery('');
    setDirectory(null);
    setActivePath(null);
    setFocusedPick(null);
    setError('');
    rangeAnchorRef.current = null;
  }, []);

  // Songs were added, changed, or removed on disk: update what is on screen where it stands.
  useEffect(() => {
    if (!open) return;
    void loadState({ prefetch: true });
    if (directoryRef.current) void openDirectory(directoryRef.current.path, { refresh: true });
    // Opening the navigator already loads its state; only a new revision repeats that.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revision]);

  useEffect(() => {
    const sequence = ++searchRequestRef.current;
    if (!open || !trimmedQuery) {
      searchKeyRef.current = '';
      setSearch(null);
      setSlowLoad(false);
      return undefined;
    }
    const refresh = searchKeyRef.current === searchKey;
    const slowTimer = window.setTimeout(() => setSlowLoad(true), SLOW_LOAD_MS);
    const timer = window.setTimeout(async () => {
      let results = [];
      let nextError = '';
      try {
        const result = await window.electronAPI?.fileNavigator?.search?.({
          query: trimmedQuery,
          fileTypes: activeFilter.types,
          limit: SEARCH_LIMIT,
        });
        if (!result?.success) throw new Error(result?.error || 'Search failed');
        results = result.results || [];
      } catch (failure) {
        nextError = failure?.message || 'Search failed';
      }
      if (sequence !== searchRequestRef.current) return;
      window.clearTimeout(slowTimer);
      searchKeyRef.current = searchKey;
      setSlowLoad(false);
      setError(nextError);
      setSearch({ key: searchKey, query: trimmedQuery, results });
      if (refresh) return;
      setActivePath(null);
      setFocusedPick(null);
      rangeAnchorRef.current = null;
    }, refresh ? 0 : SEARCH_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(slowTimer);
    };
  }, [activeFilter.types, open, revision, searchKey, trimmedQuery]);

  useEffect(() => {
    if (!open || !previewEntry || previewEntry.kind !== 'file' || previewEntry.missing) {
      setPreview(NO_PREVIEW);
      return undefined;
    }
    if (previewEntry.file) {
      const content = createNavigatorPreview(previewEntry.file.content, previewEntry.fileType);
      setPreview({ loading: false, available: true, content, reason: '' });
      return undefined;
    }
    if (!previewEntry.previewAvailable) {
      const fileType = previewEntry.fileType?.toUpperCase();
      setPreview({
        ...NO_PREVIEW,
        reason: fileType
          ? `${fileType} files are not shown here, but they can still be opened.`
          : 'These files are not shown here, but they can still be opened.',
      });
      return undefined;
    }

    let active = true;
    const slowTimer = window.setTimeout(() => setPreview({ ...NO_PREVIEW, loading: true }), SLOW_LOAD_MS);
    void Promise.resolve(window.electronAPI?.fileNavigator?.preview?.(previewEntry.filePath))
      .catch((failure) => ({ success: false, error: failure?.message }))
      .then((result) => {
        window.clearTimeout(slowTimer);
        if (!active) return;
        setPreview(result?.success
          ? {
            loading: false,
            available: Boolean(result.available),
            content: result.content || '',
            reason: result.reason || '',
            truncated: Boolean(result.truncated),
          }
          : { ...NO_PREVIEW, reason: result?.error || 'This song could not be previewed.' });
      });
    return () => {
      active = false;
      window.clearTimeout(slowTimer);
    };
    // A refreshed list holds new objects for the same songs; only a changed file needs reading again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, previewEntry?.filePath, previewEntry?.modifiedMs, previewEntry?.missing]);

  const loadLyricsIntoDestination = useCallback((result, requestedDestination) => {
    const payload = {
      content: result.content,
      fileName: result.fileName,
      filePath: result.filePath,
      fileType: result.fileType,
    };
    close();

    if (requestedDestination === 'video') {
      window.dispatchEvent(new CustomEvent('file-navigator:video-lrc-selection', { detail: payload }));
    } else if (requestedDestination === 'canvas') {
      if (location.pathname === '/new-song') {
        window.setTimeout(() => window.dispatchEvent(new CustomEvent('load-into-canvas', { detail: payload })), 0);
      } else {
        window.__pendingCanvasLyricsLoad = payload;
        navigate('/new-song?mode=new');
      }
    } else if (location.pathname === '/') {
      window.dispatchEvent(new CustomEvent('lyrics-opened', { detail: payload }));
      window.dispatchEvent(new CustomEvent('support-dev:track-action', { detail: { actionType: 'song_loaded' } }));
    } else {
      window.__pendingLyricsLoad = payload;
      navigate('/');
    }
  }, [close, location.pathname, navigate]);

  const activateEntry = useCallback(async (entry) => {
    if (!entry || entry.missing || opening) return;
    if (entry.kind === 'folder') {
      await openDirectory(entry.filePath);
      return;
    }
    if (setlistMode) {
      setFocusedPick(null);
      rangeAnchorRef.current = entry.filePath;
      setPicks(toggleNavigatorPick(picks, entry, maxSelections));
      // The next title can be typed straight over this one.
      if (query) inputRef.current?.select();
      return;
    }

    setOpening(true);
    setError('');
    try {
      const result = await window.electronAPI?.fileNavigator?.open?.(entry.filePath);
      if (!result?.success || typeof result.content !== 'string') {
        throw new Error(result?.error || 'Could not load the selected lyrics file');
      }
      loadLyricsIntoDestination(result, destination);
    } catch (nextError) {
      setOpening(false);
      setError(nextError?.message || 'Could not load the selected lyrics file');
    }
  }, [destination, loadLyricsIntoDestination, maxSelections, openDirectory, opening, picks, query, setlistMode]);

  // Enter pressed before the results for the latest typing arrived acts on those results.
  useEffect(() => {
    if (!resultsCurrent || !enterQueuedRef.current) return;
    enterQueuedRef.current = false;
    void activateEntry(entries[activeIndex]);
  }, [activateEntry, activeIndex, entries, resultsCurrent]);

  const handleRowClick = useCallback((event, index) => {
    // The second click of a double-click must not undo, or act on what replaced, the first.
    if (event.detail > 1) return;
    const entry = entries[index];
    setActivePath(entry.filePath);
    setFocusedPick(null);
    setError('');
    if (!setlistMode) return;
    if (entry.kind === 'folder') {
      void openDirectory(entry.filePath);
      return;
    }
    if (entry.missing) return;

    const anchorIndex = event.shiftKey
      ? entries.findIndex((candidate) => candidate.filePath === rangeAnchorRef.current)
      : -1;
    rangeAnchorRef.current = entry.filePath;
    setPicks(anchorIndex < 0
      ? toggleNavigatorPick(picks, entry, maxSelections)
      : addNavigatorPicks(picks, entries.slice(Math.min(anchorIndex, index), Math.max(anchorIndex, index) + 1), maxSelections));
  }, [entries, maxSelections, openDirectory, picks, setlistMode]);

  const handleRowDoubleClick = useCallback((index) => {
    if (!setlistMode) void activateEntry(entries[index]);
  }, [activateEntry, entries, setlistMode]);

  const handleOpenStandaloneFile = useCallback(async () => {
    if (opening) return;
    setOpening(true);
    setError('');
    try {
      const result = await window.electronAPI?.loadLyricsFile?.();
      if (result?.canceled) {
        setOpening(false);
        inputRef.current?.focus();
        return;
      }
      if (!result?.success || typeof result.content !== 'string') {
        throw new Error(result?.error || 'Could not load the selected lyrics file');
      }
      loadLyricsIntoDestination(result, destination);
    } catch (nextError) {
      setOpening(false);
      setError(nextError?.message || 'Could not load the selected lyrics file');
    }
  }, [destination, loadLyricsIntoDestination, opening]);

  const handleBrowseComputer = useCallback(async () => {
    if (opening) return;
    setOpening(true);
    setError('');
    try {
      const result = await window.electronAPI?.setlist?.browseFiles?.();
      if (result?.canceled) return;
      if (!result?.success || !Array.isArray(result.files)) {
        throw new Error(result?.error || 'Could not read the selected files');
      }
      setPicks(addNavigatorPicks(picks, result.files.map((file) => ({
        kind: 'file',
        filePath: file.filePath,
        fileName: file.name,
        fileType: file.fileType,
        parentPath: String(file.filePath || '').replace(/[\\/][^\\/]*$/, ''),
        modifiedMs: file.lastModified,
        file,
      })), maxSelections));
    } catch (nextError) {
      setError(nextError?.message || 'Could not read the selected files');
    } finally {
      setOpening(false);
      focusSearch();
    }
  }, [focusSearch, maxSelections, opening, picks]);

  const completeSetlistSelection = useCallback(async () => {
    if (picks.length === 0 || picks.length > maxSelections || opening) return;
    setOpening(true);
    setError('');
    try {
      const pathsToOpen = picks.filter((pick) => !pick.file).map((pick) => pick.filePath);
      const opened = pathsToOpen.length > 0
        ? await window.electronAPI?.fileNavigator?.openMany?.(pathsToOpen)
        : { success: true, files: [] };
      if (!opened?.success || !Array.isArray(opened.files)) {
        throw new Error(opened?.error || 'Could not load the selected lyric files');
      }
      const failed = opened.failed || [];
      const files = collectNavigatorPickFiles(picks, opened.files);
      if (files.length === 0) {
        throw new Error(failed[0] ? `${failed[0].fileName}: ${failed[0].error}` : 'Could not load the selected lyric files');
      }

      setPicks([]);
      close();
      window.dispatchEvent(new CustomEvent('file-navigator:setlist-selection', { detail: { files } }));
      if (failed.length > 0) {
        showToast({
          title: `${songCountLabel(failed.length)} skipped`,
          message: failed.length === 1
            ? `${failed[0].fileName}: ${failed[0].error}.`
            : `${failed.slice(0, 3).map((failure) => failure.fileName).join(', ')}${failed.length > 3 ? ` and ${failed.length - 3} more` : ''} could not be read.`,
          variant: 'warning',
          duration: 8000,
        });
      }
    } catch (nextError) {
      setOpening(false);
      setError(nextError?.message || 'Could not load the selected lyric files');
    }
  }, [close, maxSelections, opening, picks, showToast]);

  const handleAddRoot = useCallback(async () => {
    if (folderAction) return;
    setFolderAction('add');
    try {
      const result = await window.electronAPI?.fileNavigator?.addRoot?.();
      if (result?.canceled) return;
      if (!applyState(result)) throw new Error(result?.error || 'Could not add the selected folders.');
      const notice = getFolderSelectionNotice(result.selection);
      if (notice) showToast(notice);
      if (result.selection?.addedCount === 1) await openDirectory(result.selection.addedPaths?.[0]);
    } catch (nextError) {
      setError(nextError?.message || 'Could not add the selected folders.');
    } finally {
      setFolderAction('');
      focusSearch();
    }
  }, [applyState, focusSearch, folderAction, openDirectory, showToast]);

  const handleCreateLyricsFolder = useCallback(async () => {
    if (folderAction) return;
    setFolderAction('create');
    setError('');
    try {
      const result = await window.electronAPI?.fileNavigator?.createLyricsFolder?.();
      if (!applyState(result)) throw new Error(result?.error || 'Could not create the Lyrics folder');
      showRecents();
      showToast({
        title: result.folderCreated ? 'Lyrics folder created' : 'Lyrics folder ready',
        message: result.folderCreated
          ? 'Documents/LyricDisplay/Lyrics was created and indexed.'
          : 'The existing Documents/LyricDisplay/Lyrics folder is now indexed.',
        variant: 'success',
      });
    } catch (nextError) {
      setError(nextError?.message || 'Could not create the Lyrics folder.');
    } finally {
      setFolderAction('');
      focusSearch();
    }
  }, [applyState, focusSearch, folderAction, showRecents, showToast]);

  const handleRemoveRoot = useCallback(async (root) => {
    if (!root?.path || folderAction) return;

    if (removalConfirmationTimerRef.current !== null) {
      window.clearTimeout(removalConfirmationTimerRef.current);
      removalConfirmationTimerRef.current = null;
    }
    setRemovalConfirmationOpen(true);
    const confirmation = await showModal({
      title: `Remove ${root.name || 'this folder'}?`,
      description: 'LyricDisplay will stop indexing this folder. No files will be moved or deleted.',
      variant: 'warning',
      size: 'sm',
      actions: [
        { label: 'Cancel', value: 'cancel', variant: 'outline' },
        { label: 'Remove folder', value: 'remove', variant: 'destructive', autoFocus: true },
      ],
    });
    removalConfirmationTimerRef.current = window.setTimeout(() => {
      removalConfirmationTimerRef.current = null;
      setRemovalConfirmationOpen(false);
      inputRef.current?.focus();
    }, MODAL_ANIMATION_DURATION);
    if (confirmation !== 'remove') return;

    setFolderAction('remove');
    try {
      const result = await window.electronAPI?.fileNavigator?.removeRoot?.(root.path);
      if (!applyState(result)) throw new Error(result?.error || 'Could not remove that folder.');
      if (directoryRef.current && isNavigatorPathWithin(directoryRef.current.path, root.path)) showRecents();
    } catch (nextError) {
      setError(nextError?.message || 'Could not remove that folder.');
    } finally {
      setFolderAction('');
    }
  }, [applyState, folderAction, showModal, showRecents]);

  const handleReindex = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const result = await window.electronAPI?.fileNavigator?.reindex?.();
      if (!applyState(result)) throw new Error(result?.error || 'Could not check the folders for changes.');
    } catch (nextError) {
      setError(nextError?.message || 'Could not check the folders for changes.');
    } finally {
      setRefreshing(false);
    }
  }, [applyState, refreshing]);

  const handleSortChange = useCallback((nextSortId) => {
    if (!isValidSortId(nextSortId)) return;
    sortPreferenceSequenceRef.current += 1;
    setSortId(nextSortId);
    setSortPopoverOpen(false);
    setActivePath(null);
    window.requestAnimationFrame(() => inputRef.current?.focus());

    const persistSort = window.electronAPI?.preferences?.set;
    if (!persistSort) return;
    void persistSort(SORT_PREFERENCE_PATH, nextSortId).then((result) => {
      if (result?.success !== false) return;
      showToast({
        title: 'Sort preference not saved',
        message: result?.error || 'The folder was sorted, but the choice could not be saved.',
        variant: 'warning',
        dedupeKey: 'file-navigator-sort-preference-failed',
      });
    }).catch((error) => {
      showToast({
        title: 'Sort preference not saved',
        message: error?.message || 'The folder was sorted, but the choice could not be saved.',
        variant: 'warning',
        dedupeKey: 'file-navigator-sort-preference-failed',
      });
    });
  }, [showToast]);

  const handleKeyDown = useCallback((event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (sortPopoverOpen) {
        setSortPopoverOpen(false);
        inputRef.current?.focus();
        return;
      }
      close();
      return;
    }
    const commandKey = event.ctrlKey || event.metaKey;
    const shortcutKey = String(event.key || '').toLowerCase();
    if (commandKey && shortcutKey === 'f') {
      event.preventDefault();
      event.stopPropagation();
      inputRef.current?.focus();
      inputRef.current?.select();
      return;
    }
    if (commandKey && ['h', 'i', 'l', 'n', 'o', 's'].includes(shortcutKey)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (commandKey && event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      if (setlistMode) void completeSetlistSelection();
      return;
    }
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[event.key];
    if (step) {
      event.preventDefault();
      event.stopPropagation();
      if (entries.length === 0) return;
      const nextIndex = Math.abs(step) === 1
        ? (activeIndex + step + entries.length) % entries.length
        : Math.max(0, Math.min(entries.length - 1, activeIndex + step));
      setActivePath(entries[nextIndex].filePath);
      setFocusedPick(null);
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.altKey) {
      // A button reached with Tab keeps its own Enter.
      if (event.target.closest?.('button')) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      if (resultsCurrent) void activateEntry(entries[activeIndex]);
      else enterQueuedRef.current = true;
      return;
    }
    if (event.key.length === 1 && !commandKey && !event.altKey && !event.target.closest?.('input, button, [role="menu"]')) {
      // Typing goes to the search box even after clicking elsewhere in the navigator.
      inputRef.current?.focus();
      return;
    }
    if (event.key === 'Backspace' && event.target === inputRef.current && !query && directory?.parentPath) {
      event.preventDefault();
      void openDirectory(directory.parentPath, { highlightPath: directory.path });
    }
  }, [activateEntry, activeIndex, close, completeSetlistSelection, directory, entries, openDirectory, query, resultsCurrent, setlistMode, sortPopoverOpen]);

  if (!open || typeof document === 'undefined') return null;

  const muted = mutedTextClass(darkMode);
  const hairline = hairlineClass(darkMode);
  const sidePane = darkMode ? 'bg-black/20' : 'bg-gray-50/80';
  const quietButton = darkMode
    ? 'text-gray-400 hover:bg-white/10 hover:text-gray-100'
    : 'text-gray-500 hover:bg-black/[0.06] hover:text-gray-900';
  const navRowClass = (active) => cn(
    'rounded-lg text-[13px] font-medium transition-colors',
    active
      ? (darkMode ? 'bg-white/10 text-white' : 'bg-black/[0.07] text-gray-950')
      : (darkMode ? 'text-gray-300 hover:bg-white/[0.05] hover:text-white' : 'text-gray-700 hover:bg-black/[0.04] hover:text-gray-950')
  );

  const checking = Boolean(status.scanning) || refreshing;
  const userRootCount = roots.filter((root) => !root.library).length;
  const rootLimitReached = userRootCount >= FILE_NAVIGATOR_LIMITS.maxRoots;
  const listedSongs = entries.filter((entry) => entry.kind === 'file').length;
  const title = view === 'search'
    ? (entries.length >= SEARCH_LIMIT ? `Best ${SEARCH_LIMIT} matches` : `${entries.length} ${entries.length === 1 ? 'match' : 'matches'}`)
    : view === 'folder' ? pathName(directory.path) : 'Recently opened';
  const unpickedCount = pickableEntries.filter((entry) => !pickedKeys.has(getNavigatorPathKey(entry.filePath))).length;
  const allPicked = pickableEntries.length > 0 && unpickedCount === 0;
  const canPickAll = view !== 'recent' && pickableEntries.length > 1 && (allPicked || unpickedCount <= maxSelections - picks.length);

  const emptyMessage = (() => {
    if (view === 'search') {
      return {
        title: 'No matching songs',
        detail: checking ? 'New songs are still being read. Matches appear here as they are found.' : 'Try fewer words, part of a title, or another file type.',
      };
    }
    if (view === 'folder') {
      return checking
        ? { title: 'Reading this folder…', detail: 'Songs appear here as they are found.' }
        : { title: 'No songs in this folder', detail: activeFilter.types.length > 0 ? 'Choose All to see other file types.' : 'Add lyric files to it, or choose another folder.' };
    }
    if (!navigatorState.loaded) return { title: 'Loading your songs…', detail: '' };
    return {
      title: 'No recent songs yet',
      detail: roots.length > 0 ? 'Type to search every folder, or choose one on the left.' : 'Add the folder where your songs are kept, or create one.',
    };
  })();

  return createPortal(
    <div
      className={`fixed inset-x-0 bottom-0 top-9 outline-none ${removalConfirmationOpen ? 'z-1200' : 'z-1800'}`}
      role="dialog"
      tabIndex={-1}
      aria-modal={removalConfirmationOpen ? undefined : 'true'}
      aria-hidden={removalConfirmationOpen ? 'true' : undefined}
      aria-labelledby="file-navigator-title"
      onKeyDownCapture={handleKeyDown}
    >
      <div
        className={`absolute inset-0 bg-black/40 transition-opacity duration-200 ${transitioning ? 'opacity-0' : 'opacity-100'}`}
        onClick={close}
        aria-hidden="true"
      />
      <div className="pointer-events-none relative flex h-full items-center justify-center p-3 sm:p-4">
        <div
          data-modal-root="true"
          // Clicking anything here leaves the cursor in the search box, ready for the next title.
          onMouseDown={(event) => { if (event.target.closest?.('button, [role="option"]')) event.preventDefault(); }}
          className={cn(
            'pointer-events-auto flex h-[min(clamp(40rem,80vh,60rem),calc(100vh-72px))] w-[min(clamp(60rem,72vw,86rem),calc(100vw-32px))] min-h-115 flex-col overflow-hidden rounded-xl border shadow-2xl transition-all duration-200',
            transitioning ? 'scale-[0.97] opacity-0' : 'opacity-100',
            darkMode ? 'border-white/10 bg-[#1c1c1f] text-gray-100' : 'border-black/10 bg-white text-gray-900'
          )}
        >
          <div className={cn('shrink-0 border-b px-4 py-3', hairline, sidePane)}>
            <div className="flex items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <Search className={cn('pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2', darkMode ? 'text-gray-500' : 'text-gray-400')} aria-hidden />
                <Input
                  ref={inputRef}
                  type="text"
                  value={query}
                  onChange={(event) => { enterQueuedRef.current = false; setQuery(event.target.value); }}
                  placeholder="Search titles, folders, or lyrics..."
                  role="combobox"
                  aria-label="Search songs"
                  aria-expanded="true"
                  aria-autocomplete="list"
                  aria-controls="file-navigator-results"
                  aria-activedescendant={activeEntry ? `file-navigator-result-${activeIndex}` : undefined}
                  className={cn(
                    'h-10 rounded-full pl-10 pr-10 text-[13px] shadow-none',
                    darkMode
                      ? 'border-gray-700/70 bg-gray-800/90 text-white placeholder:text-gray-500 focus-visible:border-blue-500/50 focus-visible:ring-blue-500/20'
                      : 'border-gray-200 bg-white text-gray-900 placeholder:text-gray-400 focus-visible:border-blue-500/40 focus-visible:ring-blue-500/15'
                  )}
                />
                {slowLoad ? (
                  <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-blue-500" aria-label="Loading" />
                ) : query ? (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    className={cn(
                      'absolute right-2 top-1/2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full transition-all',
                      darkMode ? 'text-gray-400 hover:bg-blue-500/10 hover:text-blue-300' : 'text-gray-500 hover:bg-blue-50 hover:text-blue-600'
                    )}
                    aria-label="Clear search"
                  >
                    <X className="h-4 w-4" />
                  </button>
                ) : null}
              </div>
              <button
                type="button"
                onClick={close}
                className={cn('rounded-full p-2 transition-colors', darkMode ? 'text-gray-500 hover:bg-white/10 hover:text-gray-300' : 'text-gray-400 hover:bg-black/5 hover:text-gray-600')}
                aria-label="Close file navigator"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-1" role="group" aria-label="File type">
                {FILTERS.filter((filter) => !videoMode || filter.id === 'lrc').map((filter) => (
                  <button
                    key={filter.id}
                    type="button"
                    onClick={() => setFilterId(filter.id)}
                    aria-pressed={filterId === filter.id}
                    className={cn(
                      'rounded-full px-3 py-1 text-xs font-semibold transition',
                      filterId === filter.id
                        ? (darkMode ? 'bg-blue-500 text-white' : 'bg-gray-900 text-white')
                        : (darkMode ? 'text-gray-400 hover:bg-white/7 hover:text-gray-200' : 'text-gray-500 hover:bg-gray-200/70 hover:text-gray-800')
                    )}
                  >
                    {filter.label}
                  </button>
                ))}
              </div>
              <p className={cn('truncate text-xs', muted)}>
                Try <span className="font-mono">ext:lrc</span> or quote an exact phrase
              </p>
            </div>
          </div>

          <div className={cn(
            'grid min-h-0 flex-1',
            setlistMode
              ? 'grid-cols-[200px_minmax(280px,1.25fr)_minmax(280px,0.9fr)]'
              : 'grid-cols-[200px_minmax(280px,1.35fr)_minmax(260px,0.85fr)]'
          )}>
            <aside className={cn('flex min-h-0 flex-col border-r', hairline, sidePane)}>
              <div className="shrink-0 px-2.5 pt-3">
                <button
                  type="button"
                  onClick={showRecents}
                  aria-current={view === 'recent' ? 'page' : undefined}
                  className={cn('flex h-9 w-full items-center gap-2.5 px-2.5 text-left', navRowClass(view === 'recent'))}
                >
                  <History className="h-4 w-4 shrink-0" aria-hidden />
                  Recent
                </button>
                <p className={cn('mt-4 flex items-baseline justify-between px-2.5 pb-1 text-xs', muted)}>
                  <span className="font-medium">Folders</span>
                  {userRootCount >= FILE_NAVIGATOR_LIMITS.maxRoots - 5 && <span>{userRootCount} of {FILE_NAVIGATOR_LIMITS.maxRoots}</span>}
                </p>
              </div>

              <div className="scrollbar-thin min-h-0 flex-1 space-y-0.5 overflow-y-auto overscroll-contain px-2.5">
                {roots.map((root) => {
                  const active = view === 'folder' && isNavigatorPathWithin(directory.path, root.path);
                  const pickedHere = setlistMode ? picks.filter((pick) => isNavigatorPathWithin(pick.filePath, root.path)).length : 0;
                  const issue = !root.available ? 'Not connected' : root.issue ? 'Too large to index' : '';
                  return (
                    <div key={root.path} className={cn('group flex items-center', navRowClass(active))}>
                      <button
                        type="button"
                        onClick={() => void openDirectory(root.path)}
                        aria-current={active ? 'page' : undefined}
                        className="flex min-h-9 min-w-0 flex-1 items-center gap-2.5 px-2.5 py-1 text-left"
                        title={root.issue ? `${root.path}\n${root.issue}` : root.path}
                      >
                        {root.library
                          ? <LibraryBig className={cn('h-4 w-4 shrink-0 text-blue-500', !root.available && 'opacity-50')} aria-hidden />
                          : <Folder className={cn('h-4 w-4 shrink-0 text-amber-500', !root.available && 'opacity-50')} aria-hidden />}
                        <span className="min-w-0 flex-1">
                          <span className={cn('block truncate', !root.available && 'opacity-60')}>{root.name}</span>
                          {issue && <span className={cn('block truncate text-xs font-normal', darkMode ? 'text-amber-300' : 'text-amber-700')}>{issue}</span>}
                        </span>
                        {pickedHere > 0 && (
                          <span className={cn('shrink-0 text-xs tabular-nums', darkMode ? 'text-blue-300' : 'text-blue-600')} aria-label={`${songCountLabel(pickedHere)} selected`}>
                            {pickedHere}
                          </span>
                        )}
                      </button>
                      {!root.library && (
                        <button
                          type="button"
                          onClick={() => void handleRemoveRoot(root)}
                          disabled={Boolean(folderAction)}
                          className={cn('mr-1.5 hidden rounded p-1 transition-colors focus-visible:block group-hover:block', quietButton)}
                          aria-label={`Remove ${root.name} from indexed folders`}
                          title="Stop indexing this folder"
                        >
                          <X className="h-3 w-3" aria-hidden />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="shrink-0 px-2.5 py-3">
                <Tooltip content={rootLimitReached ? 'Remove a folder to add another' : 'Choose folders on this computer to search for songs'} side="top">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void handleAddRoot()}
                    disabled={Boolean(folderAction) || rootLimitReached}
                    className="w-full rounded-lg"
                  >
                    {folderAction === 'add' ? <Loader2 className="animate-spin" /> : <FolderPlus />}
                    {folderAction === 'add' ? 'Adding…' : rootLimitReached ? 'Folder limit reached' : 'Add folders'}
                  </Button>
                </Tooltip>
              </div>
            </aside>

            <section className={cn('flex min-h-0 min-w-0 flex-col border-r', hairline)}>
              <div className={cn('flex h-11 shrink-0 items-center justify-between gap-2 border-b pl-4 pr-2', hairline)}>
                <div className="flex min-w-0 items-center gap-2">
                  {view === 'folder' && directory.parentPath && (
                    <button
                      type="button"
                      onClick={() => void openDirectory(directory.parentPath, { highlightPath: directory.path })}
                      className={cn('-ml-1.5 rounded-md p-1 transition-colors', quietButton)}
                      aria-label="Open parent folder"
                      title="Open parent folder"
                    >
                      <ArrowLeft className="h-4 w-4" />
                    </button>
                  )}
                  <h2 id="file-navigator-title" className="truncate text-[13px] font-semibold" title={view === 'folder' ? directory.path : undefined}>{title}</h2>
                  {view === 'folder' && listedSongs > 0 && <span className={cn('shrink-0 text-xs', muted)}>{songCountLabel(listedSongs)}</span>}
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  {canPickAll && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 rounded-lg px-2"
                      onClick={() => (allPicked
                        ? setPicks(removeNavigatorPicks(picks, pickableEntries))
                        : setPicks(addNavigatorPicks(picks, pickableEntries, maxSelections)))}
                    >
                      {allPicked ? 'Unselect all' : 'Select all'}
                    </Button>
                  )}
                  {view === 'folder' && (
                    <Popover open={sortPopoverOpen} onOpenChange={setSortPopoverOpen}>
                      <Tooltip content={`Sort: ${activeSort.label}`} side="bottom" disabled={sortPopoverOpen}>
                        <PopoverTrigger asChild>
                          <button
                            type="button"
                            className={cn('rounded-md p-1.5 transition-colors', quietButton)}
                            aria-label={`Sort folder by ${activeSort.label}`}
                            aria-haspopup="menu"
                            aria-expanded={sortPopoverOpen}
                          >
                            <ArrowUpDown className="h-3.5 w-3.5" />
                          </button>
                        </PopoverTrigger>
                      </Tooltip>
                      <PopoverContent
                        align="end"
                        sideOffset={6}
                        role="menu"
                        aria-label="Sort folder files"
                        className={cn(
                          'z-1900 w-56 rounded-xl p-1.5 shadow-xl',
                          darkMode ? 'border-white/10 bg-[#232327] text-gray-100' : 'border-black/10 bg-white text-gray-800'
                        )}
                      >
                        {SORT_OPTIONS.map((option) => (
                          <button
                            key={option.id}
                            type="button"
                            role="menuitemradio"
                            aria-checked={option.id === sortId}
                            onClick={() => handleSortChange(option.id)}
                            className={cn(
                              'flex h-8 w-full items-center justify-between gap-3 rounded-lg px-2.5 text-left text-[13px] transition-colors',
                              darkMode ? 'hover:bg-white/[0.07]' : 'hover:bg-black/[0.05]'
                            )}
                          >
                            <span>{option.label}</span>
                            {option.id === sortId && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden />}
                          </button>
                        ))}
                      </PopoverContent>
                    </Popover>
                  )}
                  <Tooltip content={checking ? 'Checking folders for changes' : 'Check folders for changes'} side="bottom">
                    <button
                      type="button"
                      onClick={() => void handleReindex()}
                      className={cn('rounded-md p-1.5 transition-colors', quietButton)}
                      aria-label="Check folders for changes"
                    >
                      <RefreshCw className={cn('h-3.5 w-3.5', checking && 'animate-spin')} />
                    </button>
                  </Tooltip>
                </div>
              </div>

              {error && (
                <div
                  className={cn(
                    'mx-3 mt-3 flex shrink-0 items-start gap-2 rounded-xl border px-3 py-2 text-[13px] leading-5',
                    darkMode ? 'border-red-500/30 bg-red-500/10 text-red-200' : 'border-red-200 bg-red-50 text-red-700'
                  )}
                  role="alert"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                  {error}
                </div>
              )}
              {entries.length === 0 && !error && (
                <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-8 text-center">
                  <p className="text-sm font-medium">{emptyMessage.title}</p>
                  <p className={cn('mt-1 max-w-xs text-[13px] leading-5', muted)}>{emptyMessage.detail}</p>
                  {view === 'recent' && navigatorState.loaded && roots.length === 0 && (
                    <Button type="button" size="sm" className="mt-4 rounded-lg" onClick={() => void handleCreateLyricsFolder()} disabled={Boolean(folderAction)}>
                      {folderAction === 'create' ? <Loader2 className="animate-spin" /> : <FolderPlus />}
                      {folderAction === 'create' ? 'Creating folder…' : 'Create lyrics folder'}
                    </Button>
                  )}
                </div>
              )}
              {entries.length > 0 && (
                <div className="min-h-0 flex-1 py-1.5">
                  <NavigatorResults
                    activeIndex={activeIndex}
                    compact={view === 'folder'}
                    darkMode={darkMode}
                    entries={entries}
                    listKey={listKey}
                    onDoubleClick={handleRowDoubleClick}
                    onRowClick={handleRowClick}
                    pickedKeys={pickedKeys}
                    query={shownQuery}
                    rootNames={rootNames}
                    selectable={setlistMode}
                    setlistKeys={setlistKeys}
                  />
                </div>
              )}
            </section>

            <aside className={cn('flex min-h-0 min-w-0 flex-col', sidePane)}>
              {setlistMode && (
                <SelectionTray
                  className={cn('flex-1 border-b', hairline)}
                  darkMode={darkMode}
                  focusedPath={focusedPick?.filePath}
                  limit={maxSelections}
                  onClear={() => { setPicks([]); setFocusedPick(null); }}
                  onFocusPick={setFocusedPick}
                  onRemove={(pick) => {
                    setPicks(removeNavigatorPicks(picks, [pick]));
                    if (focusedPick?.filePath === pick.filePath) setFocusedPick(null);
                  }}
                  picks={picks}
                />
              )}
              <SongPreview
                className={setlistMode ? 'h-[44%] shrink-0' : 'flex-1'}
                darkMode={darkMode}
                entry={previewEntry}
                onOpenFolder={(entry) => void openDirectory(entry.filePath)}
                onReveal={(entry) => void window.electronAPI?.fileNavigator?.reveal?.(entry.filePath)}
                preview={preview}
                query={shownQuery}
                actions={!setlistMode && previewEntry?.kind === 'file' && !previewEntry.missing && (
                  <div className={cn('shrink-0 border-t p-3', hairline)}>
                    <Button type="button" className="h-10 w-full rounded-xl text-xs font-semibold" onClick={() => void activateEntry(previewEntry)} disabled={opening}>
                      {opening && <Loader2 className="animate-spin" />}
                      {videoMode ? 'Import into Studio' : destination === 'canvas' ? 'Open in Canvas' : 'Load in Control Panel'}
                    </Button>
                  </div>
                )}
              />
            </aside>
          </div>

          <footer className={cn('flex h-14 shrink-0 items-center justify-between gap-4 border-t px-4', hairline)}>
            <div className={cn('flex min-w-0 items-center gap-4 truncate text-xs', muted)}>
              <span><kbd className="font-sans font-semibold">↑↓</kbd> Move</span>
              <span><kbd className="font-sans font-semibold">Enter</kbd> {setlistMode ? 'Select' : 'Open'}</span>
              {setlistMode && <span><kbd className="font-sans font-semibold">Ctrl/Cmd + Enter</kbd> Add</span>}
              {view === 'folder' && !query && directory.parentPath && <span><kbd className="font-sans font-semibold">Backspace</kbd> Up</span>}
              <span><kbd className="font-sans font-semibold">Esc</kbd> Close</span>
            </div>
            {setlistMode ? (
              <div className="flex shrink-0 items-center gap-2">
                <Tooltip content="Add files that are not in one of your folders" side="top">
                  <Button type="button" size="sm" variant="ghost" className="rounded-lg" onClick={() => void handleBrowseComputer()} disabled={opening}>
                    Browse computer&hellip;
                  </Button>
                </Tooltip>
                <Button
                  type="button"
                  size="sm"
                  className="rounded-lg"
                  onClick={() => void completeSetlistSelection()}
                  disabled={picks.length === 0 || picks.length > maxSelections || opening}
                >
                  {opening && <Loader2 className="animate-spin" />}
                  {picks.length === 0 ? 'Add songs' : `Add ${songCountLabel(picks.length)}`}
                </Button>
              </div>
            ) : videoMode ? (
              <span className={cn('text-xs', muted)}>LRC files only</span>
            ) : (
              <div className="flex items-center gap-2">
                <Tooltip content="Open a single file without indexing its folder" side="top">
                  <Button type="button" size="sm" variant="ghost" className="rounded-lg" onClick={() => void handleOpenStandaloneFile()} disabled={opening}>
                    Open file&hellip;
                  </Button>
                </Tooltip>
                <div
                  className="tab-switcher-squircle relative isolate flex items-center gap-1 rounded-2xl p-1 ring-1 ring-inset ring-gray-300/40"
                  role="tablist"
                  aria-label="Open files in"
                >
                  <SlidingTabIndicator className={darkMode ? 'bg-gray-700' : 'bg-white shadow-sm'} />
                  <button
                    type="button"
                    role="tab"
                    aria-selected={destination === 'control'}
                    onClick={() => { setDestination('control'); }}
                    className={`tab-switcher-item-squircle relative z-10 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${destination === 'control'
                      ? darkMode ? 'text-white' : 'text-gray-900'
                      : darkMode ? 'text-gray-500' : 'text-gray-500'
                      }`}
                  >
                    Control Panel
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={destination === 'canvas'}
                    onClick={() => { setDestination('canvas'); }}
                    className={`tab-switcher-item-squircle relative z-10 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${destination === 'canvas'
                      ? darkMode ? 'text-white' : 'text-gray-900'
                      : darkMode ? 'text-gray-500' : 'text-gray-500'
                      }`}
                  >
                    Canvas
                  </button>
                </div>
              </div>
            )}
          </footer>
        </div>
      </div>
    </div>,
    document.body
  );
}
