import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  countRenderedLines,
  resolveLineHeightPx,
  searchFittingFontSize,
  truncateLyricBlocks,
} from '../utils/maxLinesCalculator';

const FIT_CACHE_LIMIT = 200;
const fitCache = new Map();
const UNFITTED = Object.freeze({ fontSize: null, truncated: false, lines: null, contentKey: '' });

const rememberFit = (key, outcome) => {
  fitCache.delete(key);
  fitCache.set(key, outcome);
  while (fitCache.size > FIT_CACHE_LIMIT) {
    fitCache.delete(fitCache.keys().next().value);
  }
};

const recallFit = (key) => {
  const outcome = fitCache.get(key);
  if (outcome) rememberFit(key, outcome);
  return outcome;
};

// Bundled fonts load on first use (font-display: swap), so a lyric can first be measured in a
// fallback face. Every finished font load retires the fits measured before it.
let fontGeneration = 0;
let fontWatchInstalled = false;
const fontListeners = new Set();

const watchFontLoads = (listener) => {
  const fontSet = typeof document === 'undefined' ? null : document.fonts;
  if (!fontSet?.addEventListener) return () => {};
  if (!fontWatchInstalled) {
    fontWatchInstalled = true;
    fontSet.addEventListener('loadingdone', () => {
      fontGeneration += 1;
      fitCache.clear();
      fontListeners.forEach((notify) => notify());
    });
  }
  fontListeners.add(listener);
  return () => fontListeners.delete(listener);
};

const measureBlock = (block) => {
  const style = window.getComputedStyle(block);
  return {
    height: block.offsetHeight,
    lineHeight: resolveLineHeightPx(style.lineHeight, parseFloat(style.fontSize) || 16),
  };
};

// The probe holds one block per lyric line (a translation is its own block). Only the probe is
// relaid out per size: its wrapper has a fixed size and layout containment.
const countProbeLinesAt = (probe, fontSize) => {
  probe.style.fontSize = `${fontSize}px`;
  return countRenderedLines(Array.from(probe.children, measureBlock));
};

// The text each block keeps when the lyric overflows even at `fontSize`. Candidate cuts are laid
// out in a bare copy of the block being cut, beside it in the probe.
const truncateProbeText = (probe, fontSize, maxLines) => {
  probe.style.fontSize = `${fontSize}px`;
  const blocks = Array.from(probe.children);
  const blockLineCounts = blocks.map((block) => countRenderedLines([measureBlock(block)]));
  let scratch = null;
  try {
    return truncateLyricBlocks({
      texts: blocks.map((block) => block.textContent),
      blockLineCounts,
      maxLines,
      countLinesOf: (blockIndex, text) => {
        if (!scratch) {
          scratch = blocks[blockIndex].cloneNode(false);
          blocks[blockIndex].after(scratch);
        }
        scratch.textContent = text;
        return countRenderedLines([measureBlock(scratch)]);
      },
    });
  } finally {
    scratch?.remove();
  }
};

const sameOutcome = (current, next) => (
  current.fontSize === next.fontSize
  && current.truncated === next.truncated
  && (current.lines?.join('\n') ?? null) === (next.lines?.join('\n') ?? null)
  && (!next.lines || current.contentKey === next.contentKey)
);

/**
 * Shrinks a lyric to fit its output's max lines.
 *
 * The caller renders a hidden probe (`measureRef`) inside a wrapper as wide as the visible
 * lyric, holding the same text and type. The fit is measured on that probe in a layout effect,
 * so a new line is painted at its fitted size from its first frame, and measured again when the
 * wrapper's width changes, a font finishes loading, or the window is shown again. Results are
 * cached by content and width, so repeated lines (choruses) cost no layout at all.
 *
 * A lyric that overflows even at the minimum size is cut to max lines: `lines` holds the text
 * each block draws, ending in an ellipsis, and nothing past it is rendered.
 *
 * @param {Object} params
 * @param {boolean} params.enabled - Max lines is on. While off, the lyric keeps its preferred size.
 * @param {string} params.contentKey - Everything about the lyric that changes how it wraps.
 * @param {number} params.preferredFontSize
 * @param {number} params.minFontSize
 * @param {number} params.maxLines
 * @param {boolean} [params.truncate] - Work out the cut text of a lyric that overflows.
 * @returns {{ measureRef: Function, fontSize: number|null, truncated: boolean, lines: string[]|null }}
 *   `fontSize` is null while the lyric fits at its preferred size; `truncated` is set when even
 *   the minimum size overflows; `lines` is the cut text per block, for the current content only.
 */
export default function useMaxLinesFit({
  enabled,
  contentKey,
  preferredFontSize,
  minFontSize,
  maxLines,
  truncate = false,
}) {
  const [outcome, setOutcome] = useState(UNFITTED);
  const outcomeRef = useRef(UNFITTED);
  const probeRef = useRef(null);
  const inputsRef = useRef(null);
  inputsRef.current = { enabled, contentKey, preferredFontSize, minFontSize, maxLines, truncate };

  const applyOutcome = useCallback((next) => {
    if (sameOutcome(outcomeRef.current, next)) return;
    outcomeRef.current = next;
    setOutcome(next);
  }, []);

  const fit = useCallback(({ ignoreCache = false } = {}) => {
    const inputs = inputsRef.current;
    const probe = probeRef.current;
    if (!inputs?.enabled || !probe?.isConnected) return;

    const width = probe.parentElement?.clientWidth || 0;
    if (width <= 0) return;

    const cacheKey = [
      inputs.contentKey,
      inputs.preferredFontSize,
      inputs.minFontSize,
      inputs.maxLines,
      inputs.truncate ? 'cut' : 'clip',
      width,
      fontGeneration,
    ].join('|');
    let next = ignoreCache ? null : recallFit(cacheKey);
    if (!next) {
      const result = searchFittingFontSize({
        preferredFontSize: inputs.preferredFontSize,
        minFontSize: inputs.minFontSize,
        maxLines: inputs.maxLines,
        countLinesAt: (fontSize) => countProbeLinesAt(probe, fontSize),
      });
      const lines = result.truncated && inputs.truncate
        ? truncateProbeText(probe, result.fontSize, inputs.maxLines)
        : null;
      next = {
        fontSize: result.fitted ? result.fontSize : null,
        truncated: result.truncated,
        lines,
        contentKey: lines ? inputs.contentKey : '',
      };
      rememberFit(cacheKey, next);
    }
    applyOutcome(next);
  }, [applyOutcome]);

  const measureRef = useCallback((node) => {
    if (!node) return undefined;
    probeRef.current = node;

    const wrapper = node.parentElement;
    let observedWidth = null;
    const resizeObserver = typeof ResizeObserver === 'undefined' || !wrapper
      ? null
      : new ResizeObserver((entries) => {
        const width = entries[entries.length - 1]?.contentRect?.width ?? null;
        if (width === observedWidth) return;
        observedWidth = width;
        // Refit before this frame paints, so a resized output never shows a clamped lyric.
        flushSync(() => fit());
      });
    resizeObserver?.observe(wrapper);

    return () => {
      resizeObserver?.disconnect();
      if (probeRef.current === node) probeRef.current = null;
    };
  }, [fit]);

  useLayoutEffect(() => {
    if (!enabled) {
      applyOutcome(UNFITTED);
      return;
    }
    fit();
  }, [applyOutcome, contentKey, enabled, fit, maxLines, minFontSize, preferredFontSize]);

  useEffect(() => {
    if (!enabled) return undefined;

    const refitFromScratch = () => fit({ ignoreCache: true });
    const refitWhenVisible = () => {
      if (document.visibilityState === 'visible') refitFromScratch();
    };
    const stopWatchingFonts = watchFontLoads(() => fit());
    document.addEventListener('visibilitychange', refitWhenVisible);
    window.addEventListener('pageshow', refitFromScratch);

    return () => {
      stopWatchingFonts();
      document.removeEventListener('visibilitychange', refitWhenVisible);
      window.removeEventListener('pageshow', refitFromScratch);
    };
  }, [enabled, fit]);

  return {
    measureRef,
    fontSize: enabled ? outcome.fontSize : null,
    truncated: enabled && outcome.truncated,
    lines: enabled && outcome.lines && outcome.contentKey === contentKey ? outcome.lines : null,
  };
}
