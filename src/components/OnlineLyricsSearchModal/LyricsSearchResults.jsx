import { BookOpen, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { getFormattingLocale } from '../../lib/i18n';

const VERSION_LABELS = {
  live: 'Live',
  acoustic: 'Acoustic',
  remix: 'Remix',
  instrumental: 'Instrumental',
  radio_edit: 'Radio edit',
  cover: 'Cover',
  demo: 'Demo',
  remastered: 'Remastered',
  extended: 'Extended',
};

const nameList = new Intl.ListFormat(getFormattingLocale() || 'en', { style: 'long', type: 'conjunction' });

const formatDuration = (duration) => {
  const numeric = Number(duration);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  const minutes = Math.floor(numeric / 60);
  const seconds = Math.round(numeric % 60);
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
};

const getResultBadges = (item) => {
  const badges = (item?.versions || [])
    .filter((version) => VERSION_LABELS[version])
    .map((version) => ({ key: version, label: VERSION_LABELS[version] }));

  if (item?.metadata?.hasSyncedLyrics) {
    badges.push({ key: 'synced', label: 'Synced' });
  }

  const duration = formatDuration(item?.metadata?.duration ?? item?.payload?.duration);
  if (duration) {
    badges.push({ key: 'duration', label: duration });
  }

  if (item?.album) {
    badges.push({ key: 'album', label: item.album });
  }

  return badges.slice(0, 5);
};

const ResultBadges = ({ darkMode, item }) => {
  const badges = getResultBadges(item);
  if (!badges.length) return null;

  return (
    <div className="mt-1.5 flex min-w-0 flex-wrap gap-1.5">
      {badges.map((badge) => (
        <span
          key={badge.key}
          className={`max-w-52 truncate text-xs font-medium ${darkMode ? 'text-gray-500' : 'text-gray-500'}`}
          title={badge.label}
        >
          {badge.label}
        </span>
      ))}
    </div>
  );
};

const SearchingLabel = ({ pendingProviders }) => (
  <>
    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
    <span>Searching {pendingProviders.length > 0 ? nameList.format(pendingProviders) : 'libraries'}...</span>
  </>
);

export const SuggestionsList = ({
  darkMode,
  failedProviders,
  handleSelectResult,
  isSearchFocused,
  items,
  loading,
  pendingProviders,
  popover = false,
  providerMap,
  selectionIndex,
  selectionLoadingId,
  selectWithPointer,
  setSelectionIndex,
  showFullResults,
  suggestionListRef,
}) => {
  if (!isSearchFocused) return null;

  const containerClassName = popover
    ? `absolute left-0 right-0 top-[calc(100%+0.5rem)] z-30 rounded-xl border shadow-2xl backdrop-blur-md ${darkMode ? 'border-gray-800 bg-gray-900/92 ring-1 ring-black/40' : 'border-gray-200 bg-white/92 ring-1 ring-black/5'}`
    : `mt-3 rounded-xl border ${darkMode ? 'border-gray-800 bg-gray-900/60' : 'border-gray-200 bg-white'}`;

  if (!items?.length) {
    return (
      <div className={containerClassName}>
        <p role="status" className={`flex items-center gap-2 p-4 text-sm ${darkMode ? 'text-gray-300' : 'text-gray-600'}`}>
          {loading && <SearchingLabel pendingProviders={pendingProviders} />}
          {!loading && failedProviders.length > 0 && `${nameList.format(failedProviders)} didn't respond. Press Enter to try again.`}
          {!loading && failedProviders.length === 0 && 'No matches found.'}
        </p>
      </div>
    );
  }

  return (
    <div
      ref={suggestionListRef}
      onMouseLeave={() => setSelectionIndex(-1)}
      className={`${containerClassName} max-h-64 overflow-y-auto ${popover ? (darkMode ? 'bg-[linear-gradient(135deg,rgba(255,255,255,0.025)_0,rgba(255,255,255,0)_36%)]' : 'bg-[linear-gradient(135deg,rgba(15,23,42,0.025)_0,rgba(15,23,42,0)_36%)]') : ''}`}
    >
      {items.map((item, index) => {
        const providerName = providerMap.get(item.provider)?.displayName || item.provider;
        const isLoading = selectionLoadingId === item.id;
        const isSelected = selectionIndex === index && !showFullResults;
        return (
          <button
            data-result-row
            key={item.id}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => handleSelectResult(item)}
            aria-busy={isLoading || undefined}
            className={`flex w-full items-center justify-between gap-3 border-b px-4 py-3 text-left transition last:border-b-0 ${darkMode
              ? `${isSelected ? 'bg-blue-500/10 text-blue-100' : 'border-gray-800'} hover:bg-blue-500/5`
              : `${isSelected ? 'bg-blue-50/80 text-blue-950' : 'border-gray-100'} hover:bg-blue-50/50`
              }`}
            aria-selected={isSelected}
            onMouseMove={() => selectWithPointer(index)}
            onFocus={() => setSelectionIndex(index)}
          >
            <div className="min-w-0">
              <p className={`truncate text-sm font-medium ${darkMode ? 'text-gray-100' : 'text-gray-900'}`}>{item.title}</p>
              <p className={`truncate text-xs ${darkMode ? 'text-gray-400' : 'text-gray-500'}`}>{item.artist || 'Unknown artist'}</p>
              <ResultBadges darkMode={darkMode} item={item} />
            </div>
            <div className="flex items-center gap-3">
              <span className={`whitespace-nowrap uppercase tracking-wide ${popover ? 'text-[11px]' : 'text-xs'} ${darkMode ? 'text-gray-400' : 'text-gray-500'}`}>
                {providerName}
              </span>
              {isLoading && <Loader2 className="w-4 h-4 animate-spin text-primary" />}
            </div>
          </button>
        );
      })}
      {loading && (
        <p role="status" className={`flex items-center gap-2 border-t px-4 py-2.5 text-xs ${darkMode ? 'border-gray-800 text-gray-400' : 'border-gray-100 text-gray-500'}`}>
          <SearchingLabel pendingProviders={pendingProviders} />
        </p>
      )}
    </div>
  );
};

export const FullResultsList = ({
  darkMode,
  failedProviders,
  fullResultsRef,
  handleSelectResult,
  handleShowLowQuality,
  items,
  lastError,
  loadingFullResults,
  lowQualityResults,
  pendingProviders,
  performFullSearch,
  providerMap,
  selectionIndex,
  selectionLoadingId,
  selectWithPointer,
  setSelectionIndex,
  showFullResults,
  showingLowQuality,
}) => {
  if (loadingFullResults && !items?.length) {
    return (
      <div className="mt-6 flex min-h-32 items-center justify-center">
        <div role="status" className="flex items-center gap-2 text-sm text-gray-500">
          <SearchingLabel pendingProviders={pendingProviders} />
        </div>
      </div>
    );
  }

  if (!items?.length) {
    const searchFailed = failedProviders.length > 0 || (lastError?.context === 'fullSearch' && lastError.retryable);
    return (
      <div className="mt-6">
        <div className="flex flex-col items-center justify-center gap-3 py-8 text-center">
          <BookOpen className={`w-6 h-6 ${darkMode ? 'text-gray-400' : 'text-gray-500'}`} />
          <div>
            <p role="status" className={`text-sm ${darkMode ? 'text-gray-200' : 'text-gray-600'}`}>
              {!searchFailed && 'No matches found. Try a different title or artist.'}
              {searchFailed && (failedProviders.length > 0
                ? `Nothing found yet, and ${nameList.format(failedProviders)} didn't respond.`
                : lastError.message)}
            </p>
            {searchFailed && (
              <Button
                size="sm"
                variant="outline"
                onClick={performFullSearch}
                className="mt-3"
              >
                Retry Search
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={fullResultsRef}
      className="overflow-y-auto"
      onMouseLeave={() => setSelectionIndex(-1)}
    >
      <p role="status" className="flex min-h-5 items-center gap-2 px-1 text-xs text-gray-500 sm:px-2">
        {loadingFullResults && <SearchingLabel pendingProviders={pendingProviders} />}
        {!loadingFullResults && failedProviders.length === 0 && `${items.length} result${items.length === 1 ? '' : 's'}`}
        {!loadingFullResults && failedProviders.length > 0 && (
          <>
            <span>{nameList.format(failedProviders)} didn&apos;t respond, so some songs may be missing.</span>
            <button
              type="button"
              onClick={performFullSearch}
              className={`shrink-0 underline underline-offset-4 ${darkMode ? 'text-blue-300 hover:text-blue-200' : 'text-blue-700 hover:text-blue-900'}`}
            >
              Retry
            </button>
          </>
        )}
      </p>
      {items.map((item, index) => {
        const provider = providerMap.get(item.provider);
        const providerName = provider?.displayName || item.provider;
        const isLoading = selectionLoadingId === item.id;
        const isSelected = selectionIndex === index && showFullResults;
        return (
          <button
            data-result-row
            key={item.id}
            onClick={() => handleSelectResult(item)}
            aria-busy={isLoading || undefined}
            className={`w-full border-b px-1 py-4 text-left transition last:border-b-0 sm:px-2 ${darkMode
              ? `${isSelected ? 'border-gray-800 bg-blue-500/10' : 'border-gray-800'} hover:bg-blue-500/5`
              : `${isSelected ? 'border-gray-100 bg-blue-50/80' : 'border-gray-100'} hover:bg-blue-50/50`
              }`}
            aria-selected={isSelected}
            onMouseMove={() => selectWithPointer(index)}
            onFocus={() => setSelectionIndex(index)}
          >
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0 space-y-1">
                <p className={`truncate text-sm font-semibold ${darkMode ? 'text-gray-100' : 'text-gray-900'}`}>{item.title}</p>
                <p className={`truncate text-xs ${darkMode ? 'text-gray-400' : 'text-gray-600'}`}>{item.artist || 'Unknown artist'}</p>
                <ResultBadges darkMode={darkMode} item={item} />
                {item.snippet && (
                  <p className={`line-clamp-2 text-xs ${darkMode ? 'text-gray-500' : 'text-gray-500'}`}>
                    {item.snippet}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-3">
                <span className={`text-xs font-medium uppercase tracking-wide ${darkMode ? 'text-gray-500' : 'text-gray-500'}`}>
                  {providerName}
                </span>
                {isLoading && <Loader2 className="w-4 h-4 animate-spin text-primary" />}
              </div>
            </div>
          </button>
        );
      })}
      {lowQualityResults.length > 0 && !showingLowQuality && (
        <div className={`w-full border-t px-1 py-3 sm:px-2 ${darkMode ? 'border-gray-800' : 'border-gray-100'}`}>
          <button
            onClick={handleShowLowQuality}
            disabled={loadingFullResults}
            className={`text-sm underline underline-offset-4 ${darkMode ? 'text-blue-300 hover:text-blue-200' : 'text-blue-700 hover:text-blue-900'}`}
          >
            Show {lowQualityResults.length} more result{lowQualityResults.length === 1 ? '' : 's'}
          </button>
        </div>
      )}
    </div>
  );
};
