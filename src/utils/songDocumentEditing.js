// Editing model for the structured song editor: the .ldsong document plus stable ids so
// React keeps focus while lines move. Every operation returns a new document.

import { createEmptyLdsongDocument, documentFromProcessedLines, ldsongDocumentToLyrics } from '../../shared/lyricsParsing/ldsong.js';
import { isStageOnlyLine } from '../../shared/lyricsParsing/lineClassification.js';
import { normalizePastedLyrics } from '../../shared/lyricsParsing/pastedLyrics.js';
import { parseRepeatableSectionMarker } from '../../shared/lyricsParsing/repeatableSections.js';
import { isStructureTag } from '../../shared/lyricsParsing/structureTags.js';
import { parseTxtContent } from '../../shared/lyricsParsing/txtParser.js';
import { readPersistentStorageItem, writePersistentStorageItem } from './persistentStorage.js';

export const SONG_EDITOR_KINDS = ['structured', 'classic'];
export const LINE_ROLES = ['lyric', 'translation', 'stage'];

let idCounter = 0;
const createId = (prefix) => {
  idCounter += 1;
  return `${prefix}_${idCounter.toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
};

const createLine = (text = '', role = 'lyric') => ({ id: createId('line'), role, text });
const createSlide = (lines = [createLine()]) => ({ id: createId('slide'), lines });
const copySlide = (slide) => createSlide(slide.lines.map((line) => createLine(line.text, line.role)));
const createSection = (label = '', slides = [createSlide()]) => ({ id: createId('section'), label, slides });

/**
 * Which editor a song opens in. Saved .ldsong songs open structured; other loaded files open
 * in the classic text canvas so saving keeps their format. New songs follow the user's choice.
 */
export function resolveSongEditorKind({ editorParam, mode, origin, lyricsFileType, preferred } = {}) {
  if (SONG_EDITOR_KINDS.includes(editorParam)) return editorParam;
  if (mode === 'compose' || origin === 'lyric-video-studio') return 'classic';
  if (mode === 'edit') return lyricsFileType === 'ldsong' ? 'structured' : 'classic';
  return SONG_EDITOR_KINDS.includes(preferred) ? preferred : 'structured';
}

const PREFERRED_SONG_EDITOR_KEY = 'lyricdisplay-song-editor';

// The editor new songs open in; operators who prefer the classic canvas switch once.
export function readPreferredSongEditor() {
  const stored = readPersistentStorageItem(PREFERRED_SONG_EDITOR_KEY);
  return SONG_EDITOR_KINDS.includes(stored) ? stored : 'structured';
}

export function writePreferredSongEditor(kind) {
  if (SONG_EDITOR_KINDS.includes(kind)) writePersistentStorageItem(PREFERRED_SONG_EDITOR_KEY, kind);
}

const labelKey = (label) => String(label || '').replace(/\s+/g, ' ').trim().toLowerCase();
const sameOrder = (a, b) => a.length === b.length && a.every((label, index) => labelKey(label) === labelKey(b[index]));
const getWrittenOrder = (sections) => sections.map((section) => String(section.label || '').trim()).filter(Boolean);

/**
 * The order sections play in until the user arranges them: as written, with a chorus or refrain
 * that was written once also following every verse. Songs that already spell out their repeats,
 * have more than one chorus, or could not be saved as a list of section names keep their order.
 */
function getAutomaticPlayOrder(sections) {
  const written = getWrittenOrder(sections);
  const entries = sections.map((section) => ({
    label: String(section.label || '').trim(),
    kind: section.label ? parseRepeatableSectionMarker(`[${String(section.label).trim()}]`)?.baseKey : null,
  }));
  const named = entries.filter((entry) => entry.label);
  const isChorus = (entry) => entry?.kind === 'chorus' || entry?.kind === 'refrain';
  const choruses = named.filter(isChorus);
  const chorus = choruses[0];
  if (!chorus || choruses.some((entry) => labelKey(entry.label) !== labelKey(chorus.label))) return written;

  // A saved order finds sections by name and plays unnamed lyrics first.
  const definitions = sections.filter((section) => !section.repeat && section.label).map((section) => labelKey(section.label));
  const firstNamed = entries.findIndex((entry) => entry.label);
  if (
    new Set(definitions).size !== definitions.length
    || entries.slice(firstNamed).some((entry) => !entry.label)
    || named.some((entry) => entry.label.includes(','))
  ) return written;

  const needsChorus = (index) => {
    const entry = named[index];
    const endsVerse = entry.kind === 'verse' || (entry.kind === 'pre-chorus' && named[index - 1]?.kind === 'verse');
    return endsVerse && named[index + 1]?.kind !== 'pre-chorus' && !isChorus(named[index + 1]);
  };
  // Once repeats are written out, a verse without one is deliberate, unless it was just added last.
  if (choruses.length > 1 && named.some((_, index) => index < named.length - 1 && needsChorus(index))) return written;

  return named.flatMap((entry, index) => (needsChorus(index) ? [entry.label, chorus.label] : [entry.label]));
}

/**
 * @param {object|null} document - An .ldsong document.
 * @param {{ keepSavedOrder?: boolean }} options - For a song opened from a file: when it was saved
 *   without an arrangement, keep playing it as written instead of repeating its chorus.
 */
export function createEditorDocument(document = null, { keepSavedOrder = false } = {}) {
  const source = document || createEmptyLdsongDocument();
  const sections = (source.sections || []).map((section) => ({
    ...createSection(section.label || '', (section.slides || []).map((slide) => createSlide(
      (slide.lines || []).map((line) => createLine(line.text, LINE_ROLES.includes(line.role) ? line.role : 'lyric'))
    ))),
    // A section with no lines in a saved song repeats an earlier one of the same name.
    repeat: (section.slides || []).length === 0 && Boolean(section.label),
  }));
  const saved = Array.isArray(source.arrangement) && source.arrangement.length > 0 ? [...source.arrangement] : null;
  const order = saved || (keepSavedOrder ? getWrittenOrder(sections) : null);
  return {
    metadata: { ...(source.metadata || {}) },
    // null follows the automatic order, so a song saved with it keeps updating as verses are added.
    arrangement: order?.length > 0 && !sameOrder(order, getAutomaticPlayOrder(sections)) ? order : null,
    extraHeaders: [...(source.extraHeaders || [])],
    sections,
  };
}

/** The .ldsong document to save. Blank lines, slides, and unused sections are dropped. */
export function toLdsongDocument(editorDocument) {
  const sections = (editorDocument?.sections || [])
    .map((section) => ({
      label: String(section.label || '').trim(),
      repeat: Boolean(section.repeat),
      slides: (section.slides || [])
        .map((slide) => ({
          lines: (slide.lines || [])
            .map((line) => ({ role: line.role, text: String(line.text || '').replace(/\s+/g, ' ').trim() }))
            .filter((line) => line.text),
        }))
        .filter((slide) => slide.lines.length > 0),
    }))
    .filter((section) => section.slides.length > 0 || (section.repeat && section.label));

  const custom = (editorDocument?.arrangement || []).map((label) => String(label || '').trim()).filter(Boolean);
  const automatic = getAutomaticPlayOrder(sections);
  const arrangement = custom.length > 0 || sameOrder(automatic, getWrittenOrder(sections)) ? custom : automatic;
  return {
    ...createEmptyLdsongDocument(editorDocument?.metadata || {}),
    arrangement: arrangement.length > 0 ? arrangement : null,
    extraHeaders: [...(editorDocument?.extraHeaders || [])],
    sections: sections.map(({ label, slides }) => ({ label, slides })),
  };
}

export function isEditorDocumentEmpty(editorDocument) {
  return !(editorDocument?.sections || []).some((section) => (
    section.repeat || section.slides.some((slide) => slide.lines.some((line) => String(line.text || '').trim()))
  ));
}

const findLine = (document, lineId) => {
  for (let sectionIndex = 0; sectionIndex < document.sections.length; sectionIndex += 1) {
    const slides = document.sections[sectionIndex].slides;
    for (let slideIndex = 0; slideIndex < slides.length; slideIndex += 1) {
      const lineIndex = slides[slideIndex].lines.findIndex((line) => line.id === lineId);
      if (lineIndex !== -1) return { sectionIndex, slideIndex, lineIndex };
    }
  }
  return null;
};

const findSlide = (document, slideId) => {
  for (let sectionIndex = 0; sectionIndex < document.sections.length; sectionIndex += 1) {
    const slideIndex = document.sections[sectionIndex].slides.findIndex((slide) => slide.id === slideId);
    if (slideIndex !== -1) return { sectionIndex, slideIndex };
  }
  return null;
};

const replaceSection = (document, sectionIndex, updater) => ({
  ...document,
  sections: document.sections.map((section, index) => (index === sectionIndex ? updater(section) : section)),
});

const replaceSlides = (document, sectionIndex, updater) => replaceSection(document, sectionIndex, (section) => ({
  ...section,
  slides: updater(section.slides),
}));

export function updateEditorMetadata(document, patch) {
  return { ...document, metadata: { ...document.metadata, ...patch } };
}

export function addEditorSection(document, { label = '', afterSectionId = null } = {}) {
  const section = createSection(label);
  const index = afterSectionId ? document.sections.findIndex((entry) => entry.id === afterSectionId) : -1;
  const sections = [...document.sections];
  sections.splice(index === -1 ? sections.length : index + 1, 0, section);
  return {
    document: { ...document, sections },
    sectionId: section.id,
    slideId: section.slides[0].id,
    lineId: section.slides[0].lines[0].id,
  };
}

export function updateEditorSection(document, sectionId, patch) {
  return {
    ...document,
    sections: document.sections.map((section) => (section.id === sectionId ? { ...section, ...patch } : section)),
  };
}

/** Rename a section, keeping its places in a custom play order. */
export function renameEditorSection(document, sectionId, label) {
  const section = document.sections.find((entry) => entry.id === sectionId);
  if (!section) return document;
  const renamed = updateEditorSection(document, sectionId, { label, repeat: false });
  if (!document.arrangement) return renamed;

  // Names are typed a letter at a time and can match another section on the way. That
  // section's places are its own, so they are neither renamed nor added to.
  const previousKey = labelKey(section.label);
  const others = new Set(document.sections.filter((entry) => entry.id !== sectionId).map((entry) => labelKey(entry.label)));
  if (others.has(previousKey)) return renamed;
  const arrangement = others.has(labelKey(label))
    ? document.arrangement.filter((entry) => labelKey(entry) !== previousKey)
    : document.arrangement.map((entry) => (labelKey(entry) === previousKey ? label.trim() : entry));
  return { ...renamed, arrangement };
}

/**
 * Keep a custom play order complete after an edit: sections new to the song are placed after the
 * section written before them, and removed sections leave the order.
 */
export function syncEditorPlayOrder(previous, next) {
  if (!next.arrangement || previous.sections === next.sections) return next;
  const previousKeys = new Set(previous.sections.map((section) => labelKey(section.label)));
  const nextKeys = next.sections.map((section) => labelKey(section.label));
  const arrangement = next.arrangement.filter((label) => {
    const key = labelKey(label);
    return !key || nextKeys.includes(key) || !previousKeys.has(key);
  });
  let changed = arrangement.length !== next.arrangement.length;

  nextKeys.forEach((key, index) => {
    if (!key || previousKeys.has(key) || arrangement.some((label) => labelKey(label) === key)) return;
    const before = nextKeys.slice(0, index).reverse().find(Boolean);
    const position = before ? arrangement.findLastIndex((label) => labelKey(label) === before) : -1;
    const fallback = index === 0 ? 0 : arrangement.length;
    arrangement.splice(position === -1 ? fallback : position + 1, 0, next.sections[index].label.trim());
    changed = true;
  });
  if (!changed) return next;
  return { ...next, arrangement: arrangement.length > 0 ? arrangement : null };
}

export function removeEditorSection(document, sectionId) {
  return { ...document, sections: document.sections.filter((section) => section.id !== sectionId) };
}

export function moveEditorSection(document, sectionId, delta) {
  const index = document.sections.findIndex((section) => section.id === sectionId);
  const target = index + delta;
  if (index === -1 || target < 0 || target >= document.sections.length) return document;
  const sections = [...document.sections];
  const [moved] = sections.splice(index, 1);
  sections.splice(target, 0, moved);
  return { ...document, sections };
}

/** Copy a section, with its slides, directly below it. */
export function duplicateEditorSection(document, sectionId, { label } = {}) {
  const index = document.sections.findIndex((section) => section.id === sectionId);
  if (index === -1) return { document, sectionId: null };
  const source = document.sections[index];
  const copy = { ...createSection(label ?? source.label, source.slides.map(copySlide)), repeat: false };
  const sections = [...document.sections];
  sections.splice(index + 1, 0, copy);
  return { document: { ...document, sections }, sectionId: copy.id };
}

const insertSlide = (document, sectionIndex, slideIndex, slide) => ({
  document: replaceSlides(document, sectionIndex, (slides) => slides.toSpliced(slideIndex, 0, slide)),
  slideId: slide.id,
  lineId: slide.lines[0]?.id ?? null,
});

/** Add an empty slide after the given one, or at the end of the section. */
export function addEditorSlide(document, sectionId, { afterSlideId = null } = {}) {
  const sectionIndex = document.sections.findIndex((section) => section.id === sectionId);
  if (sectionIndex === -1) return { document, slideId: null, lineId: null };
  const { slides } = document.sections[sectionIndex];
  const index = afterSlideId ? slides.findIndex((slide) => slide.id === afterSlideId) : -1;
  return insertSlide(document, sectionIndex, index === -1 ? slides.length : index + 1, createSlide());
}

export function duplicateEditorSlide(document, slideId) {
  const location = findSlide(document, slideId);
  if (!location) return { document, slideId: null, lineId: null };
  const { sectionIndex, slideIndex } = location;
  return insertSlide(document, sectionIndex, slideIndex + 1, copySlide(document.sections[sectionIndex].slides[slideIndex]));
}

/** Move a slide up or down within its section. */
export function moveEditorSlide(document, slideId, delta) {
  const location = findSlide(document, slideId);
  if (!location) return document;
  const { sectionIndex, slideIndex } = location;
  const { slides } = document.sections[sectionIndex];
  const target = slideIndex + delta;
  if (target < 0 || target >= slides.length) return document;
  return replaceSlides(document, sectionIndex, () => (
    slides.toSpliced(slideIndex, 1).toSpliced(target, 0, slides[slideIndex])
  ));
}

export function addEditorLine(document, { afterLineId = null, role = 'lyric', text = '' } = {}) {
  const line = createLine(text, role);
  const location = afterLineId ? findLine(document, afterLineId) : null;
  if (!location) {
    if (document.sections.length === 0) {
      const created = addEditorSection(document);
      return { document: updateEditorLine(created.document, created.lineId, { text, role }), lineId: created.lineId };
    }
    const sectionIndex = document.sections.length - 1;
    const slides = document.sections[sectionIndex].slides;
    if (slides.length === 0) {
      return { document: replaceSlides(document, sectionIndex, () => [createSlide([line])]), lineId: line.id };
    }
    return {
      document: replaceSlides(document, sectionIndex, (current) => current.map((slide, index) => (
        index === current.length - 1 ? { ...slide, lines: [...slide.lines, line] } : slide
      ))),
      lineId: line.id,
    };
  }

  const { sectionIndex, slideIndex, lineIndex } = location;
  return {
    document: replaceSlides(document, sectionIndex, (slides) => slides.map((slide, index) => {
      if (index !== slideIndex) return slide;
      const lines = [...slide.lines];
      lines.splice(lineIndex + 1, 0, line);
      return { ...slide, lines };
    })),
    lineId: line.id,
  };
}

export function updateEditorLine(document, lineId, patch) {
  const location = findLine(document, lineId);
  if (!location) return document;
  return replaceSlides(document, location.sectionIndex, (slides) => slides.map((slide, index) => (
    index === location.slideIndex
      ? { ...slide, lines: slide.lines.map((line) => (line.id === lineId ? { ...line, ...patch } : line)) }
      : slide
  )));
}

export function removeEditorLine(document, lineId) {
  const location = findLine(document, lineId);
  if (!location) return document;
  return replaceSlides(document, location.sectionIndex, (slides) => slides
    .map((slide, index) => (index === location.slideIndex
      ? { ...slide, lines: slide.lines.filter((line) => line.id !== lineId) }
      : slide))
    .filter((slide) => slide.lines.length > 0));
}

/** Start a new slide after the given line, moving any following lines into it. */
export function splitEditorSlide(document, lineId) {
  const location = findLine(document, lineId);
  if (!location) return { document, lineId: null };
  const { sectionIndex, slideIndex, lineIndex } = location;
  const slide = document.sections[sectionIndex].slides[slideIndex];
  const movedLines = slide.lines.slice(lineIndex + 1);
  const nextSlide = createSlide(movedLines.length > 0 ? movedLines : [createLine()]);
  return {
    document: replaceSlides(document, sectionIndex, (slides) => {
      const next = [...slides];
      next.splice(slideIndex, 1, { ...slide, lines: slide.lines.slice(0, lineIndex + 1) }, nextSlide);
      return next;
    }),
    lineId: nextSlide.lines[0].id,
  };
}

/** Split a line at the caret (replacing any selection); the text after it moves to a new line below. */
export function splitEditorLine(document, lineId, start, end = start) {
  const location = findLine(document, lineId);
  if (!location) return { document, lineId: null };
  const line = document.sections[location.sectionIndex].slides[location.slideIndex].lines[location.lineIndex];
  const text = String(line.text || '');
  const from = Math.max(0, Math.min(text.length, start));
  const to = Math.max(from, Math.min(text.length, end));
  const updated = updateEditorLine(document, lineId, { text: text.slice(0, from).trimEnd() });
  return addEditorLine(updated, { afterLineId: lineId, role: line.role, text: text.slice(to).trimStart() });
}

/**
 * Join a line onto the end of the line above it. On a slide's first line the slide joins the
 * slide above instead; a section's first line stays put (lineId null).
 * @returns {{ document: object, lineId: string|null, caret: number }} Where the caret belongs.
 */
export function mergeEditorLineWithPrevious(document, lineId) {
  const location = findLine(document, lineId);
  if (!location) return { document, lineId: null, caret: 0 };
  const { sectionIndex, slideIndex, lineIndex } = location;
  const slide = document.sections[sectionIndex].slides[slideIndex];
  if (lineIndex === 0) {
    if (slideIndex === 0) return { document, lineId: null, caret: 0 };
    return { document: mergeEditorSlideWithPrevious(document, slide.id), lineId, caret: 0 };
  }
  const previous = slide.lines[lineIndex - 1];
  const head = String(previous.text || '').trimEnd();
  const tail = String(slide.lines[lineIndex].text || '').trimStart();
  const joiner = head && tail ? ' ' : '';
  const merged = updateEditorLine(document, previous.id, { text: `${head}${joiner}${tail}` });
  return { document: removeEditorLine(merged, lineId), lineId: previous.id, caret: head.length + joiner.length };
}

export function mergeEditorSlideWithPrevious(document, slideId) {
  const location = findSlide(document, slideId);
  if (!location || location.slideIndex === 0) return document;
  return replaceSlides(document, location.sectionIndex, (slides) => {
    const next = [...slides];
    const [current] = next.splice(location.slideIndex, 1);
    const previous = next[location.slideIndex - 1];
    next[location.slideIndex - 1] = { ...previous, lines: [...previous.lines, ...current.lines] };
    return next;
  });
}

export function removeEditorSlide(document, slideId) {
  const location = findSlide(document, slideId);
  if (!location) return document;
  return replaceSlides(document, location.sectionIndex, (slides) => slides.filter((slide) => slide.id !== slideId));
}

/**
 * A paste to lay out as song structure rather than type in literally: several stanzas, or
 * a few lines that name a section or number their stanzas.
 */
export function isSongSizedPaste(text, { sectionTagPhrases } = {}) {
  const lines = String(text || '').split(/\r\n?|\n/).map((line) => line.trim());
  const nonEmpty = lines.filter(Boolean);
  const blocks = String(text || '').split(/(?:\r\n?|\n)\s*(?:\r\n?|\n)/).filter((block) => block.trim()).length;
  if (nonEmpty.length >= 6 || (blocks >= 2 && nonEmpty.length >= 4)) return true;
  if (nonEmpty.length < 2) return false;
  if (nonEmpty.some((line) => isStructureTag(line, sectionTagPhrases))) return true;
  return normalizePastedLyrics(text, { sectionTagPhrases }).report.verseNumbers > 0;
}

export const DEFAULT_PASTE_LINES_PER_SLIDE = 2;
export const MAX_PASTE_LINES_PER_SLIDE = 12;

export function normalizePasteLinesPerSlide(value) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return DEFAULT_PASTE_LINES_PER_SLIDE;
  return Math.max(1, Math.min(MAX_PASTE_LINES_PER_SLIDE, parsed));
}

// Pasted lyrics fill each slide with up to N lines of a stanza; a blank line always ends a slide.
// Lines are kept whole, since the editor flags lines that may wrap on screen.
const pasteLayoutOptions = (parsingOptions = {}, linesPerSlide) => {
  const limit = normalizePasteLinesPerSlide(linesPerSlide);
  return {
    ...parsingOptions,
    enableSplitting: false,
    groupingConfig: {
      ...(parsingOptions.groupingConfig || {}),
      enableAutoLineGrouping: limit > 1,
      maxLineLength: Number.POSITIVE_INFINITY,
      maxLinesPerGroup: limit,
      enableCrossBlankLineGrouping: false,
    },
  };
};

/** Whether a section with no lines has an earlier section of the same name to repeat. */
export function hasEarlierEditorSection(document, sectionId) {
  const index = document.sections.findIndex((section) => section.id === sectionId);
  const label = String(document.sections[index]?.label || '').trim().toLowerCase();
  return index > 0 && Boolean(label) && document.sections.slice(0, index).some((section) => (
    section.slides.length > 0 && String(section.label || '').trim().toLowerCase() === label
  ));
}

const listLabels = (labels) => labels.join(' and ');

const summarizeImport = (imported, report) => {
  const slides = imported.sections.reduce((count, section) => count + section.slides.length, 0);
  const repeats = imported.sections.filter((section) => section.repeat);
  const linked = [...new Set(repeats.filter((section) => hasEarlierEditorSection(imported, section.id)).map((section) => section.label))];
  const missing = [...new Set(repeats.filter((section) => !hasEarlierEditorSection(imported, section.id)).map((section) => section.label))];
  const notes = [];
  if (report.verseNumbers > 0 || report.namedStanzas > 0) notes.push('verses numbered');
  if (linked.length > 0) notes.push(`${listLabels(linked)} repeats linked`);
  if (missing.length > 0) notes.push(`${listLabels(missing)} missing`);
  if (report.chordLines > 0) notes.push('chords removed');
  if (report.credits.length > 0) notes.push('credits saved');
  return { sections: imported.sections.length, slides, notes };
};

/**
 * Lay pasted lyrics out for review before saving, and describe what was recognized. With
 * `linesPerSlide`, each stanza fills slides of that many lines; otherwise the user's parsing
 * settings decide. Replaces an empty song, or is added after the given section.
 */
export function layOutPastedLyrics(document, text, { parsingOptions = {}, afterSectionId = null, linesPerSlide = null } = {}) {
  const sectionTagPhrases = parsingOptions?.groupingConfig?.sectionTagPhrases;
  const normalized = normalizePastedLyrics(String(text || ''), { sectionTagPhrases });
  const layout = linesPerSlide == null ? parsingOptions : pasteLayoutOptions(parsingOptions, linesPerSlide);
  // Section names are the structure being built, so they are kept even when the user strips
  // tags for plain-text display.
  const parsed = parseTxtContent(normalized.text, {
    ...layout,
    groupingConfig: { ...(layout.groupingConfig || {}), structureTagMode: 'isolate' },
  });
  const imported = createEditorDocument(parsed.document || documentFromProcessedLines(parsed.processedLines, {
    songMetadata: parsed.songMetadata,
    sectionTagPhrases,
    repeats: 'sections',
  }));
  const summary = summarizeImport(imported, normalized.report);

  if (isEditorDocumentEmpty(document)) {
    return {
      document: {
        ...imported,
        metadata: { ...imported.metadata, ...Object.fromEntries(Object.entries(document.metadata || {}).filter(([, value]) => (
          Array.isArray(value) ? value.length > 0 : Boolean(value)
        ))) },
      },
      summary,
    };
  }

  const index = afterSectionId ? document.sections.findIndex((section) => section.id === afterSectionId) : -1;
  const sections = [...document.sections];
  sections.splice(index === -1 ? sections.length : index + 1, 0, ...imported.sections);
  return { document: { ...document, sections }, summary };
}

export function importLyricsIntoEditor(document, text, options = {}) {
  return layOutPastedLyrics(document, text, options).document;
}

/**
 * Insert pasted lines as typed: lines join the current slide and blank lines start new slides.
 * With `linesPerSlide`, a new slide also starts once the slide holds that many lines.
 */
export function insertLiteralLinesIntoEditor(document, lineId, text, { linesPerSlide = null } = {}) {
  const blocks = String(text || '')
    .split(/\r?\n\s*\r?\n/)
    .map((block) => block.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))
    .filter((block) => block.length > 0);
  const location = findLine(document, lineId);
  if (blocks.length === 0 || !location) return document;

  const limit = linesPerSlide == null ? Number.POSITIVE_INFINITY : normalizePasteLinesPerSlide(linesPerSlide);
  const slide = document.sections[location.sectionIndex].slides[location.slideIndex];
  const targetIsEmpty = !String(slide.lines[location.lineIndex].text || '').trim();
  let next = document;
  let cursor = lineId;
  let filled = location.lineIndex + (targetIsEmpty ? 0 : 1);

  // An empty line on an already full slide moves to a new slide before it is filled.
  if (targetIsEmpty && filled >= limit) {
    next = splitEditorSlide(next, slide.lines[location.lineIndex - 1].id).document;
    filled = 0;
  }

  blocks.forEach((block, blockIndex) => {
    block.forEach((lineText, lineIndex) => {
      if (blockIndex === 0 && lineIndex === 0 && targetIsEmpty) {
        next = updateEditorLine(next, cursor, { text: lineText });
        filled += 1;
        return;
      }
      if ((blockIndex > 0 && lineIndex === 0) || filled >= limit) {
        const split = splitEditorSlide(next, cursor);
        next = updateEditorLine(split.document, split.lineId, { text: lineText });
        cursor = split.lineId;
        filled = 1;
        return;
      }
      const added = addEditorLine(next, { afterLineId: cursor, text: lineText });
      next = added.document;
      cursor = added.lineId;
      filled += 1;
    });
  });
  return next;
}

/** The cues a slide plays as on lyric outputs, in order; stage-only notes are left out. */
export function getEditorSlideCues(slide) {
  if (!slide?.lines?.length) return [];
  const { processedLines } = ldsongDocumentToLyrics({ metadata: {}, sections: [{ label: '', slides: [slide] }] });
  return processedLines.filter((cue) => typeof cue !== 'string' || !isStageOnlyLine(cue));
}

/** Plain-language warnings for a slide that may not display well on outputs. */
export function getEditorSlideIssues(slide, { maxLines = 4, longLineLength = 60 } = {}) {
  const shown = (slide?.lines || []).filter((line) => line.role !== 'stage' && String(line.text || '').trim());
  const issues = [];
  if (shown.some((line) => String(line.text).trim().length > longLineLength)) {
    issues.push('A long line may wrap onto two lines on screen.');
  }
  if (shown.length > maxLines) {
    issues.push(`${shown.length} lines on one slide; outputs usually show ${maxLines} or fewer.`);
  }
  return issues;
}

/** Section labels in the order they will play. */
export function getEditorPlayOrder(document) {
  const custom = (document?.arrangement || []).filter((label) => String(label || '').trim());
  return custom.length > 0 ? custom : getAutomaticPlayOrder(document?.sections || []);
}

/** Apply a line transform to every line, or only to the given line ids. */
export function mapEditorLines(document, transform, { lineIds = null } = {}) {
  const targets = lineIds ? new Set(lineIds) : null;
  return {
    ...document,
    sections: document.sections.map((section) => ({
      ...section,
      slides: section.slides.map((slide) => ({
        ...slide,
        lines: slide.lines.map((line) => (!targets || targets.has(line.id) ? transform(line) : line)),
      })),
    })),
  };
}

export function duplicateEditorLine(document, lineId) {
  const location = findLine(document, lineId);
  if (!location) return { document, lineId: null };
  const { sectionIndex, slideIndex, lineIndex } = location;
  const source = document.sections[sectionIndex].slides[slideIndex].lines[lineIndex];
  return addEditorLine(document, { afterLineId: lineId, role: source.role, text: source.text });
}

/** Move a line up or down within its slide. */
export function moveEditorLine(document, lineId, delta) {
  const location = findLine(document, lineId);
  if (!location) return document;
  const { sectionIndex, slideIndex, lineIndex } = location;
  const target = lineIndex + delta;
  const lines = document.sections[sectionIndex].slides[slideIndex].lines;
  if (target < 0 || target >= lines.length) return document;
  return replaceSlides(document, sectionIndex, (slides) => slides.map((slide, index) => {
    if (index !== slideIndex) return slide;
    const next = [...slide.lines];
    [next[lineIndex], next[target]] = [next[target], next[lineIndex]];
    return { ...slide, lines: next };
  }));
}

/**
 * Start a section at the given slide: it and the slides after it move into a new section.
 * On a section's first slide this names that section instead.
 */
export function splitEditorSectionAtSlide(document, slideId, label = '') {
  const location = findSlide(document, slideId);
  if (!location) return { document, sectionId: null };
  const { sectionIndex, slideIndex } = location;
  const section = document.sections[sectionIndex];
  if (slideIndex === 0) {
    return {
      document: renameEditorSection(document, section.id, label),
      sectionId: section.id,
    };
  }
  const created = { ...createSection(label, section.slides.slice(slideIndex)), repeat: false };
  const sections = [...document.sections];
  sections.splice(sectionIndex, 1, { ...section, slides: section.slides.slice(0, slideIndex) }, created);
  return { document: { ...document, sections }, sectionId: created.id };
}
