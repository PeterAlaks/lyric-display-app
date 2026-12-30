import React from 'react';
import { ExternalLink, FilePlus2, FolderOpen, ListMusic, ListPlus, PencilLine, Plus } from 'lucide-react';
import { useAllOutputIds, useKeyboardNavigationPreferences, useLyricsState, useOutputState, useSetlistState } from '../hooks/useStoreSelectors';
import useLyricsStore from '../context/LyricsStore';
import { useControlSocket } from '../context/ControlSocketProvider';
import useFileUpload from '../hooks/useFileUpload';
import useMultipleFileUpload from '../hooks/useMultipleFileUpload';
import useSearch from '../hooks/useSearch';
import useToast from '../hooks/useToast';
import { useLyricsLoader } from '../hooks/LyricDisplayApp/useLyricsLoader';
import { useQuickParserControls } from '../hooks/LyricDisplayApp/useQuickParserControls';
import { useKeyboardShortcuts } from '../hooks/LyricDisplayApp/useKeyboardShortcuts';
import { useSetlistNavigation } from '../hooks/LyricDisplayApp/useSetlistNavigation';
import LyricsList from './LyricsList';
import SearchBar from './SearchBar';
import OutputSettingsPanel from './OutputSettingsPanel';
import QuickParserPopover from './LyricDisplayApp/QuickParserPopover';
import DockSongEditor from './ObsDock/DockSongEditor';
import {
  DockConnectionNotice,
  DockOutputChip,
  DockSetlist,
  DockSheet,
  DockTransport,
  dockButtonClass,
  dockIconButtonClass,
  dockPrimaryButtonClass,
} from './ObsDock/DockParts';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { resolveBackendOrigin } from '../utils/network';
import { formatOutputLabel } from '../utils/outputLabels';
import { requestAppModeSwitch } from '../utils/lyricDisplayDock';
import {
  getLyricImportFormatForType,
  getLyricsAcceptAttribute,
  normalizeLyricFileType,
} from '../../shared/lyricImportRegistry.js';
import { t } from '../lib/i18n';

const lyricLineToText = (line) => {
  if (typeof line === 'string') return line;
  if (!line || typeof line !== 'object') return '';
  if (Array.isArray(line.lines)) return line.lines.join('\n');
  return [line.line1, line.line2, line.text, line.content].filter(Boolean).join('\n');
};

/** Reports commands LyricDisplay refused. The desktop does this in panels the dock does not have. */
const useRefusedCommandToasts = ({ showToast, resync }) => {
  React.useEffect(() => {
    const listeners = {
      'command-rejected': () => showToast({
        title: 'Not sent',
        message: 'The dock is not connected to LyricDisplay.',
        variant: 'warn',
        dedupeKey: 'dock-disconnected',
      }),
      'live-safety-blocked': (event) => {
        showToast({ title: 'Live safety mode', message: event.detail?.reason || 'This is locked during the service.', variant: 'warn' });
        resync();
      },
      'permission-error': (event) => {
        showToast({ title: 'Not allowed', message: event.detail?.message || 'This dock cannot do that.', variant: 'warn' });
        resync();
      },
      'setlist-error': (event) => {
        showToast({ title: 'Setlist not changed', message: event.detail?.message || 'The change did not go through.', variant: 'error' });
        resync();
      },
    };
    const entries = Object.entries(listeners);
    entries.forEach(([name, listener]) => window.addEventListener(name, listener));
    return () => entries.forEach(([name, listener]) => window.removeEventListener(name, listener));
  }, [resync, showToast]);
};

export default function ObsDockLayout() {
  const {
    lyrics,
    lyricsFileName,
    lyricsSource,
    rawLyricsContent,
    songMetadata,
    lyricsTimestamps,
    selectedLine,
    selectLine,
    setLyrics,
    setLyricsSections,
    setLineToSection,
    setRawLyricsContent,
    setLyricsFileName,
    setLyricsSource,
    setSongMetadata,
    setLyricsTimestamps,
  } = useLyricsState();
  const { isOutputOn, setIsOutputOn } = useOutputState();
  const { setlistFiles, setSetlistFiles, isSetlistFull, getMaxSetlistFiles } = useSetlistState();
  const allOutputIds = useAllOutputIds();
  const { skipSectionTitlesOnKeyboard } = useKeyboardNavigationPreferences();
  const { showToast } = useToast();
  const handleFileUpload = useFileUpload();
  const handleMultipleFileUpload = useMultipleFileUpload();
  const fileInputRef = React.useRef(null);
  const setlistInputRef = React.useRef(null);
  const [activeOutput, setActiveOutput] = React.useState('output1');
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [setlistOpen, setSetlistOpen] = React.useState(false);
  const [editorState, setEditorState] = React.useState(null);

  const {
    emitLineUpdate,
    emitLyricsLoad,
    emitOutputToggle,
    emitIndividualOutputToggle,
    emitSetlistAdd,
    emitSetlistLoad,
    emitSetlistRemove,
    emitSetlistReorder,
    forceReconnect,
    dockRuntime,
    saveDockSong,
    isConnected,
    isAuthenticated,
    ready,
    socket,
  } = useControlSocket();

  const {
    containerRef: lyricsContainerRef,
    searchQuery,
    highlightedLineIndex,
    currentMatchIndex,
    totalMatches,
    handleSearch,
    clearSearch,
    navigateToNextMatch,
    navigateToPreviousMatch,
  } = useSearch(lyrics);

  const hasLyrics = Array.isArray(lyrics) && lyrics.length > 0;
  const maxSetlistFiles = getMaxSetlistFiles();
  const canControl = isConnected && isAuthenticated && ready;
  const lineStatus = !hasLyrics
    ? t('Load a song to begin')
    : Number.isInteger(selectedLine) ? t('Line {0} of {1}', [selectedLine + 1, lyrics.length]) : t('{0} lines', [lyrics.length]);

  const resync = React.useCallback(() => {
    if (socket?.connected) socket.emit('requestCurrentState');
  }, [socket]);
  useRefusedCommandToasts({ showToast, resync });

  const { processLoadedLyrics } = useLyricsLoader({
    setLyrics,
    setLyricsSections,
    setLineToSection,
    setRawLyricsContent,
    setLyricsTimestamps,
    selectLine,
    setLyricsFileName,
    setLyricsSource,
    setSongMetadata,
    emitLyricsLoad,
    socket,
    showToast,
  });

  const {
    quickParserOpen,
    setQuickParserOpen,
    quickParserLoading,
    reloadingWithParser,
    quickParserSettings,
    clampGroupSize,
    updateQuickParserSetting,
    handleReloadWithQuickParser,
  } = useQuickParserControls({
    hasLyrics,
    lyricsSource,
    songMetadata,
    rawLyricsContent,
    lyricsFileName,
    processLoadedLyrics,
    showToast,
  });

  const switchAppMode = React.useCallback(async (mode) => {
    if (await requestAppModeSwitch(resolveBackendOrigin(), mode)) {
      showToast(mode === 'desktop'
        ? { title: 'Opening the desktop app', message: 'LyricDisplay is restarting.' }
        : { title: 'Confirm in LyricDisplay', message: 'LyricDisplay is asking whether to switch to Dock Mode.' });
      return;
    }
    showToast({
      title: 'Could not switch',
      message: mode === 'desktop'
        ? 'Use the LyricDisplay icon in the system tray to open the desktop app.'
        : 'Switch to Dock Mode from LyricDisplay instead.',
      variant: 'warn',
    });
  }, [showToast]);

  // A refused command reports itself, so the dock only shows a change once it has been sent.
  const handleLineSelect = React.useCallback((index) => {
    if (emitLineUpdate(index)) selectLine(index);
  }, [emitLineUpdate, selectLine]);

  const handleToggleOutput = React.useCallback(() => {
    if (emitOutputToggle(!isOutputOn)) setIsOutputOn(!isOutputOn);
  }, [emitOutputToggle, isOutputOn, setIsOutputOn]);

  const handleIndividualToggle = React.useCallback((outputId, enabled) => {
    if (!emitIndividualOutputToggle({ output: outputId, enabled })) return;
    const store = useLyricsStore.getState();
    if (outputId === 'stage') store.setStageEnabled(enabled);
    else store.setOutputEnabled(outputId, enabled);
  }, [emitIndividualOutputToggle]);

  const handleOpenSettings = React.useCallback((outputId) => {
    setActiveOutput(outputId);
    setSettingsOpen(true);
  }, []);

  const handleMainFileInput = React.useCallback(async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const loaded = await handleFileUpload(file);
    if (loaded) clearSearch();
  }, [clearSearch, handleFileUpload]);

  const handleSetlistFilesInput = React.useCallback(async (event) => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (files.length === 0) return;
    await handleMultipleFileUpload(files);
  }, [handleMultipleFileUpload]);

  const handleAddCurrentToSetlist = React.useCallback(() => {
    if (!hasLyrics || !rawLyricsContent || !lyricsFileName) {
      showToast({ title: 'No loaded file', message: 'Load lyrics before adding to setlist.', variant: 'warn' });
      return;
    }
    if (isSetlistFull()) {
      showToast({ title: 'Setlist full', message: `${maxSetlistFiles} songs maximum reached.`, variant: 'warn' });
      return;
    }

    const fileType = Array.isArray(lyricsTimestamps) && lyricsTimestamps.length > 0
      ? 'lrc'
      : normalizeLyricFileType({ fileType: lyricsSource?.fileType, fileName: lyricsSource?.fileName, fallback: 'txt' });
    const extension = `.${getLyricImportFormatForType(fileType)?.extensions?.[0] || 'txt'}`;
    const emitted = emitSetlistAdd([{
      name: `${lyricsFileName}${extension}`,
      content: rawLyricsContent,
      fileType,
      lastModified: Date.now(),
      metadata: songMetadata || null,
    }]);

    if (emitted) {
      showToast({ title: 'Added to setlist', message: lyricsFileName, variant: 'success' });
    }
  }, [emitSetlistAdd, hasLyrics, isSetlistFull, lyricsFileName, lyricsSource?.fileName, lyricsSource?.fileType, lyricsTimestamps, maxSetlistFiles, rawLyricsContent, showToast, songMetadata]);

  const openCreateEditor = React.useCallback(() => {
    setEditorState({ mode: 'create', title: '', content: '' });
  }, []);

  const openEditEditor = React.useCallback(() => {
    const fallbackContent = Array.isArray(lyrics) ? lyrics.map(lyricLineToText).filter(Boolean).join('\n') : '';
    setEditorState({
      mode: 'edit',
      title: lyricsFileName || songMetadata?.title || '',
      content: rawLyricsContent || lyricsSource?.content || fallbackContent,
    });
  }, [lyrics, lyricsFileName, lyricsSource?.content, rawLyricsContent, songMetadata?.title]);

  const handleLoadEditedSong = React.useCallback(({ title, content, fileType }, savedAs) => (
    processLoadedLyrics(
      { content, fileName: title, fileType },
      {
        fallbackFileName: title,
        toastTitle: savedAs ? 'Saved and loaded' : 'Lyrics loaded',
        toastMessage: savedAs ? `${savedAs} is in your song library.` : title,
        songMetadata: {
          title,
          artists: [],
          album: null,
          year: null,
          origin: 'LyricDisplay Dock',
          filePath: null,
        },
      }
    )
  ), [processLoadedLyrics]);

  const handleMoveSetlistItem = React.useCallback((index, direction) => {
    const nextIndex = index + direction;
    if (nextIndex < 0 || nextIndex >= setlistFiles.length) return;
    const next = [...setlistFiles];
    const [item] = next.splice(index, 1);
    next.splice(nextIndex, 0, item);
    if (emitSetlistReorder(next.map((file) => file.id))) setSetlistFiles(next);
  }, [emitSetlistReorder, setSetlistFiles, setlistFiles]);

  const handleClearOutput = React.useCallback(() => {
    if (emitLineUpdate(null)) selectLine(null);
  }, [emitLineUpdate, selectLine]);

  const handleLoadSetlistItem = React.useCallback((fileId) => {
    if (emitSetlistLoad(fileId)) setSetlistOpen(false);
  }, [emitSetlistLoad]);

  const { handleNavigateSetlistPrevious, handleNavigateSetlistNext } = useSetlistNavigation({
    emitSetlistLoad,
    hasLyrics,
    lyricsFileName,
    setlistItemId: lyricsSource?.setlistItemId || null,
    setlistFiles,
    showToast,
  });

  // Same keys as the desktop control panel. Dock overlays (editor, setlist, output
  // settings) own the keyboard while open, so shortcuts pause until they close.
  const dockOverlayOpen = Boolean(editorState) || setlistOpen || settingsOpen;
  const whenDockFocused = (handler) => (dockOverlayOpen ? undefined : handler);
  useKeyboardShortcuts({
    hasLyrics: hasLyrics && !dockOverlayOpen,
    lyrics,
    lyricsTimestamps,
    selectedLine,
    handleLineSelect,
    handleToggle: handleToggleOutput,
    handleClearOutput,
    handleOutputTabSwitch: whenDockFocused(handleOpenSettings),
    searchQuery,
    clearSearch,
    totalMatches,
    highlightedLineIndex,
    handleOpenSetlist: whenDockFocused(() => setSetlistOpen(true)),
    handleOpenFileDialog: whenDockFocused(() => fileInputRef.current?.click()),
    handleCreateNewSong: whenDockFocused(openCreateEditor),
    handleEditLyrics: whenDockFocused(openEditEditor),
    handleAddToSetlist: whenDockFocused(handleAddCurrentToSetlist),
    handleNavigateSetlistPrevious: whenDockFocused(handleNavigateSetlistPrevious),
    handleNavigateSetlistNext: whenDockFocused(handleNavigateSetlistNext),
    availableOutputIds: allOutputIds,
    skipSectionTitlesOnKeyboard,
  });

  const connectionNotice = canControl ? null : (
    <DockConnectionNotice
      runtime={dockRuntime}
      onReconnect={forceReconnect}
      onSwitchToDockMode={() => switchAppMode('dock')}
    />
  );

  return (
    <div className="flex h-dvh min-h-0 flex-col overflow-hidden bg-gray-900 font-sans text-gray-100">
      <header className="flex shrink-0 items-center gap-1 border-b border-white/8 py-2 pl-3 pr-2">
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-sm font-semibold leading-5">{lyricsFileName || 'No song loaded'}</h1>
          <p className="flex items-center gap-1.5 truncate text-xs text-gray-400">
            <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', canControl ? 'bg-green-500' : 'bg-amber-400')} aria-hidden />
            <span className="truncate">{canControl ? lineStatus : 'Not connected'}</span>
          </p>
        </div>
        <button type="button" onClick={() => setSetlistOpen(true)} className={cn(dockIconButtonClass, 'w-auto min-w-8 gap-1.5 px-2')} title="Setlist" aria-label={`Setlist, ${setlistFiles.length} songs`}>
          <ListMusic className="h-4 w-4" aria-hidden />
          {setlistFiles.length > 0 && <span className="text-xs font-medium tabular-nums">{setlistFiles.length}</span>}
        </button>
        {canControl && dockRuntime?.localAuth && dockRuntime.canSwitchModes && (
          <button type="button" onClick={() => switchAppMode('desktop')} className={dockIconButtonClass} title="Open the desktop app" aria-label="Open the desktop app">
            <ExternalLink className="h-4 w-4" aria-hidden />
          </button>
        )}
      </header>

      {connectionNotice}

      <div className="shrink-0 space-y-2 border-b border-white/8 p-2">
        <div className="flex items-center gap-1">
          <button type="button" onClick={() => fileInputRef.current?.click()} disabled={!canControl} className={cn(dockPrimaryButtonClass, 'min-w-0 flex-1')}>
            <FolderOpen className="h-4 w-4 shrink-0" aria-hidden />
            <span className="truncate">Load song</span>
          </button>
          <button type="button" onClick={openCreateEditor} className={cn(dockIconButtonClass, 'h-9 w-9')} title="New song" aria-label="New song">
            <FilePlus2 className="h-4 w-4" aria-hidden />
          </button>
          <button type="button" onClick={handleAddCurrentToSetlist} disabled={!hasLyrics || !canControl} className={cn(dockIconButtonClass, 'h-9 w-9')} title="Add this song to the setlist" aria-label="Add this song to the setlist">
            <ListPlus className="h-4 w-4" aria-hidden />
          </button>
          <div className="ml-1 flex shrink-0">
            <Switch
              checked={isOutputOn}
              onCheckedChange={handleToggleOutput}
              disabled={!canControl}
              size="medium"
              variant="control"
              aria-label="Show lyrics on the outputs"
              title={isOutputOn ? 'Lyrics are showing. Turn off to hide them.' : 'Lyrics are hidden. Turn on to show them.'}
            />
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {[...allOutputIds, 'stage'].map((outputId) => (
            <DockOutputChip
              key={outputId}
              outputId={outputId}
              disabled={!canControl}
              onOpen={handleOpenSettings}
              onToggle={handleIndividualToggle}
            />
          ))}
        </div>
      </div>
      <input ref={fileInputRef} type="file" accept={getLyricsAcceptAttribute()} className="hidden" onChange={handleMainFileInput} />
      <input ref={setlistInputRef} type="file" accept={getLyricsAcceptAttribute()} multiple className="hidden" onChange={handleSetlistFilesInput} />

      <main className="flex min-h-0 flex-1 flex-col">
        {hasLyrics && (
          <div className="flex shrink-0 items-start gap-0.5 p-2">
            <div className="min-w-0 flex-1">
              <SearchBar
                darkMode
                searchQuery={searchQuery}
                onSearch={handleSearch}
                totalMatches={totalMatches}
                currentMatchIndex={currentMatchIndex}
                onPrev={navigateToPreviousMatch}
                onNext={navigateToNextMatch}
                onClear={clearSearch}
                density="dock"
              />
            </div>
            <button type="button" onClick={openEditEditor} className={dockIconButtonClass} title="Edit song" aria-label="Edit song">
              <PencilLine className="h-4 w-4" aria-hidden />
            </button>
            <QuickParserPopover
              clampGroupSize={clampGroupSize}
              darkMode
              handleReloadWithQuickParser={handleReloadWithQuickParser}
              quickParserLoading={quickParserLoading}
              quickParserOpen={quickParserOpen}
              quickParserSettings={quickParserSettings}
              reloadingWithParser={reloadingWithParser}
              setQuickParserOpen={setQuickParserOpen}
              updateQuickParserSetting={updateQuickParserSetting}
              presentation="sheet"
            />
          </div>
        )}
        <div ref={lyricsContainerRef} className="dock-scrollbar min-h-0 flex-1 overflow-y-auto">
          {hasLyrics ? (
            <LyricsList
              searchQuery={searchQuery}
              highlightedLineIndex={highlightedLineIndex}
              onSelectLine={handleLineSelect}
              density="dock"
            />
          ) : (
            <div className="flex h-full items-center justify-center p-6 text-center text-[13px] leading-5 text-gray-400">
              {setlistFiles.length > 0 ? 'Load a lyrics file or choose a song from the setlist.' : 'Load a lyrics file or write a new song.'}
            </div>
          )}
        </div>
        {hasLyrics && <DockTransport disabled={!canControl} onSelectLine={handleLineSelect} />}
      </main>

      {setlistOpen && (
        <DockSheet
          title="Setlist"
          detail={`${setlistFiles.length} of ${maxSetlistFiles} songs`}
          onClose={() => setSetlistOpen(false)}
          actions={(
            <button type="button" onClick={() => setlistInputRef.current?.click()} disabled={!canControl || isSetlistFull()} className={cn(dockButtonClass, 'h-8 text-xs')}>
              <Plus className="h-3.5 w-3.5" aria-hidden />
              Add
            </button>
          )}
        >
          <DockSetlist
            files={setlistFiles}
            loadedItemId={lyricsSource?.setlistItemId || null}
            isOutputOn={isOutputOn}
            disabled={!canControl}
            onLoad={handleLoadSetlistItem}
            onMove={handleMoveSetlistItem}
            onRemove={emitSetlistRemove}
          />
        </DockSheet>
      )}

      {settingsOpen && (
        <DockSheet
          title={activeOutput === 'stage' ? 'Stage' : formatOutputLabel(activeOutput)}
          onClose={() => setSettingsOpen(false)}
          bodyClassName={canControl ? undefined : 'p-0'}
        >
          {canControl ? <OutputSettingsPanel key={activeOutput} outputKey={activeOutput} compact /> : connectionNotice}
        </DockSheet>
      )}

      {editorState && (
        <DockSongEditor
          canControl={canControl}
          initialContent={editorState.content}
          initialTitle={editorState.title}
          mode={editorState.mode}
          onClose={() => setEditorState(null)}
          onLoadSong={handleLoadEditedSong}
          saveDockSong={saveDockSong}
          showToast={showToast}
        />
      )}
    </div>
  );
}
