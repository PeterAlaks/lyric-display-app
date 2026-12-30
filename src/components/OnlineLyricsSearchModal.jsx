import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ExternalLink, Globe2, HelpCircle, Library, Search, Wifi, WifiOff, X } from 'lucide-react';
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import useToast from '../hooks/useToast';
import OnlineLyricsWelcomeSplash from './OnlineLyricsWelcomeSplash';
import useNetworkStatus from '../hooks/OnlineLyricsSearchModal/useNetworkStatus';
import useLyricsProviderKeys from '../hooks/OnlineLyricsSearchModal/useLyricsProviderKeys';
import { FullResultsList, SuggestionsList } from './OnlineLyricsSearchModal/LyricsSearchResults';
import ProviderAdvancedPanel from './OnlineLyricsSearchModal/ProviderAdvancedPanel';
import { classifyError } from '../utils/errorClassification';
import { useKeyboardShortcuts } from '../hooks/OnlineLyricsSearchModal/useKeyboardShortcuts';
import { REQUEST_MODAL_CLOSE_EVENT } from '@/constants/modalEvents';
import { SlidingTabIndicator } from '@/components/ui/sliding-tab-indicator';
import { readPersistentStorageItem, writePersistentStorageItem } from '../utils/persistentStorage';
import { t } from '../lib/i18n';

const DEFAULT_TAB = 'libraries';
const NO_PROGRESS = { pending: [], failed: [] };
const SUGGESTION_DELAY_MS = 500;
const MIN_SUGGESTION_LENGTH = 2;
const animationDuration = 220;

const isElectronBridgeAvailable = () => typeof window !== 'undefined' && !!window?.electronAPI?.lyrics;

const OnlineLyricsSearchModal = ({ isOpen, onClose, darkMode, onImportLyrics }) => {
  const [visible, setVisible] = useState(false);
  const [exiting, setExiting] = useState(false);
  const [entering, setEntering] = useState(false);
  const [activeTab, setActiveTab] = useState(DEFAULT_TAB);
  const [query, setQuery] = useState('');
  const [suggestionResults, setSuggestionResults] = useState([]);
  const [fullResults, setFullResults] = useState([]);
  const [lowQualityResults, setLowQualityResults] = useState([]);
  const [showingLowQuality, setShowingLowQuality] = useState(false);
  const [providerStatuses, setProviderStatuses] = useState([]);
  const [searchProgress, setSearchProgress] = useState(NO_PROGRESS);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const [loadingFullResults, setLoadingFullResults] = useState(false);
  const [selectionLoadingId, setSelectionLoadingId] = useState(null);
  const [showFullResults, setShowFullResults] = useState(false);
  const [isSearchFocused, setIsSearchFocused] = useState(false);
  const [showWelcomeSplash, setShowWelcomeSplash] = useState(false);
  const [lastError, setLastError] = useState(null);
  const [advancedExpanded, setAdvancedExpanded] = useState(false);
  const isOnline = useNetworkStatus();

  const { showToast } = useToast();
  const fullSearchRequestRef = useRef(0);
  const selectionRequestRef = useRef(0);
  const searchInputRef = useRef(null);
  const hasElectronBridge = useMemo(() => isElectronBridgeAvailable(), []);
  const activeFullSearchRequestIdRef = useRef(null);
  const wasOnlineRef = useRef(isOnline);
  const hasCheckedWelcome = useRef(false);
  const {
    handleDeleteKey,
    handleSaveKey,
    keyEditor,
    keyInputValue,
    openKeyEditor,
    providerDefinitions,
    resetKeyEditor,
    savingKey,
    setKeyInputValue,
  } = useLyricsProviderKeys({ hasElectronBridge, isOpen, showToast });

  const cancelLyricsSearch = useCallback((requestId) => {
    if (!requestId || !window?.electronAPI?.lyrics?.cancelSearch) return;
    window.electronAPI.lyrics.cancelSearch(requestId).catch((error) => {
      console.warn('Failed to cancel lyrics search:', error);
    });
  }, []);

  const cancelFullSearch = useCallback(() => {
    fullSearchRequestRef.current += 1;
    cancelLyricsSearch(activeFullSearchRequestIdRef.current);
    activeFullSearchRequestIdRef.current = null;
    setLoadingFullResults(false);
  }, [cancelLyricsSearch]);

  // Lyrics that arrive after the user has moved on must not replace the song on screen.
  const cancelSelection = useCallback(() => {
    selectionRequestRef.current += 1;
    setSelectionLoadingId(null);
  }, []);

  useEffect(() => {
    if (!isOpen) {
      cancelFullSearch();
      cancelSelection();
    }
  }, [cancelFullSearch, cancelSelection, isOpen]);

  useEffect(() => {
    if (!isOpen || !visible || hasCheckedWelcome.current) return;

    const timer = setTimeout(() => {
      try {
        const hasSeenWelcome = readPersistentStorageItem('lyricdisplay_hideWelcomeSplash');
        if (!hasSeenWelcome) {
          setShowWelcomeSplash(true);
          writePersistentStorageItem('lyricdisplay_hideWelcomeSplash', 'true');
        }
        hasCheckedWelcome.current = true;
      } catch (error) {
        console.warn('Failed to check welcome splash preference:', error);
      }
    }, 100);

    return () => clearTimeout(timer);
  }, [isOpen, visible]);

  useEffect(() => {
    if (!isOpen && !visible) {
      hasCheckedWelcome.current = false;
    }
  }, [isOpen, visible]);

  useEffect(() => {
    const cameBackOnline = isOnline && !wasOnlineRef.current;
    wasOnlineRef.current = isOnline;
    if (!isOpen || !cameBackOnline) return;
    setLastError(null);
    showToast({
      title: 'Connection restored',
      message: 'You can search every library again.',
      variant: 'success',
    });
  }, [isOnline, isOpen, showToast]);

  useEffect(() => {
    if (!isOpen || !visible) return;
    try {
      const saved = readPersistentStorageItem('lyricdisplay_advancedExpanded');
      if (saved !== null) {
        setAdvancedExpanded(saved === 'true');
      }
    } catch (err) {
      console.warn('Failed to load advanced section state:', err);
    }
  }, [isOpen, visible]);

  useLayoutEffect(() => {
    if (isOpen) {
      setVisible(true);
      setExiting(false);
      setEntering(true);
      const raf = requestAnimationFrame(() => setEntering(false));
      return () => cancelAnimationFrame(raf);
    }
    setEntering(false);
    setExiting(true);
    const timeout = setTimeout(() => {
      setExiting(false);
      setVisible(false);
    }, animationDuration);
    return () => clearTimeout(timeout);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen && !visible) {
      setQuery('');
      setSuggestionResults([]);
      setProviderStatuses([]);
      setSearchProgress(NO_PROGRESS);
      setFullResults([]);
      setLowQualityResults([]);
      setShowingLowQuality(false);
      setShowFullResults(false);
      setIsSearchFocused(false);
      setActiveTab(DEFAULT_TAB);
      setLastError(null);
      resetKeyEditor();
    }
  }, [isOpen, resetKeyEditor, visible]);

  const handleCloseModal = useCallback(() => {
    cancelFullSearch();
    cancelSelection();
    onClose?.();
  }, [cancelFullSearch, cancelSelection, onClose]);

  const showProviderProgress = useCallback((statuses = []) => {
    const answered = new Set(statuses.map((provider) => provider.id));
    setSearchProgress({
      pending: providerDefinitions.filter((provider) => !answered.has(provider.id)).map((provider) => provider.displayName),
      failed: statuses.filter((provider) => provider.errors?.length > 0).map((provider) => provider.displayName),
    });
    if (statuses.length > 0) setProviderStatuses(statuses);
  }, [providerDefinitions]);

  const trimmedQuery = query.trim();
  const canSuggest = isOpen && activeTab === 'libraries' && hasElectronBridge && isSearchFocused
    && !showFullResults && trimmedQuery.length >= MIN_SUGGESTION_LENGTH;

  useEffect(() => {
    if (!canSuggest) {
      setSuggestionResults([]);
      return undefined;
    }

    const searchRequestId = `suggestions-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    let isCurrent = true;
    let started = false;
    let unsubscribe = null;
    setLoadingSuggestions(true);

    const showResponse = (response) => {
      setSuggestionResults(response.results || []);
      showProviderProgress(response.meta?.providers);
    };

    const timer = setTimeout(async () => {
      started = true;
      showProviderProgress();
      unsubscribe = window.electronAPI.lyrics.onPartialResults((partialPayload) => {
        if (isCurrent && partialPayload?.requestId === searchRequestId) showResponse(partialPayload);
      });

      try {
        const response = await window.electronAPI.lyrics.search({
          query: trimmedQuery,
          limit: 10,
          mode: 'suggestions',
          requestId: searchRequestId,
        });
        if (!isCurrent || response?.cancelled) return;
        if (!response?.success) throw new Error(response?.error || 'Suggestions are unavailable.');
        showResponse(response);
      } catch (error) {
        if (!isCurrent) return;
        console.warn('Failed to load lyrics suggestions:', error);
        setSuggestionResults([]);
        setSearchProgress({ pending: [], failed: [t('Lyrics search')] });
      } finally {
        unsubscribe?.();
        if (isCurrent) setLoadingSuggestions(false);
      }
    }, SUGGESTION_DELAY_MS);

    return () => {
      isCurrent = false;
      clearTimeout(timer);
      unsubscribe?.();
      if (started) cancelLyricsSearch(searchRequestId);
      setLoadingSuggestions(false);
    };
  }, [canSuggest, cancelLyricsSearch, showProviderProgress, trimmedQuery]);

  const providerMap = useMemo(() => {
    const map = new Map();
    providerDefinitions.forEach((provider) => map.set(provider.id, provider));
    return map;
  }, [providerDefinitions]);

  const handleGoogleSearch = () => {
    if (!trimmedQuery) return;
    const normalizedQuery = query.toLowerCase().includes('lyrics') ? query : `${query} lyrics`;
    const url = `https://www.google.com/search?q=${encodeURIComponent(normalizedQuery)}`;
    if (window?.electronAPI?.openInAppBrowser) {
      window.electronAPI.openInAppBrowser(url, { darkMode });
    } else {
      window.open(url, '_blank', 'noopener');
    }
    handleCloseModal();
  };

  const combinedFullResults = useMemo(
    () => (showingLowQuality ? [...fullResults, ...lowQualityResults] : fullResults),
    [fullResults, lowQualityResults, showingLowQuality]
  );

  // Buttons that disable or disappear when pressed would drop focus to the page behind the modal,
  // where keys control the live output.
  const focusSearchInput = () => searchInputRef.current?.focus({ preventScroll: true });

  const performFullSearch = async () => {
    if (!trimmedQuery || !hasElectronBridge) return;
    focusSearchInput();
    cancelFullSearch();
    cancelSelection();
    const requestSequence = fullSearchRequestRef.current;
    const searchRequestId = `full-${requestSequence}-${Date.now()}`;
    activeFullSearchRequestIdRef.current = searchRequestId;
    setFullResults([]);
    setLowQualityResults([]);
    setShowingLowQuality(false);
    setLastError(null);
    setLoadingFullResults(true);
    setShowFullResults(true);
    showProviderProgress();

    const showResponse = (response) => {
      setFullResults(response.results || []);
      setLowQualityResults(response.meta?.search?.lowQualityResults || []);
      showProviderProgress(response.meta?.providers);
    };

    let cleanup = null;
    try {
      cleanup = window.electronAPI.lyrics.onPartialResults((partialPayload) => {
        if (partialPayload?.requestId !== searchRequestId || requestSequence !== fullSearchRequestRef.current) return;
        showResponse(partialPayload);
      });

      const response = await window.electronAPI.lyrics.search({
        query: trimmedQuery,
        limit: 25,
        mode: 'full',
        requestId: searchRequestId,
      });

      if (requestSequence !== fullSearchRequestRef.current) return;
      if (response?.cancelled) return;
      setLoadingFullResults(false);

      if (!response?.success) throw new Error(response?.error || 'The search could not be completed.');
      showResponse(response);
    } catch (error) {
      if (requestSequence !== fullSearchRequestRef.current) return;
      setLoadingFullResults(false);
      setFullResults([]);
      setLowQualityResults([]);
      setSearchProgress(NO_PROGRESS);
      const classified = classifyError(error);
      setLastError({ ...classified, context: 'fullSearch' });
      showToast({
        title: classified.title,
        message: classified.message,
        variant: classified.type === 'not_found' ? 'warning' : 'error',
      });
    } finally {
      if (cleanup) cleanup();
      if (activeFullSearchRequestIdRef.current === searchRequestId) {
        activeFullSearchRequestIdRef.current = null;
      }
    }
  };

  const handleSelectResult = async (item) => {
    if (!item?.provider || !hasElectronBridge || selectionLoadingId === item.id) return;
    selectionRequestRef.current += 1;
    const requestSequence = selectionRequestRef.current;
    const isCurrent = () => requestSequence === selectionRequestRef.current;
    setSelectionLoadingId(item.id);
    try {
      const response = await window.electronAPI.lyrics.fetch({ providerId: item.provider, payload: item.payload });
      if (!isCurrent()) return;
      if (!response?.success || !response?.lyric) {
        throw new Error(response?.error || 'Provider did not return lyrics.');
      }

      const imported = await (onImportLyrics
        ? onImportLyrics({
          providerId: item.provider,
          providerName: providerMap.get(item.provider)?.displayName || item.provider,
          lyric: response.lyric,
        })
        : true);

      if (imported && isCurrent()) handleCloseModal();
    } catch (error) {
      if (!isCurrent()) return;
      console.error('Failed to load lyrics selection:', error);
      const classified = classifyError(error);
      showToast({
        title: classified.title,
        message: classified.message,
        variant: classified.type === 'not_found' ? 'warning' : 'error',
      });
    } finally {
      if (isCurrent()) setSelectionLoadingId(null);
    }
  };

  const handleShowLowQuality = () => {
    setShowingLowQuality(true);
    focusSearchInput();
  };

  const {
    selectionIndex,
    setSelectionIndex,
    selectWithPointer,
    suggestionListRef,
    fullResultsRef,
  } = useKeyboardShortcuts({
    isOpen: isOpen && visible && !showWelcomeSplash,
    activeTab,
    showFullResults,
    suggestionResults,
    fullResults: combinedFullResults,
    searchInputRef,
    onSelectResult: handleSelectResult,
    onPerformFullSearch: performFullSearch,
    onGoogleSearch: handleGoogleSearch,
  });

  useEffect(() => {
    if (!isOpen || !visible) return undefined;

    const registerCloseCandidate = (event) => {
      const detail = event?.detail;
      if (!detail || !Array.isArray(detail.candidates)) return;
      detail.candidates.push({
        priority: 50,
        close: () => handleCloseModal(),
      });
    };

    window.addEventListener(REQUEST_MODAL_CLOSE_EVENT, registerCloseCandidate);
    return () => window.removeEventListener(REQUEST_MODAL_CLOSE_EVENT, registerCloseCandidate);
  }, [handleCloseModal, isOpen, visible]);

  if (!visible) return null;

  const isLibrariesMode = activeTab === 'libraries';
  const sourceModeClasses = (mode) => [
    'tab-switcher-item-squircle relative z-10 inline-flex h-9 items-center justify-center gap-2 rounded-xl px-3 text-sm font-medium transition-colors',
    activeTab === mode
      ? (darkMode ? 'text-gray-900' : 'text-white')
      : (darkMode ? 'text-gray-300' : 'text-gray-600 hover:bg-gray-100'),
  ].join(' ');
  const inputClasses = darkMode
    ? 'h-10 rounded-full border-gray-700/70 bg-gray-800/90 pl-10 pr-10 text-[13px] text-white placeholder:text-gray-500 focus-visible:border-blue-500/50 focus-visible:ring-blue-500/20'
    : 'h-10 rounded-full border-gray-200 bg-white pl-10 pr-10 text-[13px] text-gray-900 placeholder:text-gray-400 focus-visible:border-blue-500/40 focus-visible:ring-blue-500/15';
  const searchIconClass = darkMode ? 'text-gray-500' : 'text-gray-400';
  const clearSearchButtonClass = darkMode
    ? 'text-gray-400 hover:bg-blue-500/10 hover:text-blue-300 focus-visible:bg-blue-500/10 focus-visible:text-blue-300'
    : 'text-gray-500 hover:bg-blue-50 hover:text-blue-600 focus-visible:bg-blue-50 focus-visible:text-blue-600';
  const changeQuery = (nextQuery) => {
    cancelFullSearch();
    cancelSelection();
    setQuery(nextQuery);
    setShowFullResults(false);
    setFullResults([]);
    setLowQualityResults([]);
    setShowingLowQuality(false);
    setSelectionIndex(-1);
    setLastError(null);
  };
  const clearSearch = () => {
    changeQuery('');
    focusSearchInput();
  };
  const handlePrimarySearch = () => {
    if (isLibrariesMode) {
      performFullSearch();
    } else {
      handleGoogleSearch();
    }
  };
  const setSearchMode = (mode) => {
    setActiveTab(mode);
    setSelectionIndex(-1);
    focusSearchInput();
  };
  const primarySearchDisabled = !trimmedQuery
    || (isLibrariesMode && (!hasElectronBridge || loadingFullResults));

  const modalClasses = [
    'rounded-xl border shadow-2xl w-[94vw] max-w-[clamp(64rem,56vw,74rem)] mx-4',
    'flex max-h-[calc(100vh-2rem)] h-[clamp(38rem,84vh,62rem)] flex-col overflow-hidden sm:min-h-155',
    darkMode ? 'bg-gray-900 text-gray-50 border-white/10' : 'bg-white text-gray-900 border-black/10',
    'transition-all duration-200 ease-out',
    (exiting || entering) ? 'opacity-0 scale-[0.97]' : 'opacity-100 scale-100',
  ].join(' ');

  const topMenuHeight = typeof document !== 'undefined'
    ? (getComputedStyle(document.body).getPropertyValue('--top-menu-height')?.trim() || '0px')
    : '0px';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center outline-none"
      style={{ top: topMenuHeight }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="online-lyrics-search-title"
      data-modal-root="true"
      tabIndex={-1}
    >
      <div
        className={`absolute inset-0 bg-black/40 transition-opacity duration-200 ${(exiting || entering) ? 'opacity-0' : 'opacity-100'}`}
        onClick={handleCloseModal}
      />
      <div className={modalClasses}>
        <div className={`flex items-center justify-between border-b px-6 py-4 ${darkMode ? 'border-white/[0.07]' : 'border-black/[0.07]'}`}>
          <div className="min-w-0">
            <h2 id="online-lyrics-search-title" className={`truncate text-base font-semibold leading-6 ${darkMode ? 'text-white' : 'text-gray-900'}`}>Online Lyrics Search</h2>
            <div className={`mt-1 flex items-center gap-2 text-xs ${darkMode ? 'text-gray-400' : 'text-gray-500'}`}>
              {isOnline ? <Wifi className="h-3.5 w-3.5 text-green-500" /> : <WifiOff className="h-3.5 w-3.5 text-red-500" />}
              <span>{isOnline ? 'Online' : 'Offline'}</span>
              {hasElectronBridge && <span className={darkMode ? 'text-gray-600' : 'text-gray-300'}>|</span>}
              {hasElectronBridge && <span>{providerDefinitions.length} providers</span>}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Tooltip content="Open help">
              <button
                onClick={() => setShowWelcomeSplash(true)}
                className={`rounded-md p-2 transition-colors ${darkMode ? 'text-gray-400 hover:bg-gray-800 hover:text-gray-200' : 'text-gray-500 hover:bg-gray-100 hover:text-gray-700'}`}
                aria-label="Open help"
              >
                <HelpCircle className="h-5 w-5" />
              </button>
            </Tooltip>
            <Tooltip content="Close">
              <button
                onClick={handleCloseModal}
                className={`rounded-md p-2 transition-colors ${darkMode ? 'text-gray-400 hover:bg-gray-800 hover:text-gray-200' : 'text-gray-500 hover:bg-gray-100 hover:text-gray-700'}`}
                aria-label="Close"
              >
                <X className="h-5 w-5" />
              </button>
            </Tooltip>
          </div>
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[minmax(0,1fr)_18rem]">
          <section className={`flex min-h-0 flex-col ${darkMode ? 'bg-gray-900' : 'bg-white'}`}>
            <div className={`border-b p-4 ${darkMode ? 'border-slate-800/60 bg-gray-900' : 'border-slate-200/70 bg-white'}`}>
              <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
                <div
                  className={`tab-switcher-squircle relative isolate inline-flex w-fit rounded-2xl p-1 ${darkMode ? 'bg-gray-800' : 'bg-gray-100'}`}
                  role="tablist"
                  aria-label="Lyrics source"
                >
                  <SlidingTabIndicator className={darkMode ? 'bg-gray-100 shadow-sm' : 'bg-gray-900 shadow-sm'} />
                  <button type="button" role="tab" aria-selected={activeTab === 'libraries'} onClick={() => setSearchMode('libraries')} className={sourceModeClasses('libraries')}>
                    <Library className="h-4 w-4" />
                    Libraries
                  </button>
                  <button type="button" role="tab" aria-selected={activeTab === 'google'} onClick={() => setSearchMode('google')} className={sourceModeClasses('google')}>
                    <Globe2 className="h-4 w-4" />
                    Web
                  </button>
                </div>
                <div className="flex min-w-0 flex-1 gap-2">
                  <div className="relative min-w-0 flex-1">
                    <Search className={`absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 ${searchIconClass}`} />
                    <Input
                      type="text"
                      value={query}
                      ref={searchInputRef}
                      onChange={(event) => {
                        setIsSearchFocused(true);
                        changeQuery(event.target.value);
                      }}
                      onFocus={() => setIsSearchFocused(true)}
                      onBlur={() => setIsSearchFocused(false)}
                      autoFocus
                      placeholder={isLibrariesMode ? 'Song title, artist, hymn' : 'Song title and artist'}
                      className={inputClasses}
                    />
                    {query && (
                      <button
                        type="button"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={clearSearch}
                        className={`absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 transition-all ${clearSearchButtonClass}`}
                        aria-label="Clear search"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                    {canSuggest && (
                      <SuggestionsList
                        darkMode={darkMode}
                        failedProviders={searchProgress.failed}
                        handleSelectResult={handleSelectResult}
                        isSearchFocused={isSearchFocused}
                        items={suggestionResults}
                        loading={loadingSuggestions}
                        pendingProviders={searchProgress.pending}
                        popover
                        providerMap={providerMap}
                        selectionIndex={selectionIndex}
                        selectionLoadingId={selectionLoadingId}
                        selectWithPointer={selectWithPointer}
                        setSelectionIndex={setSelectionIndex}
                        showFullResults={showFullResults}
                        suggestionListRef={suggestionListRef}
                      />
                    )}
                  </div>
                  <Button
                    onClick={handlePrimarySearch}
                    disabled={primarySearchDisabled}
                    className="h-10 w-24 shrink-0 justify-center rounded-full"
                  >
                    {isLibrariesMode ? <Search className="h-4 w-4" /> : <ExternalLink className="h-4 w-4" />}
                    {isLibrariesMode ? 'Search' : 'Open'}
                  </Button>
                </div>
              </div>
            </div>

            <div
              className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5"
              style={{ scrollbarGutter: 'stable' }}
            >
              {isLibrariesMode && hasElectronBridge && !isOnline && (
                <div className={`mb-3 rounded-md border px-4 py-3 ${darkMode ? 'border-yellow-500/30 bg-yellow-500/10' : 'border-yellow-200 bg-yellow-50'}`}>
                  <div className="flex items-start gap-3">
                    <AlertTriangle className={`mt-0.5 h-4 w-4 shrink-0 ${darkMode ? 'text-yellow-400' : 'text-yellow-600'}`} />
                    <div>
                      <p className={`text-sm font-semibold ${darkMode ? 'text-yellow-300' : 'text-yellow-900'}`}>No internet connection</p>
                      <p className={`mt-1 text-xs ${darkMode ? 'text-yellow-400/80' : 'text-yellow-700'}`}>You can still search the hymns in Open Hymnal.</p>
                    </div>
                  </div>
                </div>
              )}

              {isLibrariesMode && !hasElectronBridge && (
                <div className={`rounded-md border px-4 py-6 text-center ${darkMode ? 'border-gray-700 bg-gray-800 text-gray-300' : 'border-gray-200 bg-gray-50 text-gray-600'}`}>
                  <p className="text-sm">Online libraries require the desktop app.</p>
                </div>
              )}

              {!isLibrariesMode && (
                <div className={`rounded-md border p-6 ${darkMode ? 'border-gray-700 bg-gray-800/60' : 'border-gray-200 bg-gray-50'}`}>
                  <div className="flex flex-col items-center justify-center gap-4 text-center">
                    <img
                      src="https://www.google.com/images/branding/googlelogo/2x/googlelogo_color_272x92dp.png"
                      alt="Google"
                      className="h-auto w-32"
                    />
                    <Button onClick={handleGoogleSearch} disabled={!query.trim()} className="h-10">
                      <ExternalLink className="h-4 w-4" />
                      Open Google Results
                    </Button>
                  </div>
                </div>
              )}

              {isLibrariesMode && hasElectronBridge && showFullResults && (
                <FullResultsList
                  darkMode={darkMode}
                  failedProviders={searchProgress.failed}
                  fullResultsRef={fullResultsRef}
                  handleSelectResult={handleSelectResult}
                  handleShowLowQuality={handleShowLowQuality}
                  items={combinedFullResults}
                  lastError={lastError}
                  loadingFullResults={loadingFullResults}
                  lowQualityResults={lowQualityResults}
                  pendingProviders={searchProgress.pending}
                  performFullSearch={performFullSearch}
                  providerMap={providerMap}
                  selectionIndex={selectionIndex}
                  selectionLoadingId={selectionLoadingId}
                  selectWithPointer={selectWithPointer}
                  setSelectionIndex={setSelectionIndex}
                  showFullResults={showFullResults}
                  showingLowQuality={showingLowQuality}
                />
              )}
            </div>
          </section>

          <aside
            className={`min-h-0 overflow-y-auto border-t p-4 md:border-l md:border-t-0 ${darkMode ? 'border-slate-800/60 bg-gray-950/60' : 'border-slate-200/70 bg-gray-50'}`}
            style={{ scrollbarGutter: 'stable' }}
          >
            <ProviderAdvancedPanel
              advancedExpanded={advancedExpanded}
              compact
              darkMode={darkMode}
              handleDeleteKey={handleDeleteKey}
              handleSaveKey={handleSaveKey}
              keyEditor={keyEditor}
              keyInputValue={keyInputValue}
              openKeyEditor={openKeyEditor}
              providerDefinitions={providerDefinitions}
              providerStatuses={providerStatuses}
              resetKeyEditor={resetKeyEditor}
              savingKey={savingKey}
              setAdvancedExpanded={setAdvancedExpanded}
              setKeyInputValue={setKeyInputValue}
            />
          </aside>
        </div>
      </div>

      <OnlineLyricsWelcomeSplash
        isOpen={showWelcomeSplash}
        onClose={() => {
          setShowWelcomeSplash(false);
          focusSearchInput();
        }}
        darkMode={darkMode}
      />
    </div>
  );
};

export default OnlineLyricsSearchModal;
