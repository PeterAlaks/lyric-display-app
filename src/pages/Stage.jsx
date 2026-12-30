import React, { useEffect, useLayoutEffect, useRef, useState, useCallback } from 'react';
import { AnimatePresence, animate, motion } from 'framer-motion';
import { useLocation } from 'react-router-dom';
import { useLyricsState, useOutputState, useStageSettings, useSetlistState, useIndividualOutputState, useKeyboardNavigationPreferences } from '../hooks/useStoreSelectors';
import useSocket from '../hooks/useSocket';
import { getLineOutputText } from '../utils/parseLyrics';
import { logDebug } from '../utils/logger';
import { ChevronRight } from 'lucide-react';
import { normalizeStageMessages } from '../../shared/stageMessages.js';
import { getAdjacentSetlistItem } from '../../shared/setlistNavigation.js';
import { TIMER_STORAGE_KEY, getTimerDisplay, isTimerVisiblyActive, normalizeTimerState } from '../utils/timerUtils';
import { paintToCss } from '../utils/paint';
import { toViewportLength } from '../utils/outputLabels';
import { readPersistentStorageItem } from '../utils/persistentStorage';
import {
  getStageLiveFontCap,
  getStageLyricLineIndices,
  getStageScaleFactor,
  hasSelectedStageLyricLine,
  resolveStageLyricsFit,
  resolveStageWheelStarts,
  shouldClearStageIdleScreen,
} from '../context/lyricsStore/stageSlice';
import ProjectionExitHint from '../components/ProjectionExitHint';
import useLyricsStore from '../context/LyricsStore';
import { getFormattingLocale, t } from '../lib/i18n';

const MIN_AUTO_FIT_FONT_SIZE = 12;

const useAutoFitText = (text, options = {}) => {
  const {
    minFontSize = 48,
    maxFontSize = null,
    widthRatio = 0.98,
    heightRatio = 0.95,
    allowWrap = true,
    enabled = true,
    fontKey = '',
  } = options;

  const [containerEl, setContainerEl] = useState(null);
  const [textEl, setTextEl] = useState(null);
  const containerRef = useCallback((node) => {
    setContainerEl(node);
  }, []);
  const textRef = useCallback((node) => {
    setTextEl(node);
  }, []);

  useLayoutEffect(() => {
    if (!enabled || !containerEl || !textEl) return undefined;

    const fit = () => {
      const availableWidth = containerEl.clientWidth * widthRatio;
      const availableHeight = containerEl.clientHeight * heightRatio;
      if (availableWidth <= 0 || availableHeight <= 0) return;

      textEl.style.display = 'inline-block';
      textEl.style.width = 'auto';
      textEl.style.maxWidth = allowWrap ? `${availableWidth}px` : 'none';
      textEl.style.whiteSpace = allowWrap ? 'normal' : 'nowrap';
      textEl.style.wordBreak = allowWrap ? 'break-word' : 'normal';
      const fitsAt = (fontSize) => {
        textEl.style.fontSize = `${fontSize}px`;
        // Layout dimensions stay accurate while Framer Motion scales an
        // ancestor. getBoundingClientRect() includes that transient transform
        // and can otherwise make the fitted text too large.
        const measuredWidth = textEl.scrollWidth;
        const measuredHeight = textEl.scrollHeight;
        const widthFits = measuredWidth <= availableWidth + 1;
        const heightFits = measuredHeight <= availableHeight + 1;
        return heightFits && widthFits;
      };

      let best = minFontSize;
      if (!fitsAt(minFontSize)) {
        // minFontSize is where growth starts, not a floor: on a narrow screen a timer held at
        // it lost its hours off both sides. Shrink until it fits instead.
        let low = MIN_AUTO_FIT_FONT_SIZE;
        let high = minFontSize - 1;
        best = MIN_AUTO_FIT_FONT_SIZE;
        while (low <= high) {
          const mid = Math.floor((low + high) / 2);
          if (fitsAt(mid)) {
            best = mid;
            low = mid + 1;
          } else {
            high = mid - 1;
          }
        }
        textEl.style.fontSize = `${best}px`;
        return;
      }

      let high = Number.isFinite(maxFontSize) && maxFontSize > minFontSize
        ? Math.floor(maxFontSize)
        : minFontSize;

      if (!(Number.isFinite(maxFontSize) && maxFontSize > minFontSize)) {
        // Grow until it no longer fits to avoid a fixed upper cap.
        while (fitsAt(high) && high < 32768) {
          best = high;
          high *= 2;
        }
      }

      let low = best;
      while (low <= high) {
        const mid = Math.floor((low + high) / 2);
        if (fitsAt(mid)) {
          best = mid;
          low = mid + 1;
        } else {
          high = mid - 1;
        }
      }

      textEl.style.fontSize = `${best}px`;
    };

    let frameId = null;
    let cancelled = false;
    const scheduleFit = () => {
      if (cancelled) return;
      if (frameId) window.cancelAnimationFrame(frameId);
      frameId = window.requestAnimationFrame(() => {
        frameId = null;
        if (!cancelled) fit();
      });
    };

    // Fit during the layout pass for a correct first frame, then once more on
    // the next animation frame after surrounding layout has settled.
    fit();
    scheduleFit();

    const resizeObserver = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(scheduleFit);

    resizeObserver?.observe(containerEl);
    window.addEventListener('resize', scheduleFit);

    const fontSet = document.fonts;
    const handleFontsLoaded = () => scheduleFit();
    fontSet?.ready?.then?.(handleFontsLoaded).catch?.(() => {});
    fontSet?.addEventListener?.('loadingdone', handleFontsLoaded);

    return () => {
      cancelled = true;
      if (frameId) window.cancelAnimationFrame(frameId);
      resizeObserver?.disconnect();
      window.removeEventListener('resize', scheduleFit);
      fontSet?.removeEventListener?.('loadingdone', handleFontsLoaded);
    };
  }, [containerEl, textEl, text, minFontSize, maxFontSize, widthRatio, heightRatio, allowWrap, enabled, fontKey]);

  return { containerRef, textRef };
};

// The smallest share of their set size the lyric rows shrink to so they fit the lyrics area.
const MIN_STAGE_LYRICS_FIT = 0.3;
const MIN_STAGE_AUTO_FIT = 0.1;
const FULL_STAGE_LYRICS_FIT = { live: 1, support: 1 };

const TABULAR_FIGURES = { fontVariantNumeric: 'tabular-nums', fontFeatureSettings: '"tnum" 1, "lnum" 1' };

const STAGE_WHEEL_EASE = [0.22, 1, 0.36, 1];

const createStageWheel = () => ({ line: null, rows: [], from: new Map(), progress: 1, animation: null });

/** A row's finished place in the lyrics area; layout offsets ignore the wheel's own transforms. */
const measureStageWheelRow = (area, { index, align, fontSize }) => {
  const row = area.querySelector(`[data-stage-row="${index}"]`);
  const text = row?.querySelector('[data-stage-row-text]');
  if (!text) return null;
  const origin = align === 'left' ? 0 : (align === 'right' ? 1 : 0.5);
  return {
    index,
    fontSize,
    text,
    arrow: row.querySelector('[data-stage-row-arrow]'),
    origin,
    width: text.offsetWidth,
    height: text.offsetHeight,
    anchorX: row.offsetLeft + text.offsetLeft + text.offsetWidth * origin,
    centerY: row.offsetTop + text.offsetTop + text.offsetHeight / 2,
    start: { x: 0, y: 0, scale: 1, entering: false },
  };
};

const applyStageWheel = (wheel, progress) => {
  const remaining = 1 - progress;
  wheel.progress = progress;
  for (const { text, arrow, origin, start } of wheel.rows) {
    const move = `translate(${start.x * remaining}px, ${start.y * remaining}px)`;
    text.style.transformOrigin = `${origin * 100}% 50%`;
    text.style.transform = remaining > 0 ? `${move} scale(${1 + (start.scale - 1) * remaining})` : '';
    if (!arrow) continue;
    // The arrow comes in with a new row, and fades in beside a line that was already on screen.
    arrow.style.transform = start.entering && remaining > 0 ? move : '';
    arrow.style.opacity = start.entering ? '' : String(progress);
  }
};

/** Where each row is on screen right now, part-way through a roll or at rest. */
const readStageWheel = ({ rows, progress }) => new Map(rows.map(({ index, anchorX, centerY, fontSize, start }) => [index, {
  anchorX: anchorX + start.x * (1 - progress),
  centerY: centerY + start.y * (1 - progress),
  fontSize: fontSize * (1 + (start.scale - 1) * (1 - progress)),
}]));

const IDLE_STAGE_TIMER = { running: false, paused: false, endTime: null, remaining: null };

// The control window already holds the timer and messages the stage window is sent, so a
// preview drawn there starts from them instead of waiting for a socket update.
const readControlTimerState = () => {
  try {
    const raw = readPersistentStorageItem(TIMER_STORAGE_KEY);
    return raw ? normalizeTimerState(JSON.parse(raw)) : IDLE_STAGE_TIMER;
  } catch {
    return IDLE_STAGE_TIMER;
  }
};

const readControlStageMessages = () => {
  try {
    return normalizeStageMessages(JSON.parse(sessionStorage.getItem('stage_custom_messages') || '[]'));
  } catch {
    return [];
  }
};

/**
 * Everything the stage display draws, driven by the store and stage events. The /stage window
 * wraps it with its socket; previews render it directly and pass the screen size they draw.
 */
export function StageOutputFrame({
  preview = false,
  viewport = null,
  readControlState = false,
  isProjectionMode = false,
  showProjectionExitHint = false,
  className = 'relative h-full w-full overflow-hidden flex flex-col',
}) {
  const { lyrics, selectedLine, lyricsFileName, lyricsSource } = useLyricsState();
  const activeSetlistItemId = lyricsSource?.setlistItemId || null;
  const { isOutputOn } = useOutputState();
  const { settings: stageSettings } = useStageSettings();
  const { setlistFiles } = useSetlistState();
  const { stageEnabled } = useIndividualOutputState();
  const { skipSectionTitlesOnKeyboard } = useKeyboardNavigationPreferences();

  const sectionTagPhrases = useLyricsStore(
    (state) => state.lyricsParsingOptions.groupingConfig.sectionTagPhrases,
  );

  const [currentTime, setCurrentTime] = useState(new Date());
  const [currentMessageIndex, setCurrentMessageIndex] = useState(0);
  const [customMessages, setCustomMessages] = useState(() => (readControlState ? readControlStageMessages() : []));
  const [timerState, setTimerState] = useState(() => (readControlState ? readControlTimerState() : IDLE_STAGE_TIMER));
  const [upcomingSongUpdateTrigger, setUpcomingSongUpdateTrigger] = useState(0);

  useEffect(() => {
    const handleStageTimerUpdate = (event) => {
      const detail = event.detail;
      logDebug('Stage: Received timer update via custom event:', detail);

      if (detail && detail.type === 'upcomingSongUpdate') {
        logDebug('Stage: Processing upcoming song update:', detail);

        if (detail.customName !== undefined) {
          sessionStorage.setItem('stage_custom_upcoming_song_name', detail.customName);
        }

        setUpcomingSongUpdateTrigger(prev => prev + 1);
      } else {
        setTimerState(detail);
      }
    };

    const handleStageMessagesUpdate = (event) => {
      logDebug('Stage: Received messages update via custom event:', event.detail);
      setCustomMessages(normalizeStageMessages(event.detail));
    };

    const handleUpcomingSongUpdate = (event) => {
      logDebug('Stage: Received upcoming song update via custom event:', event.detail);

      if (event.detail && event.detail.customName !== undefined) {
        sessionStorage.setItem('stage_custom_upcoming_song_name', event.detail.customName);
      }

      setUpcomingSongUpdateTrigger(prev => prev + 1);
    };

    window.addEventListener('stage-timer-update', handleStageTimerUpdate);
    window.addEventListener('stage-messages-update', handleStageMessagesUpdate);
    window.addEventListener('stage-upcoming-song-update', handleUpcomingSongUpdate);

    return () => {
      window.removeEventListener('stage-timer-update', handleStageTimerUpdate);
      window.removeEventListener('stage-messages-update', handleStageMessagesUpdate);
      window.removeEventListener('stage-upcoming-song-update', handleUpcomingSongUpdate);
    };
  }, []);

  const {
    fontStyle = 'Inter',
    autoFit = false,
    backgroundColor = '#000000',
    backgroundPaint,
    clearEmptyLyricsScreen = false,

    liveFontSize = 120,
    liveColor = '#FFFFFF',
    liveBold = true,
    liveItalic = false,
    liveUnderline = false,
    liveAllCaps = false,
    liveAlign = 'left',
    liveLetterSpacing = 0,
    liveLineSpacing = 1,

    nextFontSize = 72,
    nextColor = '#808080',
    nextBold = false,
    nextItalic = false,
    nextUnderline = false,
    nextAllCaps = false,
    nextAlign = 'left',
    nextLetterSpacing = 0,
    nextLineSpacing = 1,
    showNextLine = true,
    showNextArrow = true,
    nextArrowColor = '#FFA500',

    prevFontSize = 28,
    prevColor = '#404040',
    prevBold = false,
    prevItalic = false,
    prevUnderline = false,
    prevAllCaps = false,
    prevAlign = 'left',
    prevLetterSpacing = 0,
    prevLineSpacing = 1,
    showPrevLine = true,

    currentSongColor = '#FFFFFF',
    currentSongSize = 24,
    upcomingSongColor = '#808080',
    upcomingSongSize = 18,

    showTime = true,
    messageScrollSpeed = 3000,
    bottomBarColor = '#FFFFFF',
    bottomBarSize = 20,

    translationLineColor = '#FBBF24',

    maxLinesEnabled = false,
    maxLines = 3,
    minFontSize = 24,

    transitionAnimation = 'slide',
    transitionSpeed = 300,

    upcomingSongMode = 'automatic',
    upcomingSongFullScreen = false,
    timerFullScreen = false,
    customMessagesFullScreen = false,
  } = stageSettings;

  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(new Date());
    }, 1000);

    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    setCurrentMessageIndex((prev) => {
      if (customMessages.length === 0) return 0;
      if (prev < customMessages.length) return prev;
      return prev % customMessages.length;
    });
  }, [customMessages]);

  useEffect(() => {
    if (customMessages.length <= 1) return;

    const intervalMs = Number.isFinite(Number(messageScrollSpeed))
      ? Math.min(10000, Math.max(1000, Number(messageScrollSpeed)))
      : 3000;

    const interval = setInterval(() => {
      setCurrentMessageIndex((prev) => (prev + 1) % customMessages.length);
    }, intervalMs);

    return () => clearInterval(interval);
  }, [customMessages, messageScrollSpeed]);

  const [timerDisplay, setTimerDisplay] = useState(null);

  useEffect(() => {
    if (!timerState.running && !timerState.paused && !timerState.finished) {
      setTimerDisplay(timerState.remaining || null);
      return;
    }

    const updateTimerDisplay = () => {
      const now = Date.now();
      setTimerDisplay(getTimerDisplay(timerState, now));
    };

    updateTimerDisplay();
    const interval = setInterval(updateTimerDisplay, 1000);

    return () => clearInterval(interval);
  }, [timerState]);

  const getLineText = (index) => {
    if (index < 0 || index >= lyrics.length) return '';
    return getLineOutputText(lyrics[index], 'stage') || '';
  };

  const formatTime = (date) => {
    return date.toLocaleTimeString(getFormattingLocale() || 'en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    });
  };

  // `leading` sits at the start of the first line, so it stays beside the words when they wrap.
  const renderLineContent = (text, lineType = 'live', sourceLineIndex = null, leading = null) => {

    const getEmphasisStyles = () => {
      const styles = {};

      const boldValue = lineType === 'live'
        ? liveBold
        : lineType === 'next'
          ? nextBold
          : prevBold;
      styles.fontWeight = boldValue ? 'bold' : 'normal';

      if (lineType === 'live') {
        if (liveItalic) styles.fontStyle = 'italic';
        if (liveUnderline) styles.textDecoration = 'underline';
      } else if (lineType === 'next') {
        if (nextItalic) styles.fontStyle = 'italic';
        if (nextUnderline) styles.textDecoration = 'underline';
      } else if (lineType === 'prev') {
        if (prevItalic) styles.fontStyle = 'italic';
        if (prevUnderline) styles.textDecoration = 'underline';
      }

      return styles;
    };

    const shouldApplyAllCaps = () => {
      if (lineType === 'live') return liveAllCaps;
      if (lineType === 'next') return nextAllCaps;
      if (lineType === 'prev') return prevAllCaps;
      return false;
    };

    const emphasisStyles = getEmphasisStyles();
    const applyAllCaps = shouldApplyAllCaps();

    if (text.includes('\n')) {
      const lines = text.split('\n');

      const lineObj = (sourceLineIndex >= 0 && sourceLineIndex < lyrics.length) ? lyrics[sourceLineIndex] : null;
      const isTranslationGroup = lineObj?.type === 'group' && lines.length === 2;

      const currentLineSpacing = lineType === 'live'
        ? liveLineSpacing
        : lineType === 'next'
          ? nextLineSpacing
          : prevLineSpacing;

      return (
        <div style={{ lineHeight: currentLineSpacing ?? 1 }}>
          {lines.map((lineText, index) => {
            const isTranslationLine = isTranslationGroup && index > 0;
            const lineDisplayText = isTranslationLine
              ? lineText.replace(/^[\[({<]|[\])}>\s]*$/g, '').trim()
              : lineText;

            const displayText = applyAllCaps ? lineDisplayText.toUpperCase() : lineDisplayText;

            const shouldUseTranslationColor = isTranslationLine && lineType === 'live';

            return (
              <div
                key={index}
                style={{
                  color: shouldUseTranslationColor ? (translationLineColor || '#FBBF24') : 'inherit',
                  fontSize: isTranslationLine ? '0.8em' : '1em',
                  lineHeight: currentLineSpacing ?? 1,
                  ...(index === 0 ? emphasisStyles : { fontWeight: emphasisStyles.fontWeight }),
                }}
              >
                {index === 0 && leading}
                {displayText}
              </div>
            );
          })}
        </div>
      );
    }

    const displayText = applyAllCaps ? text.toUpperCase() : text;
    return leading ? <>{leading}{displayText}</> : displayText;
  };

  const [windowScaleFactor, setWindowScaleFactor] = useState(1);

  useEffect(() => {
    if (viewport) return undefined;
    const updateScale = () => setWindowScaleFactor(getStageScaleFactor(window.innerWidth, window.innerHeight));
    updateScale();
    window.addEventListener('resize', updateScale);
    return () => window.removeEventListener('resize', updateScale);
  }, [viewport]);

  const scaleFactor = viewport ? getStageScaleFactor(viewport.width, viewport.height) : windowScaleFactor;

  const responsiveLiveFontSize = liveFontSize * scaleFactor;
  const responsiveNextFontSize = nextFontSize * scaleFactor;
  const responsivePrevFontSize = prevFontSize * scaleFactor;
  const responsiveCurrentSongSize = currentSongSize * scaleFactor;
  const responsiveUpcomingSongSize = upcomingSongSize * scaleFactor;
  const responsiveBottomBarSize = bottomBarSize * scaleFactor;

  const {
    live: effectiveCurrentLine,
    previous: previousLine,
    next: nextLine,
  } = getStageLyricLineIndices(lyrics, selectedLine, {
    skipSectionTitles: skipSectionTitlesOnKeyboard,
    sectionTagPhrases,
  });
  const hasSelectedLyricLine = hasSelectedStageLyricLine(effectiveCurrentLine, lyrics.length);
  const isVisible = Boolean((preview || (isOutputOn && stageEnabled)) && hasSelectedLyricLine);
  const shouldClearIdleScreen = shouldClearStageIdleScreen(
    clearEmptyLyricsScreen,
    effectiveCurrentLine,
    lyrics.length
  );

  const getUpcomingSongName = useCallback(() => {

    if (upcomingSongMode === 'custom') {
      const customName = sessionStorage.getItem('stage_custom_upcoming_song_name');
      if (customName && customName.trim()) {
        return customName.trim();
      }
    }

    if (!setlistFiles || setlistFiles.length === 0) {
      return t('Not Available');
    }

    if (!lyricsFileName && !activeSetlistItemId) {
      return t('Not Available');
    }

    const { currentIndex, item: nextSong, atBoundary } = getAdjacentSetlistItem(
      setlistFiles,
      { setlistItemId: activeSetlistItemId, lyricsFileName },
      1,
    );

    if (atBoundary) return 'End of setlist';
    if (currentIndex === -1 || !nextSong) {
      return t('Not Available');
    }

    return nextSong.displayName || nextSong.originalName || t('Not Available');
  }, [setlistFiles, lyricsFileName, activeSetlistItemId, upcomingSongMode, upcomingSongUpdateTrigger]);

  const upcomingSongName = getUpcomingSongName();
  const upcomingSong = t('Upcoming Song: {0}', [upcomingSongName]);
  const currentMessage = customMessages.length > 0 ? customMessages[currentMessageIndex] : null;
  const currentMessageText = currentMessage?.text || currentMessage || '';
  const hasTimerCountdown = Boolean(timerDisplay) && isTimerVisiblyActive(timerState, currentTime.getTime());
  const shouldShowTimerFallbackTime = !hasTimerCountdown && Boolean(showTime);
  const shouldShowTimerFullScreen = Boolean(timerFullScreen) && (hasTimerCountdown || shouldShowTimerFallbackTime);
  const fullScreenTimerLabel = hasTimerCountdown ? (timerState.label || timerState.display?.label || 'Time Left') : 'Current Time';
  const fullScreenTimerValue = hasTimerCountdown ? timerDisplay : formatTime(currentTime);
  const fullScreenTimerLabelFontSize = `clamp(1.5rem, ${toViewportLength(viewport, 'vh', 3.2)}, 3.5rem)`;
  const hasFullScreenStageContent = Boolean(
    upcomingSongFullScreen
    || shouldShowTimerFullScreen
    || (customMessagesFullScreen && currentMessage)
  );

  const { containerRef: upcomingSongFullScreenContainerRef, textRef: upcomingSongFullScreenTextRef } = useAutoFitText(
    upcomingSongName,
    {
      minFontSize: 72,
      widthRatio: 0.985,
      heightRatio: 0.97,
      allowWrap: true,
      enabled: upcomingSongFullScreen,
      fontKey: fontStyle,
    }
  );

  const { containerRef: timerFullScreenContainerRef, textRef: timerFullScreenTextRef } = useAutoFitText(
    fullScreenTimerValue,
    {
      minFontSize: 140,
      widthRatio: 0.985,
      heightRatio: 0.992,
      allowWrap: false,
      enabled: shouldShowTimerFullScreen,
      fontKey: fontStyle,
    }
  );

  const { containerRef: messageFullScreenContainerRef, textRef: messageFullScreenTextRef } = useAutoFitText(
    currentMessageText,
    {
      minFontSize: 64,
      widthRatio: 0.985,
      heightRatio: 0.97,
      allowWrap: true,
      enabled: customMessagesFullScreen && Boolean(currentMessageText),
      fontKey: fontStyle,
    }
  );

  const currentLineText = getLineText(effectiveCurrentLine);
  const isCurrentLineLong = currentLineText.length > 65;
  const nextLineEnabled = showNextLine ?? true;
  const prevLineEnabled = showPrevLine ?? true;
  const shouldShowPrevLine = prevLineEnabled && previousLine !== null && !isCurrentLineLong;
  const shouldShowNextLine = nextLineEnabled && nextLine !== null;
  const shouldExpandCurrentLine = !nextLineEnabled || !prevLineEnabled;

  const getTextAlign = (align) => {
    if (align === 'left') return 'left';
    if (align === 'right') return 'right';
    return 'center';
  };

  const getJustifyContent = (align) => {
    if (align === 'left') return 'flex-start';
    if (align === 'right') return 'flex-end';
    return 'center';
  };

  const stageTransitionMs = Math.min(1000, Math.max(100, Number(transitionSpeed) || 300));
  const stageTransitionSeconds = stageTransitionMs / 1000;
  const wheelTravelDistance = Math.max(36, responsiveLiveFontSize * 0.45);
  const stageLyricRows = [
    ...(shouldShowPrevLine ? [{ index: previousLine, role: 'prev' }] : []),
    ...(effectiveCurrentLine !== null ? [{ index: effectiveCurrentLine, role: 'live' }] : []),
    ...(shouldShowNextLine ? [{ index: nextLine, role: 'next' }] : []),
  ];

  // Kept in state, not an effect-updated ref: sizing the new line re-renders before the frame
  // paints, and the lines rolling away must still know which way to go.
  const [lineChange, setLineChange] = useState({ line: effectiveCurrentLine, rows: [], direction: 0, jump: false });
  const rowIndices = stageLyricRows.map((row) => row.index);
  if (lineChange.line !== effectiveCurrentLine) {
    setLineChange({
      line: effectiveCurrentLine,
      rows: rowIndices,
      direction: lineChange.line === null || effectiveCurrentLine === null ? 0 : Math.sign(effectiveCurrentLine - lineChange.line),
      jump: !lineChange.rows.some((index) => rowIndices.includes(index)),
    });
  } else if (lineChange.rows.join() !== rowIndices.join()) {
    setLineChange({ ...lineChange, rows: rowIndices });
  }

  const [lyricsFit, setLyricsFit] = useState(FULL_STAGE_LYRICS_FIT);
  const lyricsAreaRef = useRef(null);
  const lyricsMeasureRef = useRef(null);

  const getStageLyricRowConfig = (role, fit = lyricsFit) => {
    if (role === 'prev') {
      return {
        align: prevAlign,
        bold: prevBold,
        color: prevColor,
        fontSize: responsivePrevFontSize * fit.live * fit.support,
        italic: prevItalic,
        letterSpacing: prevLetterSpacing,
        lineSpacing: prevLineSpacing,
        minHeight: autoFit ? 0 : responsivePrevFontSize * fit.live * fit.support * 1.5,
        underline: prevUnderline,
        verticalAlign: 'center',
      };
    }

    if (role === 'next') {
      return {
        align: nextAlign,
        bold: nextBold,
        color: nextColor,
        fontSize: responsiveNextFontSize * fit.live * fit.support,
        italic: nextItalic,
        letterSpacing: nextLetterSpacing,
        lineSpacing: nextLineSpacing,
        minHeight: autoFit ? 0 : responsiveNextFontSize * fit.live * fit.support * 1.5,
        underline: nextUnderline,
        verticalAlign: 'flex-start',
      };
    }

    return {
      align: liveAlign,
      bold: liveBold,
      color: liveColor,
      fontSize: responsiveLiveFontSize * fit.live,
      italic: liveItalic,
      letterSpacing: liveLetterSpacing,
      lineSpacing: liveLineSpacing,
      minHeight: autoFit ? 0 : responsiveLiveFontSize * fit.live * 1.5,
      underline: liveUnderline,
      verticalAlign: 'center',
    };
  };

  const getStageLyricTextStyle = (config) => ({
    fontStyle: config.italic ? 'italic' : 'normal',
    fontWeight: config.bold ? 'bold' : 'normal',
    letterSpacing: config.letterSpacing ? `${config.letterSpacing}px` : undefined,
    lineHeight: config.lineSpacing ?? 1,
    textAlign: getTextAlign(config.align),
    textDecoration: config.underline ? 'underline' : 'none',
    ...(autoFit ? { textWrap: 'balance', overflowWrap: 'break-word' } : {}),
  });

  const lyricRowGapClass = shouldExpandCurrentLine || autoFit ? '' : 'gap-4 sm:gap-6 md:gap-8';
  const lyricRowGapStyle = autoFit ? { gap: `${36 * scaleFactor}px` } : undefined;

  const stageLyricRowsKey = stageLyricRows.map((row) => `${row.role}:${row.index}`).join('|');

  // Size the rows to the lyrics area before the frame paints, on an unanimated copy of them (the
  // visible ones are mid-transition). Auto-fit grows them to fill it, wrapping between words only;
  // fixed sizes just shrink together when long lines would clip the previous and next ones.
  useLayoutEffect(() => {
    const area = lyricsAreaRef.current;
    const measure = lyricsMeasureRef.current;
    if (!isVisible || !area || !measure) return undefined;

    const fit = () => {
      // Tall and hanging letters reach a little outside their line, so keep them clear of the edges.
      const available = area.clientHeight * (autoFit ? 0.96 : 1);
      if (available <= 0) return;
      const applyFit = ({ live, support }) => {
        measure.style.setProperty('--stage-lyrics-fit', String(live));
        measure.style.setProperty('--stage-support-fit', String(support));
      };
      const texts = autoFit ? [...measure.querySelectorAll('[data-stage-fit-text]')] : [];
      const best = resolveStageLyricsFit({
        fitsAt: (candidate) => {
          applyFit(candidate);
          return measure.offsetHeight <= available
            // A word wider than its row would otherwise be cut or split.
            && texts.every((text) => text.scrollWidth <= text.clientWidth + 1);
        },
        minLive: autoFit ? MIN_STAGE_AUTO_FIT : MIN_STAGE_LYRICS_FIT,
        maxLive: autoFit ? getStageLiveFontCap(area.clientWidth, available) / responsiveLiveFontSize : 1,
        shrinkSupport: autoFit,
      });
      applyFit(FULL_STAGE_LYRICS_FIT);
      setLyricsFit((previous) => (
        Math.abs(previous.live - best.live) < 0.005 && previous.support === best.support ? previous : best
      ));
    };

    fit();
    const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    resizeObserver?.observe(area);
    const fontSet = document.fonts;
    fontSet?.addEventListener?.('loadingdone', fit);
    return () => {
      resizeObserver?.disconnect();
      fontSet?.removeEventListener?.('loadingdone', fit);
    };
  }, [isVisible, stageLyricRowsKey, lyrics, stageSettings, scaleFactor, shouldExpandCurrentLine]);

  const stageWheelRef = useRef(null);
  if (!stageWheelRef.current) stageWheelRef.current = createStageWheel();

  // The Slide (Wheel) transition. Rows are laid out at their final size and wrapping straight away,
  // then moved and scaled there from where they were, all on one progress. Animating the font size
  // itself re-wrapped lines while they moved.
  useLayoutEffect(() => {
    const wheel = stageWheelRef.current;
    const area = lyricsAreaRef.current;
    const stop = () => {
      wheel.animation?.stop();
      wheel.animation = null;
    };
    if (!isVisible || !area || transitionAnimation !== 'slide') {
      stop();
      Object.assign(wheel, createStageWheel());
      return undefined;
    }

    const measureRows = () => stageLyricRows
      .map((row) => {
        const { align, fontSize } = getStageLyricRowConfig(row.role);
        return measureStageWheelRow(area, { index: row.index, align, fontSize });
      })
      .filter(Boolean);
    const settle = () => {
      stop();
      wheel.rows = measureRows();
      applyStageWheel(wheel, 1);
    };

    const lineChanged = wheel.line !== null && wheel.line !== effectiveCurrentLine;
    if (lineChanged || wheel.animation) {
      // A second pass before the first frame (the new fit) still rolls from the same place.
      if (lineChanged || wheel.progress > 0) wheel.from = readStageWheel(wheel);
      stop();
      const rows = measureRows();
      const starts = resolveStageWheelStarts({
        rows,
        previous: wheel.from,
        direction: lineChange.direction,
        travel: wheelTravelDistance,
        maxWidth: lyricsMeasureRef.current?.firstElementChild?.clientWidth || area.clientWidth,
      });
      wheel.rows = rows.map((row, position) => ({ ...row, start: starts[position] }));
      applyStageWheel(wheel, 0);
      wheel.animation = animate(0, 1, {
        duration: stageTransitionSeconds,
        ease: STAGE_WHEEL_EASE,
        onUpdate: (progress) => applyStageWheel(wheel, progress),
        onComplete: settle,
      });
    } else {
      settle();
    }
    wheel.line = effectiveCurrentLine;

    const resizeObserver = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(() => { if (!wheel.animation) settle(); });
    resizeObserver?.observe(area);
    return () => resizeObserver?.disconnect();
  }, [isVisible, stageLyricRowsKey, lyrics, lyricsFit, stageSettings, scaleFactor, shouldExpandCurrentLine]);

  useEffect(() => () => stageWheelRef.current?.animation?.stop(), []);

  return (
    <div
      className={className}
      style={{
        background: paintToCss(backgroundPaint, backgroundColor),
        fontFamily: fontStyle,
      }}
    >
      <ProjectionExitHint visible={!shouldClearIdleScreen && isProjectionMode && showProjectionExitHint} />
      {/* Top Bar - Song Names */}
      {!shouldClearIdleScreen && !hasFullScreenStageContent && <div className="shrink-0 px-8 sm:px-12 md:px-16 py-6 sm:py-8 flex justify-between items-center gap-6 sm:gap-8">
        <div
          className="min-w-0 truncate leading-tight"
          style={{
            fontSize: `${responsiveCurrentSongSize}px`,
            color: currentSongColor,
            fontWeight: 'bold',
          }}
        >
          {lyricsFileName || 'No song loaded'}
        </div>
        <div
          className="min-w-0 truncate leading-tight"
          style={{
            fontSize: `${responsiveUpcomingSongSize}px`,
            color: upcomingSongColor,
          }}
        >
          {upcomingSong}
        </div>
      </div>}

      {/* Main Content */}
      {!shouldClearIdleScreen && <div className="flex-1 relative overflow-hidden">
        {upcomingSongFullScreen ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center px-6 sm:px-10 md:px-16 lg:px-24">
            <div className="w-full h-full relative">
              {/* "Upcoming Song" Label */}
              <div
                className="leading-none font-bold absolute top-4 sm:top-6 md:top-8 left-1/2 -translate-x-1/2"
                style={{
                  fontSize: fullScreenTimerLabelFontSize,
                  color: nextArrowColor,
                  textAlign: 'center',
                  opacity: 1,
                }}
              >
                Upcoming Song:
              </div>

              {/* Song Name */}
              <div
                className="leading-none font-bold w-full"
                style={{
                  color: '#FFFFFF',
                  textAlign: 'center',
                }}
              >
                <div
                  ref={upcomingSongFullScreenContainerRef}
                  className="absolute inset-x-0 top-0 bottom-0 pt-14 sm:pt-20 md:pt-24 lg:pt-28 flex items-center justify-center overflow-hidden"
                >
                  <div
                    ref={upcomingSongFullScreenTextRef}
                    className="font-bold max-w-full leading-[0.95]"
                    style={{
                      textAlign: 'center',
                      wordBreak: 'break-word',
                      hyphens: 'auto',
                      opacity: 1,
                    }}
                  >
                    {upcomingSongName}
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : shouldShowTimerFullScreen ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center px-6 sm:px-10 md:px-16 lg:px-24">
            <div className="w-full h-full relative">
              {/* "Time Left" Label */}
              <div
                className="leading-none font-bold absolute top-4 sm:top-6 md:top-8 left-1/2 -translate-x-1/2"
                style={{
                  fontSize: fullScreenTimerLabelFontSize,
                  color: nextArrowColor,
                  textAlign: 'center',
                  opacity: 1,
                }}
              >
                {fullScreenTimerLabel}
              </div>

              {/* Timer Display */}
              <div
                className="leading-none font-bold w-full"
                style={{
                  ...TABULAR_FIGURES,
                  color: '#FFFFFF',
                  textAlign: 'center',
                }}
              >
                  <div
                    ref={timerFullScreenContainerRef}
                    className="absolute inset-x-0 top-0 bottom-0 pt-14 sm:pt-20 md:pt-24 lg:pt-28 px-2 sm:px-3 md:px-4 flex items-center justify-center overflow-hidden"
                  >
                    <div
                      ref={timerFullScreenTextRef}
                      className="font-bold leading-[0.82] whitespace-nowrap"
                      style={{
                        textAlign: 'center',
                        paddingInline: '0.04em',
                        opacity: 1,
                      }}
                  >
                    {fullScreenTimerValue}
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : customMessagesFullScreen && currentMessage ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center px-6 sm:px-10 md:px-16 lg:px-24">
            <motion.div
              key={`fullscreen-message-${currentMessageIndex}`}
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              transition={{ duration: 0.5 }}
              className="w-full h-full flex items-center justify-center"
            >
              <div
                className="leading-tight font-bold w-full h-full"
                style={{
                  color: '#FFFFFF',
                  textAlign: 'center',
                }}
              >
                <div
                  ref={messageFullScreenContainerRef}
                  className="w-full h-full flex items-center justify-center overflow-hidden"
                >
                  <div
                    ref={messageFullScreenTextRef}
                    className="font-bold max-w-full leading-[0.95]"
                    style={{
                      textAlign: 'center',
                      wordBreak: 'break-word',
                      hyphens: 'auto',
                      opacity: 1,
                    }}
                  >
                    {currentMessageText}
                  </div>
                </div>
              </div>
            </motion.div>
          </div>
        ) : isVisible ? (
          <div ref={lyricsAreaRef} className="absolute inset-0 flex flex-col items-center justify-center overflow-hidden px-8 sm:px-12 md:px-16">
            <div
              ref={lyricsMeasureRef}
              aria-hidden="true"
              className={`pointer-events-none invisible absolute inset-x-0 top-0 flex flex-col px-8 sm:px-12 md:px-16 ${lyricRowGapClass}`}
              style={lyricRowGapStyle}
            >
              {stageLyricRows.map((row) => {
                const config = getStageLyricRowConfig(row.role, FULL_STAGE_LYRICS_FIT);
                const fitScale = `var(--stage-lyrics-fit, 1)${row.role === 'live' ? '' : ' * var(--stage-support-fit, 1)'}`;
                const inlineArrow = row.role === 'next' && showNextArrow && config.align !== 'left';
                return (
                  <div
                    key={`stage-lyric-measure-${row.index}`}
                    className="flex w-full shrink-0"
                    style={{
                      alignItems: config.verticalAlign,
                      fontSize: `calc(${fitScale} * ${config.fontSize}px)`,
                      justifyContent: getJustifyContent(config.align),
                      minHeight: `calc(${fitScale} * ${config.minHeight}px)`,
                    }}
                  >
                    <div className="flex min-w-0 items-start leading-none" style={{ ...getStageLyricTextStyle(config), overflowWrap: 'normal' }}>
                      {row.role === 'next' && showNextArrow && !inlineArrow && (
                        <span className="shrink-0" style={{ width: 'calc(0.8em + 0.5rem)', height: '0.8em', paddingTop: '0.15em' }} />
                      )}
                      <div className="min-w-0" data-stage-fit-text>
                        {renderLineContent(getLineText(row.index), row.role, row.index, inlineArrow
                          ? <span style={{ display: 'inline-block', width: 'calc(0.8em + 0.5rem)', height: '0.8em' }} />
                          : null)}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
            <AnimatePresence
              initial={false}
              mode={transitionAnimation === 'fade' ? 'wait' : 'sync'}
            >
              <motion.div
                key={transitionAnimation === 'slide' ? 'stage-wheel-stack' : `stage-line-${effectiveCurrentLine}`}
                className={`flex w-full flex-col items-stretch ${shouldExpandCurrentLine ? 'h-full' : ''} ${lyricRowGapClass}`}
                style={lyricRowGapStyle}
                initial={transitionAnimation === 'fade' ? { opacity: 0 } : false}
                animate={{ opacity: 1 }}
                exit={transitionAnimation === 'fade' ? { opacity: 0 } : undefined}
                transition={{ duration: transitionAnimation === 'fade' ? stageTransitionSeconds : 0, ease: 'easeInOut' }}
              >
                <AnimatePresence initial={false} custom={lineChange} mode="popLayout">
                  {stageLyricRows.map((row) => {
                    const config = getStageLyricRowConfig(row.role);
                    const inlineArrow = row.role === 'next' && showNextArrow && config.align !== 'left';
                    const wheelEnabled = transitionAnimation === 'slide';
                    // The wheel effect places the rows; these fade them, and roll the leaving ones away.
                    const wheelRowVariants = {
                      enter: ({ direction }) => ({
                        color: config.color,
                        filter: direction === 0 ? 'blur(0px)' : 'blur(3px)',
                        opacity: direction === 0 ? 1 : 0,
                      }),
                      center: {
                        color: config.color,
                        filter: 'blur(0px)',
                        opacity: 1,
                        y: 0,
                      },
                      exit: ({ direction, jump }) => ({
                        filter: direction === 0 ? 'blur(0px)' : 'blur(3px)',
                        opacity: 0,
                        // Clear of the line taking its place, or together with the rest on a jump.
                        y: jump ? direction * -wheelTravelDistance : `${direction * -100}%`,
                      }),
                    };
                    const rowTransition = wheelEnabled
                      ? {
                        y: { duration: stageTransitionSeconds, ease: STAGE_WHEEL_EASE },
                        opacity: { duration: stageTransitionSeconds * 0.75, ease: 'easeOut' },
                        filter: { duration: stageTransitionSeconds * 0.75, ease: 'easeOut' },
                        color: { duration: stageTransitionSeconds, ease: 'easeInOut' },
                      }
                      : { duration: 0 };

                    return (
                      <motion.div
                        key={`stage-lyric-${row.index}`}
                        data-stage-row={row.index}
                        custom={lineChange}
                        variants={wheelEnabled ? wheelRowVariants : undefined}
                        initial={wheelEnabled ? 'enter' : false}
                        animate={wheelEnabled ? 'center' : {
                          color: config.color,
                          opacity: 1,
                        }}
                        exit={wheelEnabled ? 'exit' : { opacity: 0 }}
                        transition={rowTransition}
                        className={`relative w-full ${row.role === 'live' && shouldExpandCurrentLine ? 'flex-1' : 'shrink-0'}`}
                        style={{
                          alignItems: config.verticalAlign,
                          display: 'flex',
                          fontSize: `${config.fontSize}px`,
                          justifyContent: getJustifyContent(config.align),
                          minHeight: `${config.minHeight}px`,
                        }}
                      >
                        <div className="flex min-w-0 items-start leading-none" style={getStageLyricTextStyle(config)}>
                          {row.role === 'next' && showNextArrow && !inlineArrow && (
                            <span data-stage-row-arrow className="shrink-0" style={{ paddingTop: '0.15em' }}>
                              <ChevronRight
                                size={config.fontSize * 0.8}
                                style={{
                                  color: nextArrowColor,
                                  marginRight: '0.5rem',
                                }}
                              />
                            </span>
                          )}
                          <div className="min-w-0" data-stage-row-text>
                            {renderLineContent(getLineText(row.index), row.role, row.index, inlineArrow ? (
                              <ChevronRight
                                aria-hidden="true"
                                style={{
                                  color: nextArrowColor,
                                  display: 'inline-block',
                                  height: '0.8em',
                                  marginRight: '0.5rem',
                                  verticalAlign: '-0.08em',
                                  width: '0.8em',
                                }}
                              />
                            ) : null)}
                          </div>
                        </div>
                      </motion.div>
                    );
                  })}
                </AnimatePresence>
              </motion.div>
            </AnimatePresence>
          </div>
        ) : (
          <div className="absolute inset-0 flex items-center justify-center px-8">
            <div
              className="text-center opacity-30 leading-none"
              style={{
                fontSize: `${responsiveLiveFontSize}px`,
                color: liveColor,
              }}
            >
              Waiting for lyrics...
            </div>
          </div>
        )}
      </div>}

      {/* Bottom Bar - Time and Messages */}
      {!shouldClearIdleScreen && !hasFullScreenStageContent && <div
        className="shrink-0 px-8 sm:px-12 md:px-16 py-6 sm:py-8 flex justify-between items-center gap-6 sm:gap-8 leading-none"
        style={{
          fontSize: `${responsiveBottomBarSize}px`,
          color: bottomBarColor,
        }}
      >
        {/* Left: Time and Timer */}
        <div className="flex shrink-0 items-center gap-4 leading-none">
          {showTime && (
            <div className="font-semibold leading-none" style={TABULAR_FIGURES}>{formatTime(currentTime)}</div>
          )}
          {timerDisplay && (
            <>
              <div className="opacity-50 leading-none">|</div>
              <div className={`font-semibold leading-none ${timerState.running && !timerState.paused ? 'text-green-400' : ''}`} style={TABULAR_FIGURES}>
                Time Left {timerDisplay}
              </div>
            </>
          )}
        </div>

        {/* Right: Custom Messages */}
        <div className="flex-1 flex justify-end overflow-hidden">
          {currentMessage && (
            <motion.div
              key={`message-${currentMessageIndex}`}
              initial={{ y: 20, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: -20, opacity: 0 }}
              transition={{ duration: 0.5 }}
              className="text-right leading-tight"
            >
              {currentMessage.text || currentMessage}
            </motion.div>
          )}
        </div>
      </div>}
    </div>
  );
}

const Stage = () => {
  const location = useLocation();
  const searchParams = new URLSearchParams(location.search);
  const isPreviewMode = searchParams.get('preview') === 'true';
  const isProjectionMode = ['1', 'true'].includes((searchParams.get('projection') || '').toLowerCase());
  const showProjectionExitHint = ['1', 'true'].includes((searchParams.get('escapeHint') || '').toLowerCase());

  const { isConnected, isAuthenticated, emitOutputMetrics } = useSocket('stage', {
    preview: isPreviewMode,
    purpose: 'stage-display',
  });

  const publishStageMetrics = useCallback(() => {
    if (isPreviewMode || !isConnected || !isAuthenticated) return;
    emitOutputMetrics('stage', {
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      timestamp: Date.now(),
    });
  }, [emitOutputMetrics, isAuthenticated, isConnected, isPreviewMode]);

  useEffect(() => {
    publishStageMetrics();
    if (isPreviewMode || !isConnected || !isAuthenticated) return undefined;
    const interval = window.setInterval(publishStageMetrics, 5000);
    return () => window.clearInterval(interval);
  }, [isAuthenticated, isConnected, isPreviewMode, publishStageMetrics]);

  return (
    <StageOutputFrame
      preview={isPreviewMode}
      isProjectionMode={isProjectionMode}
      showProjectionExitHint={showProjectionExitHint}
      className="relative w-screen h-screen overflow-hidden flex flex-col"
    />
  );
};

export default Stage;
