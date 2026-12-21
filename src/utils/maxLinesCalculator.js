/**
 * Max-lines fitting: how a lyric output shrinks a line that would wrap past its max lines.
 *
 * These rules are DOM-free. useMaxLinesFit drives them with measurements taken from a hidden
 * copy of the lyric laid out beside the visible one, at the same width and with the same type.
 */

const DEFAULT_FONT_SIZE = 48;
const DEFAULT_MAX_LINES = 3;
const DEFAULT_MIN_FONT_SIZE = 24;
const DEFAULT_BAND_LINES = 3;

export const MAX_LINES_LIMITS = Object.freeze({ min: 1, max: 10 });
export const MIN_FONT_SIZE_LIMITS = Object.freeze({ min: 12, max: 100 });

const toFiniteNumber = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const clampWhole = (value, { min, max }, fallback) => {
  const number = toFiniteNumber(value);
  if (number === null) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
};

export const normalizeMaxLines = (value) => clampWhole(value, MAX_LINES_LIMITS, DEFAULT_MAX_LINES);

/**
 * Resolves an output's max-lines settings into the limits the fitter works with. The minimum
 * never exceeds the preferred size, so fitting only ever shrinks text.
 *
 * @returns {{ enabled: boolean, maxLines: number, minFontSize: number, preferredFontSize: number }}
 */
export const resolveMaxLinesFit = ({ maxLinesEnabled, maxLines, minFontSize, fontSize } = {}) => {
  const requestedSize = toFiniteNumber(fontSize);
  const preferredFontSize = requestedSize !== null && requestedSize > 0 ? requestedSize : DEFAULT_FONT_SIZE;
  const minimum = clampWhole(minFontSize, MIN_FONT_SIZE_LIMITS, DEFAULT_MIN_FONT_SIZE);

  return {
    enabled: Boolean(maxLinesEnabled),
    maxLines: normalizeMaxLines(maxLines),
    minFontSize: Math.min(minimum, preferredFontSize),
    preferredFontSize,
  };
};

/**
 * Finds the largest whole font size, up to the preferred size, at which a lyric wraps to at
 * most `maxLines` lines. `countLinesAt(size)` lays the lyric out at `size` and counts its lines.
 *
 * Most lyrics fit at the preferred size, which costs one layout. A longer lyric is first tried
 * at the size its line count suggests, then bisected, so a fit costs about log2(range) layouts.
 * Every size returned was measured to fit, except the floor: when even the minimum overflows,
 * the minimum comes back with `truncated` set and the output clamps the lyric to max lines.
 *
 * @param {Object} params
 * @param {number} params.preferredFontSize
 * @param {number} params.minFontSize
 * @param {number} params.maxLines
 * @param {(fontSize: number) => number} params.countLinesAt
 * @returns {{ fontSize: number, fitted: boolean, truncated: boolean }}
 *   `fitted` is set when the lyric was drawn below its preferred size.
 */
export const searchFittingFontSize = ({ preferredFontSize, minFontSize, maxLines, countLinesAt }) => {
  const fits = (fontSize) => (Number(countLinesAt(fontSize)) || 0) <= maxLines;
  const preferredLines = Number(countLinesAt(preferredFontSize)) || 0;

  if (preferredLines <= maxLines) {
    return { fontSize: preferredFontSize, fitted: false, truncated: false };
  }

  const floor = Math.ceil(minFontSize);
  let low = floor;
  let high = Math.ceil(preferredFontSize) - 1;
  if (high < low) {
    return { fontSize: preferredFontSize, fitted: false, truncated: true };
  }

  // Wrapped text grows about in proportion to its size, which makes a close first guess.
  let candidate = Math.min(high, Math.max(low, Math.floor((preferredFontSize * maxLines) / preferredLines)));
  let best = null;
  while (low <= high) {
    if (fits(candidate)) {
      best = candidate;
      low = candidate + 1;
    } else {
      high = candidate - 1;
    }
    candidate = low + Math.floor((high - low) / 2);
  }

  return best === null
    ? { fontSize: floor, fitted: true, truncated: true }
    : { fontSize: best, fitted: true, truncated: false };
};

/**
 * A computed CSS line height in pixels. Chromium reports number line heights in pixels; a bare
 * number is a multiple of the font size, and `normal` is close to 1.2 times it.
 */
export const resolveLineHeightPx = (lineHeight, fontSize) => {
  const value = String(lineHeight ?? '').trim();
  const number = parseFloat(value);
  if (Number.isFinite(number) && number > 0) {
    return value.endsWith('px') ? number : number * fontSize;
  }
  return fontSize * 1.2;
};

/**
 * Lines a stack of lyric blocks wraps to. Each block (a lyric line, or the translation under
 * it) is a run of line boxes of its own line height, so its height over that line height counts
 * its lines. Rounding absorbs whole-pixel layout heights; an empty block draws no lines.
 *
 * @param {Array<{ height: number, lineHeight: number }>} blocks
 */
export const countRenderedLines = (blocks = []) => blocks.reduce((total, { height, lineHeight }) => {
  if (!(height > 0) || !(lineHeight > 0)) return total;
  return total + Math.max(1, Math.round(height / lineHeight));
}, 0);

/**
 * Lines of text a custom-height lyric band is sized for. A locked band follows max lines, and
 * no band asks for more lines than max lines lets a lyric wrap to.
 */
export const resolveBackgroundBandLines = ({
  backgroundBandLockedToMaxLines = false,
  backgroundBandCustomLines,
  maxLinesEnabled = false,
  maxLines,
} = {}) => {
  const maxLinesValue = normalizeMaxLines(maxLines);
  if (maxLinesEnabled && backgroundBandLockedToMaxLines) return maxLinesValue;

  const customLines = toFiniteNumber(backgroundBandCustomLines);
  const lines = customLines !== null && customLines >= 1
    ? Math.round(customLines)
    : (maxLinesEnabled ? maxLinesValue : DEFAULT_BAND_LINES);
  return maxLinesEnabled ? Math.min(lines, maxLinesValue) : lines;
};

// Truncation: a lyric that overflows max lines even at the minimum size is drawn cut short with
// an ellipsis. Only the kept text is rendered. Clipping the full lyric at its box edge let the
// next line show through, because glyphs and shadows extend past their line boxes.

const ELLIPSIS = '…';

const createSegmenter = (granularity) => (
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity })
    : null
);

const splitGraphemes = (text) => {
  const segmenter = createSegmenter('grapheme');
  return segmenter ? Array.from(segmenter.segment(text), ({ segment }) => segment) : Array.from(text);
};

/**
 * The pieces a lyric can be cut between: each word with the spaces and punctuation that follow
 * it. Word boundaries come from the browser's segmenter, so languages written without spaces
 * still break between words.
 */
export const splitTruncationPieces = (text) => {
  const value = String(text ?? '');
  if (!value) return [];

  const segmenter = createSegmenter('word');
  if (!segmenter) return value.match(/\s*\S+\s*/g) || [value];

  const pieces = [];
  let leading = '';
  for (const { segment, isWordLike } of segmenter.segment(value)) {
    if (isWordLike) {
      pieces.push(leading + segment);
      leading = '';
    } else if (pieces.length === 0) {
      leading += segment;
    } else {
      pieces[pieces.length - 1] += segment;
    }
  }
  if (leading) pieces.push(leading);
  return pieces;
};

/** Kept text without trailing spaces or separators, then an ellipsis. */
export const formatTruncatedText = (text) => (
  `${String(text ?? '').replace(/[\s,;:.!?\u2013\u2014-]+$/u, '')}${ELLIPSIS}`
);

const findLongestFittingPrefix = (count, fits) => {
  let low = 1;
  let high = count;
  let best = 0;
  while (low <= high) {
    const candidate = low + Math.floor((high - low) / 2);
    if (fits(candidate)) {
      best = candidate;
      low = candidate + 1;
    } else {
      high = candidate - 1;
    }
  }
  return best;
};

/**
 * Where an overflowing lyric is cut. Blocks (a lyric line, the translation under it) are kept
 * whole while they fit; the block that crosses max lines keeps the lines that remain. When the
 * kept blocks fill max lines exactly, the last of them takes the ellipsis instead.
 *
 * @param {number[]} blockLineCounts - Lines each block wraps to at the minimum size.
 * @returns {null | { keepBlocks: number, cutBlock: number, linesLeft: number }}
 *   null when the blocks already fit.
 */
export const planTruncation = (blockLineCounts, maxLines) => {
  let used = 0;
  for (let index = 0; index < blockLineCounts.length; index += 1) {
    const lines = blockLineCounts[index];
    if (used + lines <= maxLines) {
      used += lines;
      continue;
    }

    const linesLeft = maxLines - used;
    if (linesLeft > 0) return { keepBlocks: index, cutBlock: index, linesLeft };
    for (let previous = index - 1; previous >= 0; previous -= 1) {
      if (blockLineCounts[previous] > 0) {
        return { keepBlocks: previous, cutBlock: previous, linesLeft: blockLineCounts[previous] };
      }
    }
    return { keepBlocks: index, cutBlock: index, linesLeft: maxLines };
  }
  return null;
};

/**
 * The text each block draws once an overflowing lyric is cut to max lines, or null when it
 * fits. The cut block keeps as many whole words as fit with the ellipsis; a single word wider
 * than its lines is cut inside the word.
 *
 * @param {Object} params
 * @param {string[]} params.texts - Each block's full text.
 * @param {number[]} params.blockLineCounts - Lines each block wraps to at the minimum size.
 * @param {number} params.maxLines
 * @param {(blockIndex: number, text: string) => number} params.countLinesOf - Lines `text`
 *   wraps to when drawn as that block at the minimum size.
 * @returns {string[]|null} One entry per drawn block; blocks after the cut are dropped.
 */
export const truncateLyricBlocks = ({ texts, blockLineCounts, maxLines, countLinesOf }) => {
  const plan = planTruncation(blockLineCounts, maxLines);
  if (!plan) return null;

  const fits = (kept) => countLinesOf(plan.cutBlock, formatTruncatedText(kept)) <= plan.linesLeft;
  const pieces = splitTruncationPieces(texts[plan.cutBlock]);
  const keptPieces = findLongestFittingPrefix(pieces.length, (count) => fits(pieces.slice(0, count).join('')));
  let kept = pieces.slice(0, keptPieces).join('');

  if (keptPieces === 0 && pieces.length > 0) {
    const graphemes = splitGraphemes(pieces[0]);
    const keptGraphemes = findLongestFittingPrefix(graphemes.length, (count) => fits(graphemes.slice(0, count).join('')));
    kept = graphemes.slice(0, keptGraphemes).join('');
  }

  return [...texts.slice(0, plan.keepBlocks), formatTruncatedText(kept)];
};
