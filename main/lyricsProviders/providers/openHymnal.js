import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { restoreVerseLineBreaks } from '../../../shared/lyricsParsing/lineSplitting.js';
import { isStructureTag } from '../../../shared/lyricsParsing/structureTags.js';
import { fuzzyMatch, getMeaningfulWords, normalizeSearchText } from '../searchAlgorithm.js';

export const definition = {
  id: 'openHymnal',
  displayName: 'Open Hymnal',
  description: 'Bundled public-domain hymn texts sourced from the Open Hymnal Project.',
  requiresKey: false,
  homepage: 'https://openhymnal.org/',
  supportedFeatures: {
    suggestions: true,
    search: true,
    lyrics: true,
    offline: true,
  },
};

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_DATA_PATH = path.resolve(__dirname, '../../../shared/data/openhymnal-bundle.json');
let cachedDataset = null;
let lastLoadedPath = null;
let searchIndex = [];

// The hymnal is spelled the American way. Many people type "saviour".
const normalizeText = (text) => normalizeSearchText(text)
  .replace(/\b(savi|fav|hon|neighb|lab|splend|col|arm|succ|endeav)our/g, '$1or');
const splitWords = (normalizedText) => normalizedText.split(' ').filter(Boolean);
const STRUCTURED_METADATA_KEYS = new Set(['id', 'title', 'author', 'year', 'meter', 'topics', 'lyrics']);
const REPEATABLE_SECTION_KEYS = new Set(['chorus', 'refrain', 'hook']);
const STRUCTURE_KEY_LABELS = new Map([
  ['adlib', 'Adlibs'],
  ['adlibs', 'Adlibs'],
  ['backingvocals', 'Backing Vocals'],
  ['break', 'Break'],
  ['bridge', 'Bridge'],
  ['chorus', 'Chorus'],
  ['coda', 'Coda'],
  ['endingchorus', 'Ending Chorus'],
  ['finalchorus', 'Final Chorus'],
  ['hook', 'Hook'],
  ['instrumental', 'Instrumental'],
  ['interlude', 'Interlude'],
  ['intro', 'Intro'],
  ['outro', 'Outro'],
  ['outrochorus', 'Outro Chorus'],
  ['postchorus', 'Post-Chorus'],
  ['posthook', 'Post-Hook'],
  ['prechorus', 'Pre-Chorus'],
  ['prehook', 'Pre-Hook'],
  ['rap', 'Rap'],
  ['rapverse', 'Rap Verse'],
  ['refrain', 'Refrain'],
  ['solo', 'Solo'],
  ['spoken', 'Spoken'],
  ['vamp', 'Vamp'],
]);

const normalizeStructureKey = (key) => String(key || '')
  .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
  .replace(/[_-]+/g, ' ')
  .replace(/\s+/g, '')
  .toLowerCase();

const getStructuredSectionLabel = (key) => {
  const label = STRUCTURE_KEY_LABELS.get(normalizeStructureKey(key));
  if (!label) return null;
  return isStructureTag(`[${label}]`) ? label : null;
};

const normalizeLyricBlock = (block) => {
  if (Array.isArray(block)) {
    return block
      .map((line) => String(line || '').trim())
      .filter(Boolean)
      .join('\n');
  }

  return String(block || '').trim();
};

const collectStructuredSections = (entry) => {
  if (!entry) return [];

  const verseBlocks = Array.isArray(entry.lyrics)
    ? entry.lyrics.map(normalizeLyricBlock).filter(Boolean)
    : [];
  const sections = [];
  const repeatedSections = [];
  const trailingSections = [];

  Object.entries(entry).forEach(([key, value]) => {
    if (STRUCTURED_METADATA_KEYS.has(key)) return;

    const label = getStructuredSectionLabel(key);
    if (!label) return;

    const blocks = Array.isArray(value)
      ? value.map(normalizeLyricBlock).filter(Boolean)
      : [normalizeLyricBlock(value)].filter(Boolean);

    blocks.forEach((content, index) => {
      const section = {
        label: blocks.length > 1 ? `${label} ${index + 1}` : label,
        content,
      };
      const normalizedKey = normalizeStructureKey(key);
      if (REPEATABLE_SECTION_KEYS.has(normalizedKey)) {
        repeatedSections.push(section);
      } else {
        trailingSections.push(section);
      }
    });
  });

  verseBlocks.forEach((content, index) => {
    sections.push({
      label: `Verse ${index + 1}`,
      content,
    });
    sections.push(...repeatedSections);
  });

  if (verseBlocks.length === 0) {
    sections.push(...repeatedSections);
  }

  sections.push(...trailingSections);
  return sections;
};

const formatTaggedSections = (sections = []) => sections
  .map(({ label, content }) => `[${label}]\n${content}`)
  .filter(Boolean)
  .join('\n\n');

export const loadDataset = async () => {
  const overridePath = process.env.OPEN_HYMNAL_DATA_PATH || process.env.LYRICDISPLAY_OPEN_HYMNAL_PATH || null;
  let targetPath = overridePath ? path.resolve(overridePath) : DEFAULT_DATA_PATH;

  if (cachedDataset && targetPath === lastLoadedPath) {
    return cachedDataset;
  }

  try {
    const raw = await fs.readFile(targetPath, 'utf8');
    const data = JSON.parse(raw);
    const dataset = Array.isArray(data) ? data : [];
    searchIndex = dataset.map(buildSearchDocument);
    cachedDataset = dataset;
    lastLoadedPath = targetPath;
    console.log(`[openHymnal] Loaded ${dataset.length} hymns`);
    return dataset;
  } catch (error) {
    // Not remembered, so the next search tries to read the file again.
    console.warn('[openHymnal] Failed to load dataset:', error.message);
    return [];
  }
};

const getLyricBlocks = (entry) => collectStructuredSections(entry).map(({ content }) => content);

const buildSearchDocument = (entry) => {
  const title = normalizeText(entry?.title);
  // Section labels are left out: every hymn has a "Verse 1".
  const blocks = getLyricBlocks(entry).map(normalizeText);
  return {
    entry,
    title,
    names: [...new Set(splitWords(`${title} ${normalizeText(entry?.author)}`))],
    titleWords: splitWords(title),
    lyrics: ` ${blocks.join(' ')} `,
    blockWords: blocks.map((block) => new Set(splitWords(block))),
  };
};

// Shows the words around the match. The query was matched without punctuation, so the same words
// are looked for with any punctuation between them.
const buildMatchedSnippet = (entry, query = '') => {
  const content = getLyricBlocks(entry).join(' ').replace(/\s+/g, ' ').trim();
  const words = splitWords(normalizeText(query));
  if (!content || words.length === 0) return '';

  const pattern = words
    .map((word) => Array.from(word).join("['\u2019]?"))
    .join('[^\\p{L}\\p{N}]+');
  const match = new RegExp(pattern, 'iu').exec(content);
  if (!match) return '';

  const start = Math.max(0, match.index - 45);
  const end = Math.min(content.length, match.index + match[0].length + 95);
  const prefix = start > 0 ? '...' : '';
  const suffix = end < content.length ? '...' : '';
  return `${prefix}${content.slice(start, end)}${suffix}`;
};

const normalizeEntry = (entry, match = null) => {
  const firstStanza = Array.isArray(entry?.lyrics) ? entry.lyrics[0] : '';
  const matchedSnippet = match?.query ? buildMatchedSnippet(entry, match.query) : '';
  const snippet = matchedSnippet || (typeof firstStanza === 'string' ? firstStanza.slice(0, 140) : '');
  return {
    id: `${definition.id}:${entry?.id || entry?.title}`,
    provider: definition.id,
    title: entry?.title || 'Untitled Hymn',
    artist: entry?.author || 'Traditional',
    snippet,
    payload: {
      entryId: entry?.id || entry?.title,
    },
    metadata: {
      year: entry?.year ?? null,
      meter: entry?.meter ?? null,
      topics: Array.isArray(entry?.topics) ? entry.topics : [],
      ...(match ? {
        searchMatch: {
          field: match.field,
          score: match.score,
          exactPhrase: Boolean(match.exactPhrase),
        },
      } : {}),
    },
  };
};

// The bundle stores each stanza as one run of text. A loaded hymn gets its line breaks back,
// working over all its stanzas at once since they share a meter. Search keeps the flat text.
const withRestoredLineBreaks = (entry) => {
  const keys = Object.keys(entry).filter((key) => (
    key === 'lyrics' || (!STRUCTURED_METADATA_KEYS.has(key) && getStructuredSectionLabel(key))
  ));
  const blocksByKey = keys.map((key) => (Array.isArray(entry[key]) ? entry[key] : [entry[key]]));
  const runs = blocksByKey.flat().filter((block) => typeof block === 'string' && block.trim() && !block.includes('\n'));
  const restored = restoreVerseLineBreaks(runs);
  const linesByRun = new Map(runs.map((run, index) => [run, restored[index]]));

  const copy = { ...entry };
  keys.forEach((key, index) => {
    copy[key] = blocksByKey[index].map((block) => linesByRun.get(block) || block);
  });
  return copy;
};

const collectText = (entry) => {
  const structured = formatTaggedSections(collectStructuredSections(entry));
  if (structured) return structured;

  const verses = Array.isArray(entry?.lyrics) ? entry.lyrics : [];
  return verses.map(normalizeLyricBlock).filter(Boolean).join('\n\n');
};

// How well the query names this hymn by title and author, from 0 to 1.
const scoreNameMatch = ({ title, titleWords, names }, normalizedQuery, queryWords, meaningfulWords) => {
  if (title === normalizedQuery) return 1;
  if (normalizedQuery.length >= 3 && ` ${title}`.includes(` ${normalizedQuery}`)) return 0.9;
  // "Great Is Thy Faithfulness Carrie Underwood" asks for the hymn, sung by someone else.
  if (titleWords.length >= 2 && ` ${normalizedQuery} `.includes(` ${title} `)) return 0.8;

  // One telling word among small ones ("I live for you") is not enough to go by.
  const words = meaningfulWords.length >= 2 ? meaningfulWords : queryWords;
  const matched = words.filter((word) => names.includes(word) || names.some((name) => (
    (word.length >= 3 && name.startsWith(word))
    || (word.length >= 5 && Math.abs(name.length - word.length) <= 2 && fuzzyMatch(name, word, 0.8) > 0)
  )));
  const coverage = words.length > 0 ? matched.length / words.length : 0;
  return coverage >= 0.75 ? coverage * 0.6 : 0;
};

const scoreLyricMatch = ({ lyrics, blockWords }, normalizedQuery, queryWords, meaningfulWords) => {
  // The last word may still be being typed.
  if (queryWords.length >= 2 && lyrics.includes(` ${normalizedQuery}`)) {
    // Two or three common words in a row can turn up in any hymn.
    const score = queryWords.length >= 4 ? 1 : queryWords.length * 0.25;
    return { field: 'lyrics', score, exactPhrase: queryWords.length >= 4 };
  }

  // Words remembered out of order still belong to one stanza.
  if (meaningfulWords.length < 3) return null;
  const bestRatio = Math.max(0, ...blockWords.map((words) => (
    meaningfulWords.filter((word) => words.has(word)).length / meaningfulWords.length
  )));
  if (bestRatio < 0.8) return null;

  return {
    field: 'lyrics',
    score: 0.45 + (bestRatio * 0.25),
    exactPhrase: false,
  };
};

export async function search(query, { limit = 10 } = {}) {
  const dataset = await loadDataset();
  const normalizedQuery = normalizeText(query);
  if (!normalizedQuery) {
    return { results: dataset.slice(0, limit).map((entry) => normalizeEntry(entry)), errors: [] };
  }
  if (!dataset.length) {
    return { results: [], errors: ['Open Hymnal dataset is unavailable.'] };
  }

  const queryWords = splitWords(normalizedQuery);
  const meaningfulWords = [...new Set(getMeaningfulWords(normalizedQuery))];

  const matches = [];
  searchIndex.forEach((document) => {
    const nameScore = scoreNameMatch(document, normalizedQuery, queryWords, meaningfulWords);
    const lyricMatch = scoreLyricMatch(document, normalizedQuery, queryWords, meaningfulWords);
    if (!nameScore && !lyricMatch) return;

    matches.push({
      entry: document.entry,
      // A hymn's own name comes first, then its words.
      rank: Math.max(nameScore, (lyricMatch?.score || 0) * 0.95),
      match: { ...(lyricMatch || { field: 'metadata', score: nameScore, exactPhrase: false }), query },
    });
  });

  const results = matches
    .sort((a, b) => (b.rank - a.rank) || String(a.entry?.title || '').localeCompare(String(b.entry?.title || '')))
    .slice(0, limit)
    .map(({ entry, match }) => normalizeEntry(entry, match));
  return { results, errors: [] };
}

export async function getLyrics({ payload }) {
  if (!payload?.entryId) {
    throw new Error('Open Hymnal entry id missing.');
  }

  const dataset = await loadDataset();
  const target = dataset.find(
    (entry) => entry.id === payload.entryId || entry.title === payload.entryId,
  );

  if (!target) {
    throw new Error('Open Hymnal entry not found.');
  }

  const content = collectText(withRestoredLineBreaks(target));
  if (!content) {
    throw new Error('Open Hymnal entry has no lyric text.');
  }

  return {
    provider: definition.id,
    title: target.title || 'Untitled Hymn',
    artist: target.author || 'Traditional',
    year: target.year || null,
    content,
    sourceUrl: 'https://openhymnal.org/',
    metadata: {
      meter: target.meter || null,
      year: target.year || null,
      topics: target.topics || [],
    },
  };
}
