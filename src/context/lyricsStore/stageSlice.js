import { findNavigableLyricLineIndex, isStructureTagLyricLine } from '../../utils/parseLyrics.js';

export const defaultStageSettings = {
  fontStyle: 'Inter',
  // Lyrics grow to fill the screen; the line sizes below set how large each line is next to the others.
  autoFit: true,
  backgroundColor: '#000000',
  backgroundPaint: { type: 'solid', color: '#000000' },
  clearEmptyLyricsScreen: false,
  liveFontSize: 120,
  liveColor: '#FFFFFF',
  liveBold: true,
  liveItalic: false,
  liveUnderline: false,
  liveAllCaps: false,
  liveAlign: 'left',
  liveLetterSpacing: 0,
  liveLineSpacing: 1.1,
  nextFontSize: 66,
  nextColor: '#A1A1AA',
  nextBold: false,
  nextItalic: false,
  nextUnderline: false,
  nextAllCaps: false,
  nextAlign: 'left',
  nextLetterSpacing: 0,
  nextLineSpacing: 1.15,
  showNextLine: true,
  showNextArrow: true,
  nextArrowColor: '#FBBF24',
  prevFontSize: 40,
  prevColor: '#71717A',
  prevBold: false,
  prevItalic: false,
  prevUnderline: false,
  prevAllCaps: false,
  prevAlign: 'left',
  prevLetterSpacing: 0,
  prevLineSpacing: 1.15,
  showPrevLine: true,
  currentSongColor: '#FFFFFF',
  currentSongSize: 34,
  upcomingSongColor: '#A1A1AA',
  upcomingSongSize: 28,
  upcomingSongMode: 'automatic',
  upcomingSongFullScreen: false,
  timerFullScreen: false,
  customMessagesFullScreen: false,
  showTime: true,
  messageScrollSpeed: 3000,
  bottomBarColor: '#FFFFFF',
  bottomBarSize: 34,
  translationLineColor: '#FBBF24',
  maxLinesEnabled: false,
  maxLines: 3,
  minFontSize: 24,
  transitionAnimation: 'slide',
  transitionSpeed: 300
};

// The styling every install started with before auto-fit.
const LEGACY_STAGE_LOOK = {
  fontStyle: 'Bebas Neue',
  backgroundColor: '#000000',
  backgroundPaint: { type: 'solid', color: '#000000' },
  liveFontSize: 120,
  liveColor: '#FFFFFF',
  liveBold: true,
  liveItalic: false,
  liveUnderline: false,
  liveAllCaps: false,
  liveAlign: 'left',
  liveLetterSpacing: 0,
  liveLineSpacing: 1,
  nextFontSize: 72,
  nextColor: '#808080',
  nextBold: false,
  nextItalic: false,
  nextUnderline: false,
  nextAllCaps: false,
  nextAlign: 'left',
  nextLetterSpacing: 0,
  nextLineSpacing: 1,
  showNextLine: true,
  showNextArrow: true,
  nextArrowColor: '#FFA500',
  prevFontSize: 28,
  prevColor: '#404040',
  prevBold: false,
  prevItalic: false,
  prevUnderline: false,
  prevAllCaps: false,
  prevAlign: 'left',
  prevLetterSpacing: 0,
  prevLineSpacing: 1,
  showPrevLine: true,
  currentSongColor: '#FFFFFF',
  currentSongSize: 24,
  upcomingSongColor: '#808080',
  upcomingSongSize: 18,
  bottomBarColor: '#FFFFFF',
  bottomBarSize: 20,
  translationLineColor: '#FBBF24',
};

/**
 * Settings saved before auto-fit existed: an untouched old default becomes the current one,
 * keeping choices that aren't styling. Customised settings keep their look and fixed sizes.
 */
export const normalizeStageSettings = (raw) => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...defaultStageSettings };
  if (typeof raw.autoFit === 'boolean') return raw;

  const lookKeys = Object.keys(LEGACY_STAGE_LOOK);
  const untouched = lookKeys.every((key) => (
    raw[key] === undefined || JSON.stringify(raw[key]) === JSON.stringify(LEGACY_STAGE_LOOK[key])
  ));
  if (!untouched) return { ...raw, autoFit: false };

  const kept = Object.fromEntries(Object.entries(raw).filter(([key]) => !lookKeys.includes(key)));
  return { ...defaultStageSettings, ...kept };
};

export const hasSelectedStageLyricLine = (selectedLine, lyricCount) => (
  Number.isInteger(selectedLine)
  && selectedLine >= 0
  && selectedLine < lyricCount
);

/**
 * The lines the stage shows: the live line (moved off a selected section title when titles
 * are skipped) and the navigable lines either side of it, or null where there is none.
 */
export const getStageLyricLineIndices = (lyrics, selectedLine, { skipSectionTitles = false, sectionTagPhrases } = {}) => {
  const lyricCount = Array.isArray(lyrics) ? lyrics.length : 0;
  if (!hasSelectedStageLyricLine(selectedLine, lyricCount)) {
    return { live: null, previous: null, next: null };
  }

  const live = skipSectionTitles && isStructureTagLyricLine(lyrics[selectedLine], sectionTagPhrases)
    ? findNavigableLyricLineIndex(lyrics, selectedLine + 1, 1, { skipSectionTitles: true, sectionTagPhrases })
      ?? findNavigableLyricLineIndex(lyrics, selectedLine - 1, -1, { skipSectionTitles: true, sectionTagPhrases })
    : selectedLine;
  if (live === null) return { live: null, previous: null, next: null };

  const navigation = { skipSectionTitles, sectionTagPhrases };
  return {
    live,
    previous: findNavigableLyricLineIndex(lyrics, live - 1, -1, navigation),
    next: findNavigableLyricLineIndex(lyrics, live + 1, 1, navigation),
  };
};

const STAGE_REFERENCE_WIDTH = 1920;
const STAGE_REFERENCE_HEIGHT = 1080;
const MIN_STAGE_SCALE_FACTOR = 0.35;

/**
 * Stage sizes are set for a 1920x1080 screen. Scale them by whichever side of this screen is
 * tighter, so the stage keeps the same proportions on a 4K TV, a 4:3 monitor or a portrait
 * tablet instead of clipping or leaving the lyrics tiny.
 */
export const getStageScaleFactor = (width, height) => {
  const widthScale = Number(width) / STAGE_REFERENCE_WIDTH;
  const heightScale = Number(height) / STAGE_REFERENCE_HEIGHT;
  if (!(widthScale > 0) || !(heightScale > 0)) return 1;
  return Math.max(MIN_STAGE_SCALE_FACTOR, Math.min(widthScale, heightScale));
};

// The live line's largest size, as a share of the lyrics area, so a one-word line stays calm.
const MAX_STAGE_LIVE_SHARE = 0.32;

/** The largest auto-fit live line, in pixels, for a lyrics area of this size. */
export const getStageLiveFontCap = (areaWidth, areaHeight) => (
  Math.min(areaHeight, areaWidth * 0.75) * MAX_STAGE_LIVE_SHARE
);

const STAGE_SUPPORT_STEPS = [1, 0.88, 0.77, 0.68, 0.6];
const STAGE_SUPPORT_WEIGHT = 0.4;

/**
 * Sizes the stage lyrics: `live` scales every row, and `support` scales the previous and next
 * rows again on top of it. A long next line would otherwise shrink the line being sung, so the
 * supporting rows may give up size first, when the live line gains more from it than they lose.
 */
export const resolveStageLyricsFit = ({ fitsAt, minLive = 0.1, maxLive = 1, shrinkSupport = true }) => {
  const largestLive = (support) => {
    if (fitsAt({ live: maxLive, support })) return maxLive;
    let low = Math.min(minLive, maxLive);
    let high = maxLive;
    for (let step = 0; step < 9; step += 1) {
      const live = (low + high) / 2;
      if (fitsAt({ live, support })) low = live;
      else high = live;
    }
    return low;
  };

  let best = null;
  for (const support of shrinkSupport ? STAGE_SUPPORT_STEPS : [1]) {
    const live = largestLive(support);
    const score = live * support ** STAGE_SUPPORT_WEIGHT;
    if (!best || score > best.score) best = { live, support, score };
    if (live >= maxLive) break;
  }
  return { live: best.live, support: best.support };
};

/**
 * Where each stage lyric row starts when the wheel rolls to another line, as an offset and scale
 * from its final place. Rows already on screen start from where they were (`previous`), and a new
 * row starts just past its neighbour. Rows then move on one shared progress, so rows that start and
 * finish clear of each other never cross on the way.
 */
export const resolveStageWheelStarts = ({ rows, previous, direction, travel, maxWidth }) => {
  const starts = rows.map((row) => {
    const from = previous.get(row.index);
    if (!from) return null;
    // A line that wraps less at its new size would otherwise start wider than the screen.
    const widest = Math.max(1, maxWidth / Math.max(1, row.width));
    return {
      x: from.anchorX - row.anchorX,
      y: from.centerY - row.centerY,
      scale: Math.min(from.fontSize / row.fontSize, widest),
      entering: false,
    };
  });

  const order = rows.map((_, position) => position);
  if (direction < 0) order.reverse();
  for (const position of order) {
    if (starts[position]) continue;
    const row = rows[position];
    const neighbour = rows[position - direction];
    const neighbourStart = starts[position - direction];
    let y = direction * travel;
    if (direction !== 0 && neighbour && neighbourStart && !neighbourStart.uniform) {
      // Keep the finished gap, measured from the neighbour's starting edge.
      const growth = (neighbour.height * (neighbourStart.scale - 1)) / 2;
      const shift = neighbourStart.y + direction * growth;
      y = direction > 0 ? Math.max(y, shift) : Math.min(y, shift);
      starts[position] = { x: 0, y, scale: 1, entering: true };
    } else {
      starts[position] = { x: 0, y, scale: 1, entering: true, uniform: true };
    }
  }
  return starts.map(({ x, y, scale, entering }) => ({ x, y, scale, entering }));
};

export const shouldClearStageIdleScreen = (clearEmptyLyricsScreen, selectedLine, lyricCount) => (
  Boolean(clearEmptyLyricsScreen)
  && !hasSelectedStageLyricLine(selectedLine, lyricCount)
);

export const createStageSlice = (set) => ({
  stageEnabled: true,
  stageSettings: defaultStageSettings,

  setStageEnabled: (enabled) => set({ stageEnabled: enabled }),
});
