import { createStructureTagPatterns } from './lyricsParsing/constants.js';

const QUERY_PART_PATTERN = /["\u201c\u201d]([^"\u201c\u201d]+)["\u201c\u201d]|(\S+)/g;

const TYPE_ALIASES = new Map([
  ['ldsong', 'ldsong'],
  ['song', 'ldsong'],
  ['text', 'txt'],
  ['txt', 'txt'],
  ['lrc', 'lrc'],
  ['md', 'md'],
  ['markdown', 'md'],
  ['rtf', 'rtf'],
  ['doc', 'docx'],
  ['docx', 'docx'],
]);

// File types whose plain text the navigator indexes for content search and previews.
const TEXT_CONTENT_FILE_TYPES = new Set(['ldsong', 'txt', 'lrc']);

export function hasNavigatorTextContent(fileType) {
  return TEXT_CONTENT_FILE_TYPES.has(String(fileType || '').toLowerCase());
}

const ASCII_ONLY_PATTERN = /^[\x00-\x7f]*$/;
// Characters inside a word that people do not type: apostrophes of every kind, soft hyphens and
// zero-width marks pasted from the web, and U+FFFD, which is what is left of a curly apostrophe
// in a file saved with the wrong text encoding.
const IGNORED_IN_WORD = "'\\u2018\\u2019\\u201b\\u02bc`\\u00b4\\u2032\\uff07\\ufffd\\u00ad\\u200b-\\u200d\\u2060\\ufeff";
const IGNORED_IN_WORD_PATTERN = new RegExp(`[${IGNORED_IN_WORD}]`, 'g');

/**
 * Reduce text to plain words, so accents, capitals, punctuation, and the kind of apostrophe a
 * song was typed with never decide whether it is found: "Don\u2019t" and "dont" are the same word.
 */
export function normalizeNavigatorSearchText(value = '') {
  const text = String(value || '').replace(IGNORED_IN_WORD_PATTERN, '');
  if (ASCII_ONLY_PATTERN.test(text)) {
    return text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
}

export function parseFileNavigatorQuery(value = '') {
  const terms = [];
  const fileTypes = new Set();
  const input = String(value || '').trim();
  let match;

  QUERY_PART_PATTERN.lastIndex = 0;
  while ((match = QUERY_PART_PATTERN.exec(input))) {
    const part = String(match[1] || match[2] || '').trim();
    const filterMatch = part.match(/^(?:ext|type):\.?([a-z0-9]+)$/i);
    if (filterMatch) {
      const normalizedType = TYPE_ALIASES.get(filterMatch[1].toLowerCase());
      if (normalizedType) fileTypes.add(normalizedType);
      continue;
    }

    const normalized = normalizeNavigatorSearchText(part);
    if (normalized) terms.push(normalized);
  }

  return { input, terms, fileTypes: [...fileTypes] };
}

function isOrderedSubsequence(needle, haystack) {
  if (!needle || !haystack || needle.length < 4) return false;
  let needleIndex = 0;
  let firstMatch = -1;
  let lastMatch = -1;

  for (let index = 0; index < haystack.length && needleIndex < needle.length; index += 1) {
    if (haystack[index] !== needle[needleIndex]) continue;
    if (firstMatch < 0) firstMatch = index;
    lastMatch = index;
    needleIndex += 1;
  }

  if (needleIndex !== needle.length) return false;
  return lastMatch - firstMatch <= Math.max(needle.length * 2, needle.length + 4);
}

// Reused between calls: typo matching runs against every indexed title on each keystroke.
let previousDistances = [];
let currentDistances = [];

function boundedEditDistance(left, right, maximum) {
  if (Math.abs(left.length - right.length) > maximum) return maximum + 1;
  let previous = previousDistances;
  let current = currentDistances;
  for (let index = 0; index <= right.length; index += 1) previous[index] = index;
  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    current[0] = leftIndex;
    let rowMinimum = leftIndex;
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      const substitutionCost = left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1;
      current[rightIndex] = Math.min(
        current[rightIndex - 1] + 1,
        previous[rightIndex] + 1,
        previous[rightIndex - 1] + substitutionCost
      );
      rowMinimum = Math.min(rowMinimum, current[rightIndex]);
    }
    if (rowMinimum > maximum) return maximum + 1;
    [previous, current] = [current, previous];
  }
  previousDistances = previous;
  currentDistances = current;
  return previous[right.length];
}

/** Text prepared for searching is stored as " word word ". */
const toSearchableWords = (text) => {
  const joined = `\n${String(text || '').replace(IGNORED_IN_WORD_PATTERN, '')}\n`;
  return ASCII_ONLY_PATTERN.test(joined)
    ? joined.toLowerCase().replace(/[^a-z0-9]+/g, ' ')
    : ` ${normalizeNavigatorSearchText(joined)} `.replace(/ +/g, ' ');
};

/** Whether text contains the value at the start of a word. */
function startsWord(text, value) {
  // Looking for " value" directly would stop at every space in the lyrics.
  let index = text.indexOf(value);
  while (index > 0) {
    if (text.charCodeAt(index - 1) === 32) return true;
    index = text.indexOf(value, index + 1);
  }
  return false;
}

export function prepareNavigatorSearchRecord(record = {}) {
  const fileName = String(record.fileName || '');
  const extensionIndex = fileName.lastIndexOf('.');
  const stem = extensionIndex > 0 ? fileName.slice(0, extensionIndex) : fileName;
  const location = String(record.relativePath || record.filePath || '');
  const paddedTitle = toSearchableWords(stem);
  const normalizedStem = paddedTitle.trim();
  const titleWords = normalizedStem.split(' ');
  let normalizedContent = null;

  return {
    ...record,
    normalizedStem,
    paddedTitle,
    titleWords,
    compactTitle: titleWords.join(''),
    // The folders a song is in, and its file name for searches such as "grace.txt".
    paddedLocation: `${toSearchableWords(location.replace(/[^\\/]*$/, ''))}|${toSearchableWords(fileName)}`,
    // Lyrics make up nearly all of the text, so they are prepared when first needed
    // instead of holding up every title.
    get normalizedContent() {
      if (normalizedContent === null) {
        normalizedContent = normalizeLyrics(record.contentText, record.fileType);
        // V8 joins the cleaned text on first use. Do that here, not during the first search.
        normalizedContent.indexOf('\0');
      }
      return normalizedContent;
    },
  };
}

const MAX_RUN_WORDS = 12;
const searchPlans = new WeakMap();

function getSearchPlan(query) {
  let plan = searchPlans.get(query);
  if (plan) return plan;
  const terms = [...new Set(query.terms || [])];
  const phrase = (query.terms || []).join(' ');
  const words = phrase.split(' ').filter(Boolean);
  const runs = words.slice(0, MAX_RUN_WORDS).map((_, start, limited) => (
    limited.slice(start).map((__, offset) => limited.slice(start, start + offset + 1).join(' '))
  ));
  plan = { terms, phrase, words, runs, compactPhrase: words.join('') };
  searchPlans.set(query, plan);
  return plan;
}

/** How many words of the search appear next to each other, in order. */
function longestRun(paddedText, plan) {
  let longest = 0;
  for (let start = 0; start + longest < plan.runs.length; start += 1) {
    while (start + longest < plan.runs.length && startsWord(paddedText, plan.runs[start][longest])) longest += 1;
  }
  return longest;
}

/** A title the search might be a misspelling or abbreviation of. */
function resemblesTitle(term, { normalizedStem, titleWords, compactTitle }) {
  if (term.length >= 3 && normalizedStem.includes(term)) return true;
  if (term.length < 4 || term.includes(' ')) return false;
  if (isOrderedSubsequence(term, compactTitle)) return true;
  const maximumDistance = term.length >= 7 ? 2 : 1;
  const isMisspelling = (word) => boundedEditDistance(term, word, maximumDistance) <= maximumDistance;
  return titleWords.some(isMisspelling) || isMisspelling(compactTitle);
}

// Wide steps between kinds of match: nothing inside one kind can outrank the next.
const MATCH_SCORES = {
  titleExact: 10_000,
  titleStart: 9000,
  titlePhrase: 8000,
  lyricLine: 7000,
  titleWords: 6000,
  lyricPhrase: 5000,
  location: 4000,
  scattered: 3000,
  nearlyAll: 2000,
  titleGuess: 1000,
};
const LINE_WORDS = 3;
const MINIMUM_JOINED_TITLE_LENGTH = 5;

/**
 * Rank a song against a search. In order: the words as typed in the title, a line of lyrics,
 * the same words in any order, all but a misremembered word, and finally a misspelled title.
 */
export function scoreNavigatorSearchRecord(record, parsedQuery) {
  const query = typeof parsedQuery === 'string'
    ? parseFileNavigatorQuery(parsedQuery)
    : (parsedQuery || { terms: [], fileTypes: [] });

  if (query.fileTypes?.length > 0 && !query.fileTypes.includes(record.fileType)) {
    return null;
  }
  if (!query.terms?.length) return null;

  const plan = getSearchPlan(query);
  const { phrase, terms, words } = plan;
  const title = record.paddedTitle;
  // Prefer the title with the least around what was typed.
  const closeness = Math.min(1, phrase.length / Math.max(1, record.normalizedStem.length)) * 100;

  if (record.normalizedStem === phrase) return { score: MATCH_SCORES.titleExact, matchedField: 'name' };
  if (startsWord(title, phrase)) {
    const base = title.startsWith(` ${phrase}`) ? MATCH_SCORES.titleStart : MATCH_SCORES.titlePhrase;
    const wholeWords = title.includes(` ${phrase} `) ? 200 : 0;
    return { score: base + wholeWords + closeness, matchedField: 'name' };
  }
  // "Way Maker" and "Waymaker" are the same title.
  if (plan.compactPhrase.length >= MINIMUM_JOINED_TITLE_LENGTH && record.compactTitle.startsWith(plan.compactPhrase)) {
    return { score: MATCH_SCORES.titleStart + closeness, matchedField: 'name' };
  }

  let inTitle = 0;
  let inLocation = 0;
  let inLyrics = 0;
  let guessed = 0;
  let missing = 0;
  for (const term of terms) {
    if (startsWord(title, term)) inTitle += 1;
    else if (startsWord(record.paddedLocation, term)) inLocation += 1;
    else if (startsWord(record.normalizedContent, term)) inLyrics += 1;
    else if (resemblesTitle(term, record)) guessed += 1;
    else if (term.includes(' ')) return null; // Quoted words must be there exactly.
    else missing += 1;
    if (missing > 0 && (terms.length < 4 || missing > terms.length * 0.3)) return null;
  }

  if (words.length >= LINE_WORDS && startsWord(record.normalizedContent, phrase)) {
    return { score: MATCH_SCORES.lyricLine + closeness, matchedField: 'content' };
  }
  if (inTitle === terms.length) return { score: MATCH_SCORES.titleWords + closeness, matchedField: 'name' };
  if (words.length > 1 && startsWord(record.normalizedContent, phrase)) {
    return { score: MATCH_SCORES.lyricPhrase + closeness, matchedField: 'content' };
  }

  const matchedField = inLyrics > 0 ? 'content' : inTitle + guessed > 0 ? 'name' : 'path';
  const titleShare = (inTitle / terms.length) * 200;
  if (guessed + missing === 0) {
    if (inLyrics === 0) return { score: MATCH_SCORES.location + titleShare, matchedField };
    const run = words.length > 1 ? longestRun(record.normalizedContent, plan) : 0;
    return { score: MATCH_SCORES.scattered + (run / words.length) * 600 + titleShare, matchedField };
  }

  const found = (terms.length - guessed - missing) / terms.length;
  if (terms.length >= 3 && found >= 0.6) {
    const run = Math.max(longestRun(record.normalizedContent, plan), longestRun(title, plan));
    if (missing > 0 && run < LINE_WORDS) return null;
    return { score: MATCH_SCORES.nearlyAll + (run / words.length) * 600 + titleShare, matchedField };
  }
  return missing > 0 ? null : { score: MATCH_SCORES.titleGuess + found * 600, matchedField: 'name' };
}

function stripLrcDecorations(value) {
  return value
    .replace(/^\s*\[(?:ar|al|ti|au|by|length|offset|lr|re|tool|ve|id|#):[^\]]*\]\s*$/gim, '')
    .replace(/(?:\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\])+/g, '')
    .replace(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g, '');
}

function stripLdsongDecorations(value) {
  return value
    .replace(/^\s*#LDSONG\s+\d+\s*$/im, '')
    .replace(/^\s*# Arrangement:.*$/im, '')
    .replace(/^(\s*)\\/gm, '$1');
}

export function createNavigatorPreview(content = '', fileType = 'txt', maxCharacters = 20_000) {
  const normalized = String(content || '')
    .replace(/^\uFEFF/, '')
    .replace(/\0/g, '')
    .replace(/\r\n?/g, '\n');
  const readable = fileType === 'lrc'
    ? stripLrcDecorations(normalized)
    : fileType === 'ldsong'
      ? stripLdsongDecorations(normalized)
      : normalized;
  return readable
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim()
    .slice(0, maxCharacters);
}

const SECTION_LABEL_PATTERNS = createStructureTagPatterns();

/** The sung part of a line: no section label, song detail name, or emphasis marks. */
function stripLineLabels(line) {
  const text = line.replace(/\*\*/g, '').replace(/^\s*#\s*[^:]{1,40}:/, '');
  for (const pattern of SECTION_LABEL_PATTERNS) {
    if (pattern.test(text)) return text.replace(pattern, ' ');
  }
  return text;
}

function normalizeLyrics(content, fileType) {
  if (!content) return '';
  const readable = createNavigatorPreview(content, fileType, Infinity);
  return toSearchableWords(readable.split('\n').map(stripLineLabels).join('\n'));
}

/**
 * Find the line, or pair of lines, that best explains why a song matched.
 * @param {string} text Readable lyrics, such as a preview.
 * @returns {{ lineIndex: number, lineIndexes: number[], words: string[], everywhere: boolean } | null}
 */
export function locateNavigatorMatch(text = '', query = '') {
  const parsed = parseFileNavigatorQuery(query);
  if (parsed.terms.length === 0) return null;
  const plan = getSearchPlan(parsed);
  const lines = String(text || '').split('\n')
    .map((line, lineIndex) => ({ lineIndex, words: toSearchableWords(stripLineLabels(line)) }))
    .filter((line) => line.words.trim());

  const rate = (words) => {
    const matched = plan.terms.filter((term) => startsWord(words, term)).length;
    if (matched === 0) return 0;
    return (startsWord(words, plan.phrase) ? 1000 : 0) + longestRun(words, plan) * 20 + matched * 5;
  };

  let best = null;
  let bestRating = 0;
  lines.forEach((line, position) => {
    const rating = rate(line.words);
    if (rating > bestRating) {
      bestRating = rating;
      best = [line.lineIndex];
    }
    const next = lines[position + 1];
    if (!next || plan.words.length < 2) return;
    const pairRating = rate(`${line.words.trimEnd()}${next.words}`);
    // Two lines only when neither explains the match on its own.
    if (pairRating > bestRating && pairRating > rate(next.words)) {
      bestRating = pairRating;
      best = [line.lineIndex, next.lineIndex];
    }
  });

  return best && {
    lineIndex: best[0],
    lineIndexes: best,
    words: plan.words,
    everywhere: plan.words.length === 1,
  };
}

const HIGHLIGHT_WORD_PATTERN = new RegExp(`[\\p{L}\\p{M}\\p{N}${IGNORED_IN_WORD}]+`, 'gu');

/** Split a line into plain and matched text for display. */
export function getNavigatorHighlightParts(line = '', match = null, lineIndex = 0) {
  if (!match || (!match.everywhere && !match.lineIndexes.includes(lineIndex))) {
    return [{ text: line, highlighted: false }];
  }
  const lastWord = match.words[match.words.length - 1];
  const isMatch = (word) => match.words.some((searched) => (
    word === searched
    // Short words only match in part while they are still being typed.
    || ((searched.length >= 3 || searched === lastWord) && word.startsWith(searched))
  ));

  const parts = [];
  let end = 0;
  for (const found of line.matchAll(HIGHLIGHT_WORD_PATTERN)) {
    if (!isMatch(normalizeNavigatorSearchText(found[0]))) continue;
    if (found.index > end) parts.push({ text: line.slice(end, found.index), highlighted: false });
    parts.push({ text: found[0], highlighted: true });
    end = found.index + found[0].length;
  }
  if (end < line.length || parts.length === 0) parts.push({ text: line.slice(end), highlighted: false });
  return parts;
}

/** Two lines of lyrics for a search result, starting where the match is. */
export function createNavigatorMatchSnippet(content = '', query = '', fileType = 'txt', maxCharacters = 360) {
  const preview = createNavigatorPreview(content, fileType, 80_000);
  if (!preview) return '';

  const lines = preview.split('\n');
  const start = locateNavigatorMatch(preview, query)?.lineIndex ?? 0;
  const snippet = lines.slice(start).map((line) => line.trim()).filter(Boolean).slice(0, 2).join('\n');
  return snippet.length > maxCharacters
    ? `${snippet.slice(0, Math.max(0, maxCharacters - 3)).trimEnd()}...`
    : snippet;
}
