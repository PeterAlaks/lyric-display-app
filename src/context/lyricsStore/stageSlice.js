import { findNavigableLyricLineIndex, isStructureTagLyricLine } from '../../utils/parseLyrics.js';

export const defaultStageSettings = {
  fontStyle: 'Bebas Neue',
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
  upcomingSongMode: 'automatic',
  upcomingSongFullScreen: false,
  timerFullScreen: false,
  customMessagesFullScreen: false,
  showTime: true,
  messageScrollSpeed: 3000,
  bottomBarColor: '#FFFFFF',
  bottomBarSize: 20,
  translationLineColor: '#FBBF24',
  maxLinesEnabled: false,
  maxLines: 3,
  minFontSize: 24,
  transitionAnimation: 'slide',
  transitionSpeed: 300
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

export const shouldClearStageIdleScreen = (clearEmptyLyricsScreen, selectedLine, lyricCount) => (
  Boolean(clearEmptyLyricsScreen)
  && !hasSelectedStageLyricLine(selectedLine, lyricCount)
);

export const createStageSlice = (set) => ({
  stageEnabled: true,
  stageSettings: defaultStageSettings,

  setStageEnabled: (enabled) => set({ stageEnabled: enabled }),
});
