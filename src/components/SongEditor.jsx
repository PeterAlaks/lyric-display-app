import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Plus } from 'lucide-react';
import useLyricsStore from '../context/LyricsStore';
import { useControlSocket } from '../context/ControlSocketProvider';
import { useDarkModeState, useLyricsState, useOutputSettings } from '../hooks/useStoreSelectors';
import useDarkModeSync from '../hooks/useDarkModeSync';
import useFileUpload from '../hooks/useFileUpload';
import useFileSave from '../hooks/NewSongCanvas/useFileSave.js';
import useModal from '../hooks/useModal';
import useToast from '../hooks/useToast';
import { useKeyboardShortcuts } from '../hooks/NewSongCanvas/useKeyboardShortcuts';
import { useCanvasNavigationActions } from '../hooks/NewSongCanvas/useCanvasNavigationActions';
import useElectronListeners from '../hooks/NewSongCanvas/useElectronListeners';
import { buildSongSectionOptions } from '../constants/songCanvas';
import { formatLyrics } from '../utils/lyricsFormat';
import { applyTextCasing } from '../utils/textCasing';
import { isStructureTag } from '../../shared/lyricsParsing/structureTags.js';
import {
  isLdsongContent,
  ldsongDocumentToLyrics,
  ldsongDocumentToPlainText,
  parseLdsongDocument,
  serializeLdsongDocument,
} from '../../shared/lyricsParsing/ldsong.js';
import { stripLyricImportExtension } from '../../shared/lyricImportRegistry.js';
import { extractFirstValidLine, isUsableLyricsTitle, UNTITLED_LYRICS_TITLE } from '../utils/titlePrefill';
import {
  addEditorLine,
  addEditorSection,
  addEditorSlide,
  createEditorDocument,
  duplicateEditorLine,
  duplicateEditorSection,
  duplicateEditorSlide,
  getEditorPlayOrder,
  getEditorSlideIssues,
  hasEarlierEditorSection,
  importLyricsIntoEditor,
  insertLiteralLinesIntoEditor,
  isEditorDocumentEmpty,
  isSongSizedPaste,
  layOutPastedLyrics,
  mapEditorLines,
  mergeEditorLineWithPrevious,
  mergeEditorSlideWithPrevious,
  moveEditorLine,
  moveEditorSection,
  moveEditorSlide,
  removeEditorLine,
  removeEditorSection,
  removeEditorSlide,
  renameEditorSection,
  splitEditorLine,
  splitEditorSectionAtSlide,
  splitEditorSlide,
  syncEditorPlayOrder,
  toLdsongDocument,
  updateEditorLine,
  updateEditorMetadata,
  writePreferredSongEditor,
} from '../utils/songDocumentEditing.js';
import SongCanvasHeader from './NewSongCanvas/SongCanvasHeader';
import EditorModeSwitcher from './SongEditor/EditorModeSwitcher';
import SongEditorContextMenu from './SongEditor/SongEditorContextMenu';
import SongEditorSection from './SongEditor/SongEditorSection';
import SongEditorSidebar from './SongEditor/SongEditorSidebar';

const HISTORY_LIMIT = 100;
const QUICK_SECTIONS = ['Verse', 'Pre-Chorus', 'Chorus', 'Bridge', 'Tag'];

// Undo history for the whole document. Typing in one line coalesces into a single step.
function useDocumentHistory(initialDocument) {
  const [history, setHistory] = useState(() => ({ past: [], present: initialDocument, future: [], lastKey: null, lastAt: 0 }));

  const commit = useCallback((nextDocument, { coalesceKey = null } = {}) => {
    setHistory((current) => {
      if (nextDocument === current.present) return current;
      const now = Date.now();
      const coalesce = coalesceKey && coalesceKey === current.lastKey && now - current.lastAt < 1200;
      return {
        past: coalesce ? current.past : [...current.past, current.present].slice(-HISTORY_LIMIT),
        present: nextDocument,
        future: [],
        lastKey: coalesceKey,
        lastAt: now,
      };
    });
  }, []);

  const reset = useCallback((nextDocument) => {
    setHistory({ past: [], present: nextDocument, future: [], lastKey: null, lastAt: 0 });
  }, []);

  const undo = useCallback(() => setHistory((current) => (current.past.length === 0 ? current : {
    past: current.past.slice(0, -1),
    present: current.past[current.past.length - 1],
    future: [current.present, ...current.future],
    lastKey: null,
    lastAt: 0,
  })), []);

  const redo = useCallback(() => setHistory((current) => (current.future.length === 0 ? current : {
    past: [...current.past, current.present],
    present: current.future[0],
    future: current.future.slice(1),
    lastKey: null,
    lastAt: 0,
  })), []);

  return {
    document: history.present,
    commit,
    reset,
    undo,
    redo,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
  };
}

const nextSectionLabel = (document, base) => {
  const labels = new Set(document.sections.map((section) => section.label.trim().toLowerCase()));
  if (base === 'Verse') {
    let number = 1;
    while (labels.has(`verse ${number}`)) number += 1;
    return `Verse ${number}`;
  }
  if (!labels.has(base.toLowerCase())) return base;
  let number = 2;
  while (labels.has(`${base.toLowerCase()} ${number}`)) number += 1;
  return `${base} ${number}`;
};

// Same cleanup options the classic canvas uses, applied one line at a time so structure is untouched.
const getCleanupOptions = () => {
  const state = useLyricsStore.getState();
  return {
    capitalizeFirst: state.formattingCapitalizeFirstLetter,
    capitalizeReligious: state.formattingCapitalizeReligiousTerms,
    capitalizedWords: state.formattingCapitalizedWords,
    normalizeTypographic: state.formattingNormalizeTypographicChars,
    enableSplitting: false,
    groupingConfig: state.lyricsParsingOptions.groupingConfig,
  };
};

const cleanLineText = (text, options) => formatLyrics(text, options)
  .split('\n')
  .map((part) => part.trim())
  .filter(Boolean)
  .join(' ');

const findLineContext = (document, lineId) => {
  if (!lineId) return null;
  for (const section of document.sections) {
    for (const slide of section.slides) {
      const lineIndex = slide.lines.findIndex((line) => line.id === lineId);
      if (lineIndex !== -1) return { section, slide, line: slide.lines[lineIndex], lineIndex };
    }
  }
  return null;
};

const startingDocument = () => addEditorSection(createEditorDocument(), { label: 'Verse 1' });

const MULTILINE_REGEX = /[\r\n]/;
const slideText = (slide) => slide.lines.map((line) => line.text.trim()).filter(Boolean).join('\n');

const SongEditor = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const mode = params.get('mode') || 'new';
  const editMode = mode === 'edit';

  const { darkMode, setDarkMode } = useDarkModeState();
  useDarkModeSync(darkMode, setDarkMode);
  const { showToast } = useToast();
  const { showModal } = useModal();
  const { lyricsFileName, lyricsSource, rawLyricsContent, songMetadata: storedMetadata, setRawLyricsContent, setSongMetadata, setPendingSavedVersion } = useLyricsState();
  const { updateSetlistItem } = useControlSocket();
  const handleFileUpload = useFileUpload();
  const parsingOptions = useLyricsStore((state) => state.lyricsParsingOptions);
  const sectionTagPhrases = parsingOptions.groupingConfig.sectionTagPhrases;
  const pasteLinesPerSlide = useLyricsStore((state) => state.pasteLinesPerSlide);
  const { settings: output1Settings } = useOutputSettings('output1');

  const initial = useMemo(() => startingDocument(), []);
  const { document, commit: commitDocument, reset, undo, redo, canUndo, canRedo } = useDocumentHistory(initial.document);
  // The latest document, so a toast's Undo only reverts the paste it describes.
  const documentRef = useRef(document);
  documentRef.current = document;
  const commit = useCallback((nextDocument, options) => {
    commitDocument(syncEditorPlayOrder(documentRef.current, nextDocument), options);
  }, [commitDocument]);
  const [title, setTitle] = useState(UNTITLED_LYRICS_TITLE);
  const [fileName, setFileName] = useState('');
  const [currentFilePath, setCurrentFilePath] = useState('');
  const [saveVersion, setSaveVersion] = useState(0);
  const [nameRequestSectionId, setNameRequestSectionId] = useState(null);
  const [selectedSlideId, setSelectedSlideId] = useState(initial.slideId);
  const [pendingFocus, setPendingFocus] = useState(mode === 'new' ? initial.lineId : null);
  const [contextMenu, setContextMenu] = useState(null);
  const closeContextMenu = useCallback(() => setContextMenu(null), []);
  const baseContentRef = useRef('');
  const baseTitleRef = useRef(UNTITLED_LYRICS_TITLE);
  const inputRefs = useRef(new Map());
  const [activeLineId, setActiveLineId] = useState(initial.lineId);
  const activeSetlistItemId = editMode ? lyricsSource?.setlistItemId || null : null;

  const ldsongDocument = useMemo(() => {
    const saved = toLdsongDocument(document);
    const metadata = { ...saved.metadata };
    if (isUsableLyricsTitle(title)) metadata.title = title.trim();
    else delete metadata.title;
    return { ...saved, metadata };
  }, [document, title]);
  const isContentEmpty = isEditorDocumentEmpty(document);
  const content = useMemo(
    () => (isContentEmpty ? '' : serializeLdsongDocument(ldsongDocument)),
    [isContentEmpty, ldsongDocument],
  );
  const hasUnsavedChanges = useMemo(
    () => content !== (baseContentRef.current || '') || (title || '') !== (baseTitleRef.current || ''),
    [content, title, saveVersion],
  );
  const songMetadataForSave = useMemo(() => ({
    ...ldsongDocument.metadata,
    artists: ldsongDocument.metadata.artists || [],
    origin: 'LyricDisplay Song',
    filePath: currentFilePath || null,
  }), [currentFilePath, ldsongDocument.metadata]);

  const prefillTitle = useCallback((nextDocument) => {
    setTitle((current) => {
      if (isUsableLyricsTitle(current)) return current;
      if (nextDocument.metadata?.title) return nextDocument.metadata.title;
      const firstLine = nextDocument.sections.flatMap((section) => section.slides)
        .flatMap((slide) => slide.lines)
        .find((line) => line.role === 'lyric' && line.text.trim());
      return firstLine ? extractFirstValidLine(firstLine.text, { sectionTagPhrases }) || current : current;
    });
  }, [sectionTagPhrases]);

  const loadSongFile = useCallback(({ content: fileContent, fileName: loadedName, filePath }) => {
    if (!fileContent) return;
    const baseName = loadedName ? stripLyricImportExtension(loadedName) : '';
    const structured = isLdsongContent(fileContent) || /\.ldsong$/i.test(loadedName || '');

    if (structured) {
      const { document: parsed, error } = parseLdsongDocument(fileContent);
      if (error) {
        showModal({ title: 'Song can’t be opened', description: error, variant: 'warn', dismissLabel: 'Close' });
        return;
      }
      const nextDocument = createEditorDocument(parsed, { keepSavedOrder: true });
      const nextTitle = parsed.metadata.title || baseName || UNTITLED_LYRICS_TITLE;
      reset(nextDocument);
      setTitle(nextTitle);
      setFileName(baseName);
      setCurrentFilePath(filePath || '');
      baseTitleRef.current = nextTitle;
      baseContentRef.current = serializeLdsongDocument({
        ...toLdsongDocument(nextDocument),
        metadata: { ...toLdsongDocument(nextDocument).metadata, title: nextTitle },
      });
      setSaveVersion((version) => version + 1);
      return;
    }

    // Other formats are converted once for review; the original file is never overwritten.
    const nextDocument = importLyricsIntoEditor(createEditorDocument(), fileContent, { parsingOptions });
    reset(nextDocument);
    setTitle(baseName || nextDocument.metadata.title || UNTITLED_LYRICS_TITLE);
    setFileName('');
    setCurrentFilePath(filePath || '');
    baseContentRef.current = '';
    baseTitleRef.current = UNTITLED_LYRICS_TITLE;
    if (!baseName) prefillTitle(nextDocument);
  }, [parsingOptions, prefillTitle, reset, showModal]);

  // Load the song this editor was opened for: a handed-over file, the loaded song, or a conversion.
  useEffect(() => {
    const pending = window.__pendingStructuredSongLoad || window.__pendingCanvasLyricsLoad;
    delete window.__pendingStructuredSongLoad;
    delete window.__pendingCanvasLyricsLoad;

    if (pending?.content) {
      loadSongFile(pending);
    } else if (editMode && rawLyricsContent) {
      loadSongFile({
        content: rawLyricsContent,
        fileName: lyricsSource?.fileName || `${lyricsFileName || 'lyrics'}.${lyricsSource?.fileType || 'txt'}`,
        filePath: lyricsSource?.filePath || storedMetadata?.filePath || '',
      });
    } else if (mode === 'convert' && location.state?.convertText) {
      loadSongFile({
        content: location.state.convertText,
        fileName: location.state.title ? `${location.state.title}.txt` : '',
        filePath: location.state.sourcePath || '',
      });
    }
    // Runs once per navigation; the route remounts this editor for each new location.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const handleLoadIntoCanvas = (event) => loadSongFile(event.detail || {});
    window.addEventListener('load-into-canvas', handleLoadIntoCanvas);
    return () => window.removeEventListener('load-into-canvas', handleLoadIntoCanvas);
  }, [loadSongFile]);

  // Focus a line id at its end, or { lineId, caret } at a position.
  useEffect(() => {
    if (!pendingFocus) return;
    const target = typeof pendingFocus === 'string' ? { lineId: pendingFocus } : pendingFocus;
    const input = inputRefs.current.get(target.lineId);
    if (input) {
      input.focus();
      const caret = Math.min(target.caret ?? input.value.length, input.value.length);
      input.setSelectionRange(caret, caret);
      setPendingFocus(null);
    }
  }, [document, pendingFocus]);

  const registerInput = useCallback((lineId, element) => {
    if (element) inputRefs.current.set(lineId, element);
    else inputRefs.current.delete(lineId);
  }, []);

  const orderedLineIds = useMemo(
    () => document.sections.flatMap((section) => section.slides.flatMap((slide) => slide.lines.map((line) => line.id))),
    [document],
  );

  const applyPastedText = useCallback((text, { lineId = null, forceLayout = false } = {}) => {
    const value = String(text || '');
    if (!value.trim()) return;
    const sectionId = lineId
      ? document.sections.find((section) => section.slides.some((slide) => slide.lines.some((line) => line.id === lineId)))?.id
      : null;

    if (forceLayout || isSongSizedPaste(value, { sectionTagPhrases }) || !lineId) {
      const replacesStarter = isEditorDocumentEmpty(document);
      const { document: laidOut, summary } = layOutPastedLyrics(document, value, {
        parsingOptions,
        afterSectionId: sectionId,
        linesPerSlide: pasteLinesPerSlide,
      });
      const nextDocument = syncEditorPlayOrder(document, laidOut);
      commit(nextDocument);
      if (replacesStarter) prefillTitle(nextDocument);

      // Keep typing where the pasted lyrics begin.
      const previousIds = new Set(document.sections.map((section) => section.id));
      const firstSlide = nextDocument.sections.find((section) => !previousIds.has(section.id) && section.slides.length > 0)?.slides[0];
      if (firstSlide) {
        setSelectedSlideId(firstSlide.id);
        setPendingFocus({ lineId: firstSlide.lines[0].id, caret: 0 });
      }

      showToast({
        title: replacesStarter ? 'Song laid out' : 'Lyrics added',
        message: [`${summary.sections} section${summary.sections === 1 ? '' : 's'}, ${summary.slides} slide${summary.slides === 1 ? '' : 's'}`, ...summary.notes].join(' · '),
        variant: 'success',
        duration: 8000,
        dedupeKey: 'song-editor-paste',
        actions: [{
          label: 'Undo paste',
          onClick: () => {
            if (documentRef.current === nextDocument) undo();
            else showToast({ title: 'Song has changed since', message: 'Press Ctrl+Z to step back through your edits.', variant: 'info' });
          },
        }],
      });
      return;
    }

    commit(insertLiteralLinesIntoEditor(document, lineId, value, { linesPerSlide: pasteLinesPerSlide }));
  }, [commit, document, parsingOptions, pasteLinesPerSlide, prefillTitle, sectionTagPhrases, showToast, undo]);

  // Pasting outside a field lays a whole song out; fields handle their own pastes.
  useEffect(() => {
    const handleWindowPaste = (event) => {
      if (event.target?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      const text = event.clipboardData?.getData('text/plain');
      if (!text?.trim()) return;
      event.preventDefault();
      applyPastedText(text, { forceLayout: true });
    };
    window.addEventListener('paste', handleWindowPaste);
    return () => window.removeEventListener('paste', handleWindowPaste);
  }, [applyPastedText]);

  const handlePasteButton = useCallback(async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text?.trim()) {
        showToast({ title: 'Clipboard is empty', message: 'Copy some lyrics first, then paste them here.', variant: 'info' });
        return;
      }
      applyPastedText(text, { forceLayout: true });
    } catch {
      showToast({ title: 'Paste unavailable', message: 'Press Ctrl+V (Cmd+V on Mac) to paste your lyrics instead.', variant: 'info' });
    }
  }, [applyPastedText, showToast]);

  const handleLinePaste = useCallback((event, line) => {
    const text = event.clipboardData?.getData('text/plain') || '';
    if (!MULTILINE_REGEX.test(text.trim())) return;
    event.preventDefault();
    applyPastedText(text, { lineId: line.id });
  }, [applyPastedText]);

  const handleLineChange = useCallback((lineId, patch, { coalesce = false } = {}) => {
    commit(updateEditorLine(document, lineId, patch), { coalesceKey: coalesce ? `line:${lineId}` : null });
  }, [commit, document]);

  const handleAddLine = useCallback((afterLineId, role = 'lyric') => {
    const result = addEditorLine(document, { afterLineId, role });
    commit(result.document);
    setPendingFocus(result.lineId);
  }, [commit, document]);

  const handleDuplicateLine = useCallback((lineId) => {
    const result = duplicateEditorLine(document, lineId);
    commit(result.document);
    setPendingFocus(result.lineId);
  }, [commit, document]);

  const handleToggleStageOnly = useCallback((line) => {
    commit(updateEditorLine(document, line.id, { role: line.role === 'stage' ? 'lyric' : 'stage' }));
  }, [commit, document]);

  const handleLineKeyDown = useCallback((event, line) => {
    const modifier = event.ctrlKey || event.metaKey;
    const index = orderedLineIds.indexOf(line.id);
    const start = event.currentTarget.selectionStart ?? line.text.length;
    const end = event.currentTarget.selectionEnd ?? start;
    const caretAtStart = start === 0 && end === 0;
    const caretAtEnd = start === end && end === line.text.length;

    if (event.key === 'Enter' && (event.shiftKey || modifier)) {
      event.preventDefault();
      // Text after the caret moves to the new slide; at a line's start, the whole line does.
      const lineIndex = findLineContext(document, line.id)?.lineIndex ?? 0;
      if (caretAtStart && line.text && lineIndex > 0) {
        const previousLineId = findLineContext(document, line.id).slide.lines[lineIndex - 1].id;
        commit(splitEditorSlide(document, previousLineId).document);
        setPendingFocus({ lineId: line.id, caret: 0 });
        return;
      }
      const split = caretAtEnd ? null : splitEditorLine(document, line.id, start, end);
      const result = splitEditorSlide(split ? split.document : document, line.id);
      commit(result.document);
      setPendingFocus({ lineId: result.lineId, caret: 0 });
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (caretAtEnd) {
        handleAddLine(line.id, 'lyric');
        return;
      }
      const result = splitEditorLine(document, line.id, start, end);
      commit(result.document);
      setPendingFocus({ lineId: result.lineId, caret: 0 });
    } else if (event.key === 'Backspace' && !line.text && !modifier) {
      event.preventDefault();
      commit(removeEditorLine(document, line.id));
      setPendingFocus(orderedLineIds[index - 1] || orderedLineIds[index + 1] || null);
    } else if (event.key === 'Backspace' && caretAtStart && !modifier) {
      const result = mergeEditorLineWithPrevious(document, line.id);
      if (!result.lineId) return;
      event.preventDefault();
      commit(result.document);
      setPendingFocus({ lineId: result.lineId, caret: result.caret });
    } else if (event.key === 'Delete' && caretAtEnd && !modifier && index < orderedLineIds.length - 1) {
      const result = mergeEditorLineWithPrevious(document, orderedLineIds[index + 1]);
      if (!result.lineId) return;
      event.preventDefault();
      commit(result.document);
      setPendingFocus({ lineId: line.id, caret: line.text.trimEnd().length });
    } else if (event.key === 'ArrowUp' && index > 0) {
      event.preventDefault();
      setPendingFocus({ lineId: orderedLineIds[index - 1], caret: start });
    } else if (event.key === 'ArrowDown' && index < orderedLineIds.length - 1) {
      event.preventDefault();
      setPendingFocus({ lineId: orderedLineIds[index + 1], caret: start });
    } else if (modifier && !event.shiftKey && (event.key === 't' || event.key === 'T')) {
      event.preventDefault();
      handleAddLine(line.id, 'translation');
    } else if (modifier && event.key === '/') {
      event.preventDefault();
      handleToggleStageOnly(line);
    } else if (modifier && !event.shiftKey && (event.key === 'd' || event.key === 'D')) {
      event.preventDefault();
      handleDuplicateLine(line.id);
    }
  }, [commit, document, handleAddLine, handleDuplicateLine, handleToggleStageOnly, orderedLineIds]);

  const handleLabelChange = useCallback((sectionId, label) => {
    commit(renameEditorSection(document, sectionId, label), { coalesceKey: `label:${sectionId}` });
  }, [commit, document]);

  const handleAddSection = useCallback((base) => {
    const result = addEditorSection(document, { label: nextSectionLabel(document, base) });
    commit(result.document);
    setPendingFocus(result.lineId);
    setSelectedSlideId(result.slideId);
  }, [commit, document]);

  const handleAddSectionTitle = useCallback(async (phrase) => {
    const nextPhrases = [...(sectionTagPhrases || []), phrase];
    try {
      const result = await window.electronAPI?.preferences?.set?.('parsing.sectionTagPhrases', nextPhrases);
      if (result && result.success === false) throw new Error(result.error);
      showToast({ title: 'Section title added', message: `“${phrase}” is now recognized as a section.`, variant: 'success' });
    } catch {
      showToast({ title: 'Couldn’t add section title', message: 'Add it in Preferences > Lyrics Parsing > Section titles.', variant: 'warn' });
    }
  }, [sectionTagPhrases, showToast]);

  const handleInsertSection = useCallback((label) => {
    const context = findLineContext(document, activeLineId);
    // Like the classic canvas: on a slide's first line the section starts there; otherwise it follows.
    if (context && context.lineIndex === 0) {
      const slideIndex = context.section.slides.findIndex((slide) => slide.id === context.slide.id);
      const result = splitEditorSectionAtSlide(document, context.slide.id, label);
      commit(result.document);
      if (slideIndex === 0 && context.section.label.trim() && context.section.label.trim() !== label) {
        showToast({ title: 'Section renamed', message: `“${context.section.label.trim()}” is now “${label}”.`, variant: 'info' });
      }
      setPendingFocus(context.line.id);
      return;
    }
    const result = addEditorSection(document, { label, afterSectionId: context?.section.id || null });
    commit(result.document);
    setPendingFocus(result.lineId);
    setSelectedSlideId(result.slideId);
  }, [activeLineId, commit, document, showToast]);

  const handleStartSectionAtSlide = useCallback((slideId) => {
    const section = document.sections.find((entry) => entry.slides.some((slide) => slide.id === slideId));
    if (!section) return;
    if (section.slides[0].id === slideId) {
      setNameRequestSectionId(section.id);
      return;
    }
    const result = splitEditorSectionAtSlide(document, slideId, '');
    commit(result.document);
    setNameRequestSectionId(result.sectionId);
  }, [commit, document]);

  const activeContext = useMemo(() => findLineContext(document, activeLineId), [activeLineId, document]);
  const activeLine = activeContext?.line || null;

  const handleCleanup = useCallback(() => {
    const options = getCleanupOptions();
    const nextDocument = mapEditorLines(document, (line) => {
      if (line.role === 'stage' || !line.text.trim()) return line;
      const text = cleanLineText(line.text, options);
      return text === line.text ? line : { ...line, text };
    });
    const changed = JSON.stringify(nextDocument.sections) !== JSON.stringify(document.sections);
    if (changed) commit(nextDocument);
    showToast({
      title: changed ? 'Lyrics cleaned up' : 'Already clean',
      message: changed ? 'Capitalization and punctuation were tidied. Undo with Ctrl+Z.' : 'Nothing needed tidying.',
      variant: changed ? 'success' : 'info',
    });
  }, [commit, document, showToast]);

  const handleChangeSelectionCase = useCallback((casing) => {
    if (!activeLine) return;
    const input = inputRefs.current.get(activeLine.id);
    const start = input?.selectionStart ?? 0;
    const end = input?.selectionEnd ?? 0;
    const hasSelection = end > start;
    const text = hasSelection
      ? activeLine.text.slice(0, start) + applyTextCasing(activeLine.text.slice(start, end), casing) + activeLine.text.slice(end)
      : applyTextCasing(activeLine.text, casing);
    commit(updateEditorLine(document, activeLine.id, { text }));
    requestAnimationFrame(() => {
      const target = inputRefs.current.get(activeLine.id);
      if (!target) return;
      target.focus();
      if (hasSelection) target.setSelectionRange(start, end);
    });
  }, [activeLine, commit, document]);

  const readLineSelection = (line) => {
    const input = line ? inputRefs.current.get(line.id) : null;
    if (!input) return null;
    const start = input.selectionStart ?? 0;
    const end = input.selectionEnd ?? 0;
    return end > start ? { start, end, text: line.text.slice(start, end) } : null;
  };

  const writeClipboard = useCallback(async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      showToast({ title: 'Copy unavailable', message: 'Press Ctrl+C (Cmd+C on Mac) instead.', variant: 'info' });
      return false;
    }
  }, [showToast]);

  const handleCopy = async (line = activeLine) => {
    const selection = readLineSelection(line);
    if (selection) await writeClipboard(selection.text);
  };

  const handleCut = async (line = activeLine) => {
    const selection = readLineSelection(line);
    if (!selection || !(await writeClipboard(selection.text))) return;
    commit(updateEditorLine(document, line.id, {
      text: line.text.slice(0, selection.start) + line.text.slice(selection.end),
    }));
    setPendingFocus({ lineId: line.id, caret: selection.start });
  };

  const handlePasteIntoLine = async (line = activeLine) => {
    let text = '';
    try {
      text = await navigator.clipboard.readText();
    } catch {
      showToast({ title: 'Paste unavailable', message: 'Press Ctrl+V (Cmd+V on Mac) to paste instead.', variant: 'info' });
      return;
    }
    if (!text?.trim()) {
      showToast({ title: 'Clipboard is empty', message: 'Copy some lyrics first, then paste them here.', variant: 'info' });
      return;
    }
    const input = line ? inputRefs.current.get(line.id) : null;
    if (input && !MULTILINE_REGEX.test(text.trim())) {
      const start = input.selectionStart ?? line.text.length;
      const end = input.selectionEnd ?? start;
      commit(updateEditorLine(document, line.id, {
        text: line.text.slice(0, start) + text.trim() + line.text.slice(end),
      }));
      setPendingFocus({ lineId: line.id, caret: start + text.trim().length });
      return;
    }
    applyPastedText(text, line ? { lineId: line.id } : { forceLayout: true });
  };

  const handleDeleteLine = (lineId) => {
    const index = orderedLineIds.indexOf(lineId);
    commit(removeEditorLine(document, lineId));
    setPendingFocus(orderedLineIds[index - 1] || orderedLineIds[index + 1] || null);
  };

  const handleMoveLine = (lineId, delta) => {
    commit(moveEditorLine(document, lineId, delta));
    setPendingFocus(lineId);
  };

  const showNewSlide = (result) => {
    commit(result.document);
    setPendingFocus(result.lineId);
    setSelectedSlideId(result.slideId);
  };

  const getLineMenuItems = (section, slide, line) => {
    const lineIndex = slide.lines.findIndex((entry) => entry.id === line.id);
    const hasSelection = Boolean(readLineSelection(line));
    return [
      { label: 'Cut', shortcut: 'Ctrl+X', disabled: !hasSelection, onSelect: () => handleCut(line) },
      hasSelection
        ? { label: 'Copy', shortcut: 'Ctrl+C', onSelect: () => handleCopy(line) }
        : { label: 'Copy line', disabled: !line.text.trim(), onSelect: () => writeClipboard(line.text) },
      { label: 'Paste', shortcut: 'Ctrl+V', onSelect: () => handlePasteIntoLine(line) },
      null,
      { label: 'Duplicate line', shortcut: 'Ctrl+D', onSelect: () => handleDuplicateLine(line.id) },
      { label: 'Add translation', shortcut: 'Ctrl+T', disabled: line.role !== 'lyric' || !line.text.trim(), onSelect: () => handleAddLine(line.id, 'translation') },
      { label: line.role === 'stage' ? 'Show on all outputs' : 'Show on stage only', shortcut: 'Ctrl+/', onSelect: () => handleToggleStageOnly(line) },
      { label: 'Move line up', disabled: lineIndex === 0, onSelect: () => handleMoveLine(line.id, -1) },
      { label: 'Move line down', disabled: lineIndex === slide.lines.length - 1, onSelect: () => handleMoveLine(line.id, 1) },
      null,
      { label: 'Start a new slide here', disabled: lineIndex === 0, onSelect: () => {
        commit(splitEditorSlide(document, slide.lines[lineIndex - 1].id).document);
        setPendingFocus(line.id);
      } },
      { label: 'Duplicate slide', onSelect: () => showNewSlide(duplicateEditorSlide(document, slide.id)) },
      { label: 'Duplicate section', onSelect: () => handleDuplicateSection(section) },
      null,
      { label: 'Delete line', destructive: true, onSelect: () => handleDeleteLine(line.id) },
      { label: 'Delete slide', destructive: true, onSelect: () => commit(removeEditorSlide(document, slide.id)) },
    ];
  };

  const getSlideMenuItems = (section, slide) => {
    const slideIndex = section.slides.findIndex((entry) => entry.id === slide.id);
    return [
      { label: 'Duplicate slide', onSelect: () => showNewSlide(duplicateEditorSlide(document, slide.id)) },
      { label: 'Add slide below', onSelect: () => showNewSlide(addEditorSlide(document, section.id, { afterSlideId: slide.id })) },
      { label: 'Copy slide lyrics', disabled: !slideText(slide), onSelect: () => writeClipboard(slideText(slide)) },
      null,
      { label: 'Move slide up', disabled: slideIndex === 0, onSelect: () => commit(moveEditorSlide(document, slide.id, -1)) },
      { label: 'Move slide down', disabled: slideIndex === section.slides.length - 1, onSelect: () => commit(moveEditorSlide(document, slide.id, 1)) },
      { label: 'Merge into slide above', disabled: slideIndex === 0, onSelect: () => commit(mergeEditorSlideWithPrevious(document, slide.id)) },
      { label: 'Start a new section here', disabled: slideIndex === 0, onSelect: () => handleStartSectionAtSlide(slide.id) },
      null,
      { label: 'Delete slide', destructive: true, onSelect: () => commit(removeEditorSlide(document, slide.id)) },
    ];
  };

  const handleDuplicateSection = (section) => {
    const base = section.label.trim().replace(/\s+\d+$/, '');
    commit(duplicateEditorSection(document, section.id, { label: base ? nextSectionLabel(document, base) : '' }).document);
  };

  const getSectionMenuItems = (section) => {
    const index = document.sections.findIndex((entry) => entry.id === section.id);
    const text = section.slides.map(slideText).filter(Boolean).join('\n\n');
    return [
      { label: 'Duplicate section', disabled: section.slides.length === 0, onSelect: () => handleDuplicateSection(section) },
      { label: 'Add slide', onSelect: () => showNewSlide(addEditorSlide(document, section.id)) },
      { label: 'Copy section lyrics', disabled: !text, onSelect: () => writeClipboard(text) },
      { label: 'Rename section', onSelect: () => setNameRequestSectionId(section.id) },
      null,
      { label: 'Move section up', disabled: index === 0, onSelect: () => commit(moveEditorSection(document, section.id, -1)) },
      { label: 'Move section down', disabled: index === document.sections.length - 1, onSelect: () => commit(moveEditorSection(document, section.id, 1)) },
      null,
      { label: 'Delete section', destructive: true, onSelect: () => commit(removeEditorSection(document, section.id)) },
    ];
  };

  const openContextMenu = (event, items) => {
    event.preventDefault();
    event.stopPropagation();
    setContextMenu({ x: event.clientX, y: event.clientY, items });
  };

  // Right-clicking a line, a slide, or the section around them acts on what was clicked.
  const handleSectionContextMenu = (event, { section, slide, line }) => {
    let items;
    if (line) items = getLineMenuItems(section, slide, line);
    else items = slide ? getSlideMenuItems(section, slide) : getSectionMenuItems(section);
    openContextMenu(event, items);
  };

  const { handleSave, handleSaveAndLoad } = useFileSave({
    content,
    title,
    fileName,
    setFileName,
    setTitle,
    setRawLyricsContent,
    handleFileUpload,
    showModal,
    showToast,
    lrcEligibility: { eligible: false, reason: '' },
    baseContentRef,
    baseTitleRef,
    existingFilePath: currentFilePath,
    songMetadata: songMetadataForSave,
    setSongMetadata,
    setPendingSavedVersion,
    setSaveVersion,
    activeSetlistItemId,
    updateSetlistItem,
    editMode,
    saveAndLoadDestination: 'control',
    documentFormat: 'ldsong',
  });

  const { handleBack, handleOpenLyrics, handleOpenPreferences, handleStartNewSong } = useCanvasNavigationActions({
    hasUnsavedChanges,
    navigate,
    showModal,
    showToast,
    returnPath: '/',
    newSongPath: '/new-song?mode=new&editor=structured',
  });

  const handleSwitchEditor = useCallback((kind) => {
    if (kind !== 'classic') return;
    if (!editMode) writePreferredSongEditor('classic');
    window.__pendingCanvasLyricsLoad = isContentEmpty ? null : {
      content: ldsongDocumentToPlainText(ldsongDocument),
      fileName: `${isUsableLyricsTitle(title) ? title.trim() : UNTITLED_LYRICS_TITLE}.txt`,
      filePath: null,
    };
    navigate('/new-song?mode=new&editor=classic');
  }, [editMode, isContentEmpty, ldsongDocument, navigate, title]);

  useKeyboardShortcuts({
    handleBack,
    handleSave,
    handleSaveAndLoad,
    handleCleanup,
    handleStartNewSong,
    handleOpenSearchBar: null,
    handleOpenReplaceBar: null,
    handleOpenLyrics,
    handleOpenPreferences,
    isContentEmpty,
    isTitleEmpty: !isUsableLyricsTitle(title),
    composeMode: false,
    editMode,
    hasUnsavedChanges,
  });

  useElectronListeners({ canUndo, canRedo, handleUndo: undo, handleRedo: redo });

  useEffect(() => {
    const handleUndoKeys = (event) => {
      if (!(event.ctrlKey || event.metaKey) || (event.key !== 'z' && event.key !== 'Z' && event.key !== 'y' && event.key !== 'Y')) return;
      // The title keeps the browser's own undo; it is not part of the song history.
      if (event.target?.closest?.('#lyrics-file-name')) return;
      event.preventDefault();
      if (event.key === 'y' || event.key === 'Y' || event.shiftKey) redo();
      else undo();
    };
    window.addEventListener('keydown', handleUndoKeys);
    return () => window.removeEventListener('keydown', handleUndoKeys);
  }, [redo, undo]);

  const sectionOptions = useMemo(() => buildSongSectionOptions(sectionTagPhrases), [sectionTagPhrases]);
  const sectionLabelOptions = useMemo(() => sectionOptions.map((option) => option.label), [sectionOptions]);
  const maxLines = output1Settings?.maxLinesEnabled ? Number(output1Settings.maxLines) || 4 : 4;
  const getSlideIssues = useCallback((slide) => getEditorSlideIssues(slide, { maxLines }), [maxLines]);
  const selectedSlide = useMemo(
    () => document.sections.flatMap((section) => section.slides).find((slide) => slide.id === selectedSlideId) || null,
    [document, selectedSlideId],
  );
  const sectionLabels = useMemo(
    () => [...new Set(document.sections.map((section) => section.label.trim()).filter(Boolean))],
    [document],
  );
  const issues = useMemo(() => {
    const slideCount = document.sections.reduce((count, section) => (
      count + section.slides.filter((slide) => getSlideIssues(slide).length > 0).length
    ), 0);
    const structural = isContentEmpty ? [] : ldsongDocumentToLyrics(ldsongDocument).warnings;
    return [
      ...new Set(structural),
      ...(slideCount > 0 ? [`${slideCount} slide${slideCount === 1 ? '' : 's'} may not fit on screen; see the notes on each slide.`] : []),
    ];
  }, [document, getSlideIssues, isContentEmpty, ldsongDocument]);

  const isTitleEmpty = !isUsableLyricsTitle(title);
  const saveTooltip = () => {
    if (isContentEmpty && isTitleEmpty) return 'Choose a song title and add lyrics content to save';
    if (isTitleEmpty) return 'Replace Untitled Lyrics with a song title to save';
    if (isContentEmpty) return 'Add lyrics content to save';
    return 'Save as a LyricDisplay Song (.ldsong)';
  };
  const saveAndLoadTooltip = () => {
    if (isContentEmpty && isTitleEmpty) return 'Choose a song title and add lyrics content to load';
    if (isTitleEmpty) return 'Replace Untitled Lyrics with a song title to load';
    if (isContentEmpty) return 'Add lyrics content to load';
    return 'Save and load into the control panel';
  };
  const toolbarGhostClass = darkMode
    ? 'bg-transparent text-gray-300 hover:bg-blue-500/10 hover:text-blue-300 active:bg-blue-500/15 focus-visible:bg-blue-500/10 focus-visible:text-blue-300 focus-visible:ring-1 focus-visible:ring-blue-500/60'
    : 'bg-transparent text-gray-600 hover:bg-blue-50 hover:text-blue-600 active:bg-blue-100 focus-visible:bg-blue-50 focus-visible:text-blue-600 focus-visible:ring-1 focus-visible:ring-blue-500/30';
  const activeLineHasContent = Boolean(activeLine?.text.trim());

  return (
    <div className={`flex h-full flex-col font-sans ${darkMode
      ? 'dark bg-gray-900 text-gray-100'
      : 'bg-gray-50 text-gray-900'
      }`}>
      <SongCanvasHeader
        editorSwitcher={<EditorModeSwitcher value="structured" onChange={handleSwitchEditor} darkMode={darkMode} />}
        activeLineHasContent={activeLineHasContent}
        activeLineHasTimestamp={false}
        activeLineIndex={activeLine ? orderedLineIds.indexOf(activeLine.id) : null}
        activeLineIsStageOnly={activeLine?.role === 'stage'}
        canAddTranslationOnActiveLine={activeLine?.role === 'lyric' && activeLineHasContent}
        canMoveActiveLineDown={Boolean(activeContext) && activeContext.lineIndex < activeContext.slide.lines.length - 1}
        canMoveActiveLineUp={Boolean(activeContext) && activeContext.lineIndex > 0}
        canRedo={canRedo}
        canUndo={canUndo}
        composeMode={false}
        darkMode={darkMode}
        editMode={editMode}
        getSaveAndLoadButtonTooltip={saveAndLoadTooltip}
        getSaveButtonTooltip={saveTooltip}
        handleAddTranslationAtActiveLine={() => activeLine && handleAddLine(activeLine.id, 'translation')}
        handleBack={handleBack}
        handleCleanup={handleCleanup}
        handleChangeSelectionCase={handleChangeSelectionCase}
        handleCopy={() => handleCopy()}
        handleCopyActiveLine={() => activeLine && writeClipboard(activeLine.text)}
        handleCut={() => handleCut()}
        handleDeleteActiveLine={() => activeLine && handleDeleteLine(activeLine.id)}
        handleDuplicateActiveLine={() => activeLine && handleDuplicateLine(activeLine.id)}
        handleMoveActiveLineDown={() => activeLine && handleMoveLine(activeLine.id, 1)}
        handleMoveActiveLineUp={() => activeLine && handleMoveLine(activeLine.id, -1)}
        handlePaste={() => handlePasteIntoLine()}
        handleRedo={redo}
        handleSave={handleSave}
        handleSaveAndLoad={handleSaveAndLoad}
        handleStartNewSong={handleStartNewSong}
        handleTitleBlur={() => { if (!title.trim()) setTitle(UNTITLED_LYRICS_TITLE); }}
        handleTitleChange={(event) => setTitle(event.target.value)}
        handleToggleStageOnlyActiveLine={() => activeLine && handleToggleStageOnly(activeLine)}
        handleUndo={undo}
        hasUnsavedChanges={hasUnsavedChanges}
        hasTextSelection={activeLineHasContent}
        insertSectionAtCursor={handleInsertSection}
        isContentEmpty={isContentEmpty}
        isCursorAtEligiblePosition={() => true}
        isTitleEmpty={isTitleEmpty}
        isTitlePrefilled={false}
        showModal={showModal}
        songSections={sectionOptions}
        structured
        title={title}
        toolbarGhostClass={toolbarGhostClass}
      />

      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_clamp(20rem,24vw,24rem)]">
        <main className="flex min-h-0 flex-col">
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4 md:p-5">
            {document.sections.length === 0 && (
              <div className={`rounded-xl border border-dashed px-6 py-10 text-center ${darkMode ? 'border-gray-700 text-gray-400' : 'border-gray-300 text-gray-500'}`}>
                <p className={`text-base font-semibold ${darkMode ? 'text-gray-100' : 'text-gray-800'}`}>Start your song</p>
                <p className="mt-1 text-sm">Add a section and type, or paste lyrics you’ve copied from anywhere.</p>
                <div className="mt-4 flex justify-center gap-2">
                  <button type="button" onClick={() => handleAddSection('Verse')} className="rounded-lg bg-blue-500 px-3.5 py-2 text-sm font-semibold text-white hover:bg-blue-400">Add Verse 1</button>
                  <button type="button" onClick={handlePasteButton} className={`rounded-lg border px-3.5 py-2 text-sm font-medium ${darkMode ? 'border-gray-700 hover:bg-gray-800' : 'border-gray-300 hover:bg-white'}`}>Paste lyrics</button>
                </div>
              </div>
            )}

            {document.sections.map((section, index) => (
              <SongEditorSection
                key={section.id}
                section={section}
                index={index}
                total={document.sections.length}
                repeatsEarlierSection={section.repeat && hasEarlierEditorSection(document, section.id)}
                darkMode={darkMode}
                sectionOptions={sectionLabelOptions}
                openNameRequested={nameRequestSectionId === section.id}
                onNameOpenHandled={() => setNameRequestSectionId(null)}
                isLabelRecognized={!section.label.trim() || isStructureTag(`[${section.label.trim()}]`, sectionTagPhrases)}
                selectedSlideId={selectedSlideId}
                getSlideIssues={getSlideIssues}
                registerInput={registerInput}
                onLabelChange={handleLabelChange}
                onAddSectionTitle={handleAddSectionTitle}
                onMove={(sectionId, delta) => commit(moveEditorSection(document, sectionId, delta))}
                onRemove={(sectionId) => commit(removeEditorSection(document, sectionId))}
                onAddSlide={(sectionId) => {
                  const result = addEditorSlide(document, sectionId);
                  commit(result.document);
                  setPendingFocus(result.lineId);
                }}
                onAddLine={handleAddLine}
                onLineChange={handleLineChange}
                onLineKeyDown={handleLineKeyDown}
                onLinePaste={handleLinePaste}
                onLineFocus={(line, slide) => {
                  setActiveLineId(line.id);
                  setSelectedSlideId(slide.id);
                }}
                onStartSectionAtSlide={handleStartSectionAtSlide}
                onRemoveLine={(lineId) => commit(removeEditorLine(document, lineId))}
                onMergeSlide={(slideId) => commit(mergeEditorSlideWithPrevious(document, slideId))}
                onRemoveSlide={(slideId) => commit(removeEditorSlide(document, slideId))}
                onContextMenu={handleSectionContextMenu}
              />
            ))}

            <p className={`pb-2 text-xs leading-5 ${darkMode ? 'text-gray-500' : 'text-gray-400'}`}>
              Enter adds a line, or splits it at the cursor · Shift+Enter starts a new slide · Backspace at the start of a line joins it to the line above · Right-click a line, slide, or section for more
            </p>
          </div>

          {/* Kept outside the scroll area so adding a section is always one click away. */}
          <div
            className={`flex shrink-0 flex-wrap items-center gap-1.5 border-t px-4 py-3 md:px-5 ${darkMode ? 'border-white/[0.07] bg-gray-900' : 'border-black/[0.07] bg-gray-50'}`}
            role="toolbar"
            aria-label="Add section"
          >
            <span className={`mr-1.5 text-[13px] font-medium ${darkMode ? 'text-gray-400' : 'text-gray-500'}`}>Add section</span>
            {QUICK_SECTIONS.map((base) => (
              <button
                key={base}
                type="button"
                onClick={() => handleAddSection(base)}
                className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-[13px] font-medium transition-colors ${darkMode ? 'border-white/10 text-gray-200 hover:bg-white/[0.06]' : 'border-black/10 bg-white text-gray-700 hover:bg-gray-100'}`}
              >
                <Plus className="h-3.5 w-3.5" /> {base}
              </button>
            ))}
            <button
              type="button"
              onClick={() => handleAddSection('')}
              className={`inline-flex h-8 items-center gap-1 rounded-lg border border-dashed px-2.5 text-[13px] font-medium transition-colors ${darkMode ? 'border-white/15 text-gray-400 hover:bg-white/[0.06]' : 'border-black/15 text-gray-500 hover:bg-gray-100'}`}
            >
              <Plus className="h-3.5 w-3.5" /> Other
            </button>
          </div>
        </main>

        <SongEditorSidebar
          darkMode={darkMode}
          metadata={document.metadata}
          onMetadataChange={(patch) => commit(updateEditorMetadata(document, patch), { coalesceKey: `metadata:${Object.keys(patch).join(',')}` })}
          playOrder={getEditorPlayOrder(document)}
          hasCustomOrder={Boolean(document.arrangement?.length)}
          sectionLabels={sectionLabels}
          onPlayOrderChange={(order) => commit({ ...document, arrangement: order && order.length > 0 ? order : null })}
          onContextMenu={openContextMenu}
          selectedSlide={selectedSlide}
          issues={issues}
        />
      </div>
      <SongEditorContextMenu menu={contextMenu} onClose={closeContextMenu} darkMode={darkMode} />
    </div>
  );
};

export default SongEditor;
