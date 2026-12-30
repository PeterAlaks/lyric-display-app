import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export function useKeyboardShortcuts({
  isOpen,
  activeTab,
  showFullResults,
  suggestionResults,
  fullResults,
  searchInputRef,
  onSelectResult,
  onPerformFullSearch,
  onGoogleSearch,
}) {
  // The highlight follows the song, not the row, because rows move as more providers answer.
  const [selectedId, setSelectedId] = useState(null);
  const suggestionListRef = useRef(null);
  const fullResultsRef = useRef(null);
  const scrollToSelectionRef = useRef(false);
  const pointerRef = useRef({ x: null, y: null, moved: false });

  const activeResults = showFullResults ? fullResults : suggestionResults;
  const selectionIndex = useMemo(
    () => (selectedId === null ? -1 : activeResults.findIndex((item) => item.id === selectedId)),
    [activeResults, selectedId]
  );
  const setSelectionIndex = useCallback(
    (index) => setSelectedId(activeResults[index]?.id ?? null),
    [activeResults]
  );

  // Browsers also report a mouse move when a list opens beneath a resting pointer. Only a pointer that
  // really moved may highlight a song, or the next Enter would load one nobody chose.
  const selectWithPointer = useCallback((index) => {
    if (pointerRef.current.moved && index !== selectionIndex) setSelectionIndex(index);
  }, [selectionIndex, setSelectionIndex]);

  useEffect(() => {
    if (!isOpen) return undefined;

    const trackPointer = ({ clientX: x, clientY: y }) => {
      const last = pointerRef.current;
      pointerRef.current = { x, y, moved: last.x !== null && (last.x !== x || last.y !== y) };
    };

    window.addEventListener('mousemove', trackPointer, true);
    return () => window.removeEventListener('mousemove', trackPointer, true);
  }, [isOpen]);

  useEffect(() => {
    if (selectionIndex < 0 || !scrollToSelectionRef.current) return;
    scrollToSelectionRef.current = false;
    const container = showFullResults ? fullResultsRef.current : suggestionListRef.current;
    container?.querySelectorAll('[data-result-row]')?.[selectionIndex]?.scrollIntoView?.({ block: 'nearest' });
  }, [selectionIndex, showFullResults]);

  useEffect(() => {
    if (!isOpen) return undefined;

    const handleKeyDown = (event) => {
      const isArrowDown = event.key === 'ArrowDown';
      const isArrowUp = event.key === 'ArrowUp';
      const isEnter = event.key === 'Enter';
      if (!isArrowDown && !isArrowUp && !isEnter) return;
      if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;

      // Other fields and focused buttons keep their own Enter and arrow keys.
      const searchInput = searchInputRef.current;
      const { target } = event;
      if (target !== searchInput && target?.closest?.('input, textarea, select')) return;
      if (isEnter && target?.closest?.('button, a[href]')) return;
      if (!isEnter && activeTab !== 'libraries') return;

      event.preventDefault();
      event.stopPropagation();

      if (isEnter) {
        if (event.repeat) return;
        if (activeTab === 'google') {
          onGoogleSearch?.();
        } else if (activeResults[selectionIndex]) {
          onSelectResult?.(activeResults[selectionIndex]);
        } else {
          onPerformFullSearch?.();
        }
        return;
      }

      // Enter acts on whatever has focus, so choosing with the arrows moves focus to the search box.
      if (target !== searchInput) searchInput?.focus({ preventScroll: true });
      const nextIndex = isArrowDown
        ? Math.min(selectionIndex + 1, activeResults.length - 1)
        : Math.max(selectionIndex - 1, -1);
      scrollToSelectionRef.current = true;
      setSelectionIndex(nextIndex);
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [activeResults, activeTab, isOpen, onGoogleSearch, onPerformFullSearch, onSelectResult, searchInputRef, selectionIndex, setSelectionIndex]);

  return {
    selectionIndex,
    setSelectionIndex,
    selectWithPointer,
    suggestionListRef,
    fullResultsRef,
  };
}
