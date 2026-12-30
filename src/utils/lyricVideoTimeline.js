import { getLineDisplayText, getLineOutputText } from './parseLyrics.js';
import { META_TAG_REGEX } from '../../shared/lyricsParsing/constants.js';

export const GAP_BEHAVIORS = {
  BACKGROUND_ONLY: 'background-only',
  BLANK: 'blank',
  SHOW_TITLE: 'show-title',
  KEEP_PREVIOUS_LINE: 'keep-previous-line',
};

const isValidTimestampCs = (timestamp) =>
  typeof timestamp === 'number' && Number.isFinite(timestamp) && timestamp >= 0;

export const timestampCsToMs = (timestampCs) =>
  isValidTimestampCs(timestampCs) ? timestampCs * 10 : null;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const LEGACY_BLANK_MARKERS = new Set([
  '\u00e2\u2122\u00aa',
  '\u266a',
]);

const sanitizeLyricVideoText = (text) => {
  if (typeof text !== 'string') return '';
  const trimmed = text.trim();
  return LEGACY_BLANK_MARKERS.has(trimmed) || META_TAG_REGEX.test(trimmed) ? '' : text;
};

export const getLyricVideoLineDisplayText = (line) =>
  sanitizeLyricVideoText(getLineDisplayText(line));

export const getLyricVideoLineOutputText = (line, target = 'output') =>
  sanitizeLyricVideoText(getLineOutputText(line, target));

function getTimedEntries(lyrics, timestamps) {
  if (!Array.isArray(lyrics) || !Array.isArray(timestamps)) return [];

  return lyrics
    .map((line, index) => {
      const timeMs = timestampCsToMs(timestamps[index]);
      const displayText = getLineDisplayText(line);
      return timeMs === null || META_TAG_REGEX.test(displayText.trim())
        ? null
        : { index, line, timeMs };
    })
    .filter(Boolean)
    .sort((a, b) => {
      if (a.timeMs !== b.timeMs) return a.timeMs - b.timeMs;
      return a.index - b.index;
    });
}

function getClearedLine(gapBehavior) {
  return gapBehavior === GAP_BEHAVIORS.BLANK ? '' : null;
}

/**
 * Resolve the currently displayed lyricVideo line from an audio clock.
 *
 * Timestamps are centiseconds and are converted to milliseconds internally.
 * Positive offsetMs advances the lyric timeline relative to the audio clock.
 */
export function getActiveLyricVideoLine({
  lyrics,
  timestamps,
  currentTimeMs,
  offsetMs = 0,
  gapBehavior = GAP_BEHAVIORS.BACKGROUND_ONLY,
  clearAfterMs = 2500,
}) {
  const entries = getTimedEntries(lyrics, timestamps);
  const effectiveTimeMs = Math.max(0, (Number(currentTimeMs) || 0) + (Number(offsetMs) || 0));
  const safeClearAfterMs = Number.isFinite(Number(clearAfterMs))
    ? Math.max(0, Number(clearAfterMs))
    : 2500;

  if (entries.length === 0) {
    return {
      activeIndex: null,
      activeLine: null,
      nextIndex: null,
      progressToNext: 0,
      inGap: false,
      gapMs: 0,
    };
  }

  let activeEntry = null;
  let activePosition = -1;

  for (let i = 0; i < entries.length; i += 1) {
    if (entries[i].timeMs <= effectiveTimeMs) {
      activeEntry = entries[i];
      activePosition = i;
    } else {
      break;
    }
  }

  if (!activeEntry) {
    return {
      activeIndex: null,
      activeLine: null,
      nextIndex: entries[0].index,
      progressToNext: 0,
      inGap: false,
      gapMs: 0,
    };
  }

  const nextEntry = entries
    .slice(activePosition + 1)
    .find((entry) => entry.timeMs > activeEntry.timeMs) || null;

  const clearAtMs = activeEntry.timeMs + safeClearAfterMs;
  const inGap = effectiveTimeMs >= clearAtMs && (!nextEntry || effectiveTimeMs < nextEntry.timeMs);
  const shouldClearActiveLine = inGap && gapBehavior !== GAP_BEHAVIORS.KEEP_PREVIOUS_LINE;

  const progressToNext = nextEntry
    ? clamp((effectiveTimeMs - activeEntry.timeMs) / (nextEntry.timeMs - activeEntry.timeMs), 0, 1)
    : 1;

  return {
    activeIndex: shouldClearActiveLine ? null : activeEntry.index,
    activeLine: shouldClearActiveLine ? getClearedLine(gapBehavior) : activeEntry.line,
    nextIndex: nextEntry?.index ?? null,
    progressToNext,
    inGap,
    gapMs: inGap ? Math.max(0, effectiveTimeMs - clearAtMs) : 0,
  };
}

export const getIntroDurationMs = (intro = {}) => (
  intro?.enabled ? Math.max(0, Number(intro.durationMs) || 0) : 0
);

export const getIntroOpacity = (intro, currentTimeMs) => {
  const durationMs = getIntroDurationMs(intro);
  const timeMs = Math.max(0, Number(currentTimeMs) || 0);
  if (timeMs >= durationMs) return 0;
  const fadeMs = Math.max(250, Math.min(900, durationMs / 3));
  return clamp(Math.min(timeMs, durationMs - timeMs) / fadeMs, 0, 1);
};

const getExportIntro = (payload) => payload?.intro || payload?.openingScreen || {};

/** When the song (and its audio) starts, after the opening screen and any padding. */
export const getLyricVideoSongStartMs = (payload) => (
  getIntroDurationMs(getExportIntro(payload)) + Math.max(0, Number(payload?.exportSettings?.introPaddingMs) || 0)
);

/**
 * What an exported video shows at a point in time.
 * @returns {{ line: string, activeLine: any, introOpacity: number, key: string }} Frames with
 *   the same key look the same.
 */
export function getLyricVideoExportFrame(payload, currentTimeMs) {
  const introOpacity = getIntroOpacity(getExportIntro(payload), currentTimeMs);
  const songTimeMs = currentTimeMs - getLyricVideoSongStartMs(payload);
  let activeLine = null;
  let line = '';
  if (songTimeMs >= 0) {
    activeLine = getActiveLyricVideoLine({ ...payload, currentTimeMs: songTimeMs }).activeLine;
    line = getLyricVideoLineOutputText(activeLine)
      || (payload?.gapBehavior === GAP_BEHAVIORS.SHOW_TITLE ? payload.title || '' : '');
  }
  return { line, activeLine, introOpacity, key: JSON.stringify([line, activeLine?.type || null, introOpacity]) };
}

/**
 * Split an export into runs of identical frames, so each distinct picture is drawn only once.
 * @returns {Array<{ startFrame: number, frameCount: number, timeMs: number, key: string }>}
 */
export function planLyricVideoExportFrames(payload, frameCount) {
  const frameMs = 1000 / (Number(payload?.exportSettings?.fps) || 30);
  const songStartMs = getLyricVideoSongStartMs(payload);
  const introDurationMs = getIntroDurationMs(getExportIntro(payload));
  const offsetMs = Number(payload?.offsetMs) || 0;
  const clearAfterMs = Math.max(0, Number(payload?.clearAfterMs) || 0);

  const candidates = new Set([0]);
  // The neighbours of each change absorb rounding; frames that look the same merge below.
  const addChangeAt = (timeMs) => {
    const frame = Math.round(timeMs / frameMs);
    for (const candidate of [frame - 1, frame, frame + 1]) {
      if (candidate > 0 && candidate < frameCount) candidates.add(candidate);
    }
  };
  for (let frame = 0; frame * frameMs < introDurationMs && frame < frameCount; frame += 1) candidates.add(frame);
  addChangeAt(introDurationMs);
  addChangeAt(songStartMs);
  getTimedEntries(payload?.lyrics, payload?.timestamps).forEach(({ timeMs }) => {
    addChangeAt(songStartMs + timeMs - offsetMs);
    addChangeAt(songStartMs + timeMs - offsetMs + clearAfterMs);
  });

  const segments = [];
  [...candidates].sort((a, b) => a - b).forEach((startFrame) => {
    const timeMs = startFrame * frameMs;
    const { key } = getLyricVideoExportFrame(payload, timeMs);
    if (segments.at(-1)?.key !== key) segments.push({ startFrame, timeMs, key });
  });
  return segments.map((segment, index) => ({
    ...segment,
    frameCount: (segments[index + 1]?.startFrame ?? frameCount) - segment.startFrame,
  }));
}
