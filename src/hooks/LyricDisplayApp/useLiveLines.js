import useLyricsStore from '../../context/LyricsStore';
import { useKeyboardNavigationPreferences, useLyricsState, useOutputState } from '../useStoreSelectors';
import { findNavigableLyricLineIndex, getLineOutputText } from '../../utils/parseLyrics';

const flattenLine = (line) => getLineOutputText(line).replace(/\s+/g, ' ').trim();

/** The line on the outputs now, and the lines the previous and next cues move to. */
export default function useLiveLines() {
  const { lyrics, selectedLine } = useLyricsState();
  const { isOutputOn } = useOutputState();
  const { skipSectionTitlesOnKeyboard } = useKeyboardNavigationPreferences();
  const sectionTagPhrases = useLyricsStore((state) => state.lyricsParsingOptions.groupingConfig.sectionTagPhrases);

  const hasSelection = Number.isInteger(selectedLine) && selectedLine >= 0 && selectedLine < lyrics.length;
  const findLine = (startIndex, direction) => {
    if (startIndex < 0 || startIndex >= lyrics.length) return null;
    const index = findNavigableLyricLineIndex(lyrics, startIndex, direction, {
      skipSectionTitles: skipSectionTitlesOnKeyboard,
      sectionTagPhrases,
    });
    return index === selectedLine ? null : index ?? null;
  };
  const nextIndex = findLine(hasSelection ? selectedLine + 1 : 0, 1);

  return {
    isOutputOn,
    liveText: hasSelection ? flattenLine(lyrics[selectedLine]) : '',
    nextText: nextIndex !== null ? flattenLine(lyrics[nextIndex]) : '',
    nextIndex,
    previousIndex: hasSelection ? findLine(selectedLine - 1, -1) : null,
  };
}
