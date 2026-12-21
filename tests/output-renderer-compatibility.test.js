import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { getLyricsPreviewAnchor, placeZoomedOutputPreview, toViewportLength } from '../src/utils/outputLabels.js';
import {
  countRenderedLines,
  formatTruncatedText,
  planTruncation,
  resolveBackgroundBandLines,
  resolveLineHeightPx,
  resolveMaxLinesFit,
  searchFittingFontSize,
  splitTruncationPieces,
  truncateLyricBlocks,
} from '../src/utils/maxLinesCalculator.js';

const rendererSource = fs.readFileSync(
  new URL('../src/components/output/LyricVisualFrame.jsx', import.meta.url),
  'utf8'
);
const outputPageSource = fs.readFileSync(
  new URL('../src/pages/OutputPage.jsx', import.meta.url),
  'utf8'
);
const modalProviderSource = fs.readFileSync(
  new URL('../src/components/modal/ModalProvider.jsx', import.meta.url),
  'utf8'
);

test('output positioning uses an explicitly anchored full-frame layer', () => {
  assert.match(rendererSource, /data-lyric-position-layer="true"/);
  assert.match(rendererSource, /position: 'absolute',[\s\S]*?top: 0,[\s\S]*?right: 0,[\s\S]*?bottom: 0,[\s\S]*?left: 0/);
  assert.match(rendererSource, /justifyContent,/);
});

test('output frame avoids isolated paint containment for CEF browser inputs', () => {
  assert.doesNotMatch(rendererSource, /contain:\s*'layout style paint'/);
  assert.doesNotMatch(rendererSource, /isolation:\s*'isolate'/);
});

test('fullscreen colour uses a dedicated viewport layer', () => {
  assert.match(rendererSource, /data-lyric-background-color="true"/);
  assert.match(rendererSource, /value: fullScreenBackgroundColorValue/);
  assert.match(rendererSource, /background: background\.value/);
  assert.match(rendererSource, /background: frameFallbackBackground/);
});

test('fullscreen paint and decoded media changes share the readiness-aware transition layer', () => {
  assert.match(rendererSource, /if \(!fullScreenMode \|\| !renderBackgroundLayer\) return null/);
  assert.match(rendererSource, /fullScreenBackgroundType === 'color'[\s\S]*?kind: 'color'/);
  assert.match(rendererSource, /const kind = backgroundMediaIsVideo \? 'video' : 'image'/);
  assert.match(rendererSource, /image\.decode\(\)[\s\S]*?reportReadyAfterPaint/);
  assert.match(rendererSource, /video\.readyState >= 2[\s\S]*?reportReadyAfterPaint/);
  assert.match(rendererSource, /desiredFullScreenBackground[\s\S]*?&& !incomingIsReady/);
  assert.match(rendererSource, /backgroundState\.incomingReady[\s\S]*?<FullScreenBackgroundLayer/);
  assert.match(rendererSource, /\{renderFullScreenBackground\(\)\}/);
  assert.doesNotMatch(rendererSource, /\{shouldRenderFullScreenBackgroundLayer && fullScreenBackgroundType === 'color' && \(/);
});

test('fullscreen colour and media share the bounded background opacity layer', () => {
  assert.match(rendererSource, /fullScreenBackgroundOpacity = 10/);
  assert.match(rendererSource, /clamp\(parsedFullScreenBackgroundOpacity, 0, 10\) \/ 10/);
  assert.match(rendererSource, /opacity: fullScreenBackgroundStrength/);
});

test('output visibility keeps the visual frame mounted so selected media remains warm', () => {
  assert.match(outputPageSource, /animate=\{isOutputActive \? 'visible' : 'hidden'\}/);
  assert.match(outputPageSource, /active=\{isOutputActive\}/);
  assert.match(outputPageSource, /retainBackgroundLayerWhenInactive/);
  assert.doesNotMatch(outputPageSource, /\{isOutputActive && \(/);
});

test('output template previews receive the output they are configuring', () => {
  assert.match(
    modalProviderSource,
    /<OutputTemplatesModal(?:(?!\/>)[\s\S])*outputKey=\{modal\.outputKey\}/
  );
});

test('full-screen element sizes against its frame so scaled previews match the output', () => {
  assert.doesNotMatch(rendererSource, /\d*vw`|100vw|100vh/);
  assert.match(rendererSource, /width: `\$\{scale\}%`/);
});

test('control-window previews draw lyric outputs directly from the shared output frame', () => {
  const previewModalSource = fs.readFileSync(
    new URL('../src/components/PreviewOutputsModal.jsx', import.meta.url),
    'utf8'
  );
  assert.match(outputPageSource, /export function OutputFrame\(/);
  assert.match(outputPageSource, /<OutputFrame[\s\S]*?onAutosizeChange=\{handleAutosizeChange\}/);
  assert.doesNotMatch(previewModalSource, /createPreviewUrl\('output[12]'\)/);
  assert.doesNotMatch(previewModalSource, /createPreviewUrl\(previewCustomOutputId\)/);
  assert.match(previewModalSource, /<OutputFrame outputId="output1" preview \/>/);
  assert.doesNotMatch(previewModalSource, /<iframe|createPreviewUrl/);
  assert.match(previewModalSource, /<StageOutputFrame preview readControlState viewport=\{stageResolution\} \/>/);
  assert.match(previewModalSource, /<TimeOutputFrame viewport=\{timeResolution\} \/>/);
});

test('kinetic lyric transitions animate live but fall back to static text when animations are disabled', () => {
  assert.match(rendererSource, /const useKineticText = !disableAnimations && transitionAnimation === KINETIC_TRANSITION/);
  assert.match(rendererSource, /if \(useKineticText\) \{\s*return renderKineticText\(\);/);
  assert.match(rendererSource, /const renderKineticText = \(\) => \([\s\S]*?<KineticLyricText/);
  assert.match(rendererSource, /<KineticLyricText[\s\S]*?style=\{textStyles\}/);
});

test('lyric outputs give kinetic typography the song part so repeated sections share a look', () => {
  assert.match(outputPageSource, /resolveKineticSection\(\{[\s\S]*?lineToSection[\s\S]*?lineIndex: selectedLine/);
  assert.match(outputPageSource, /kineticSection=\{kineticSection\}/);
  assert.match(outputPageSource, /kineticSongKey=/);
});

test('the projected preview grid draws its feeds directly instead of embedding output pages', () => {
  const previewPageSource = fs.readFileSync(new URL('../src/pages/Preview.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(previewPageSource, /<iframe|createPreviewUrl/);
  assert.match(previewPageSource, /<StageOutputFrame preview viewport=\{resolution\} \/>/);
  assert.match(previewPageSource, /<TimeOutputFrame viewport=\{resolution\} \/>/);
  assert.match(previewPageSource, /<OutputFrame outputId=\{itemId\} preview \/>/);
});

test('stage and time frames size screen-relative layout from the viewport they are given', () => {
  for (const file of ['Stage.jsx', 'TimeDisplay.jsx']) {
    const source = fs.readFileSync(new URL(`../src/pages/${file}`, import.meta.url), 'utf8');
    const frameStart = source.search(/export function (Stage|Time)OutputFrame\(/);
    const pageStart = source.search(/\nconst (Stage|TimeDisplay) = \(\) =>/);
    assert.ok(frameStart > 0 && pageStart > frameStart, file);
    // Only the frame code is checked; the window page shell may use the window freely.
    const frameSource = source.slice(0, pageStart);
    assert.doesNotMatch(frameSource, /\d(vh|vw)\b|w-screen|h-screen/, file);
    assert.match(frameSource, /toViewportLength\(viewport/, file);
  }
});

test('viewport lengths keep real units on outputs and resolve to pixels for previews', () => {
  assert.equal(toViewportLength(null, 'vh', 7), '7vh');
  assert.equal(toViewportLength(null, 'vw', 82), '82vw');
  assert.equal(toViewportLength({ width: 1920, height: 1080 }, 'vh', 7), '75.6px');
  assert.equal(toViewportLength({ width: 1280, height: 720 }, 'vw', 1), '12.8px');
});

test('zoomed previews stay anchored on where each output places its lyrics', () => {
  assert.deepEqual(getLyricsPreviewAnchor({}), { x: 0.5, y: 1 });
  assert.deepEqual(getLyricsPreviewAnchor({ lyricsPosition: 'upper', textAlign: 'left' }), { x: 0, y: 0 });
  assert.deepEqual(getLyricsPreviewAnchor({ lyricsPosition: 'center', textAlign: 'right' }), { x: 1, y: 0.5 });

  const resolution = { width: 1920, height: 1080 };
  // At 1x the frame fills the box exactly.
  assert.deepEqual(
    placeZoomedOutputPreview({ boxWidth: 320, boxHeight: 180, resolution, zoom: 1, anchor: { x: 0.5, y: 1 } }),
    { scale: 320 / 1920, left: 0, top: 0 },
  );
  // At 2x, lower-third lyrics keep the bottom edge in view, centred horizontally.
  const lower = placeZoomedOutputPreview({ boxWidth: 320, boxHeight: 180, resolution, zoom: 2, anchor: { x: 0.5, y: 1 } });
  assert.equal(lower.left, -160);
  assert.equal(lower.top, -180);
  const upperLeft = placeZoomedOutputPreview({ boxWidth: 320, boxHeight: 180, resolution, zoom: 2, anchor: { x: 0, y: 0 } });
  assert.equal(upperLeft.left, 0);
  assert.equal(upperLeft.top, 0);
});

test('lazy modals open at full size: bodies load before the modal is revealed', () => {
  assert.doesNotMatch(modalProviderSource, /^const \w+ = React\.lazy\(/m);
  assert.match(modalProviderSource, /const \[ready\] = useState\(\(\) => Boolean\(Loaded\)\)/);
  assert.match(modalProviderSource, /awaitingContent: Boolean\(unloadedBody\)/);
  assert.match(modalProviderSource, /revealModal\(id, unloadedBody\)/);
  assert.match(modalProviderSource, /if \(modal\.awaitingContent\) return null;/);
});

// Greedy word wrap of a lyric whose word widths (at a 1px font) scale with the font size, the
// way the browser wraps a lyric into lines of the available width.
const wrapLyricLines = (wordWidths, spaceWidth, availableWidth) => (fontSize) => {
  let lines = 0;
  let lineWidth = 0;
  for (const width of wordWidths) {
    const wordWidth = width * fontSize;
    if (lines === 0 || lineWidth + spaceWidth * fontSize + wordWidth > availableWidth) {
      lines += 1;
      lineWidth = wordWidth;
    } else {
      lineWidth += spaceWidth * fontSize + wordWidth;
    }
  }
  return lines;
};

const countingLayouts = (countLines) => {
  const sizes = [];
  return {
    sizes,
    countLinesAt: (fontSize) => {
      sizes.push(fontSize);
      return countLines(fontSize);
    },
  };
};

const largestFittingSize = ({ preferredFontSize, minFontSize, maxLines, countLines }) => {
  for (let size = preferredFontSize; size >= minFontSize; size -= 1) {
    if (countLines(size) <= maxLines) return size;
  }
  return null;
};

test('max-lines fitting keeps the preferred size of a lyric that already fits, in one layout', () => {
  const layouts = countingLayouts(wrapLyricLines([2.1, 1.4, 3.2], 0.3, 1600));
  const result = searchFittingFontSize({ preferredFontSize: 72, minFontSize: 24, maxLines: 2, ...layouts });

  assert.deepEqual(
    { fontSize: result.fontSize, fitted: result.fitted, truncated: result.truncated },
    { fontSize: 72, fitted: false, truncated: false },
  );
  assert.deepEqual(layouts.sizes, [72]);
});

test('max-lines fitting finds the largest size that fits in a handful of layouts', () => {
  const lyrics = [
    [2.4, 1.1, 3.6, 2.2, 1.8, 4.1, 2.9, 1.2, 3.3, 2.6],
    [5.2, 1.3, 2.7, 6.1, 1.9, 2.2, 3.4],
    Array.from({ length: 28 }, (_, index) => 1.5 + ((index * 7) % 5) * 0.45),
  ];

  for (const wordWidths of lyrics) {
    for (const maxLines of [1, 2, 3, 4]) {
      for (const availableWidth of [640, 1280, 1712]) {
        const countLines = wrapLyricLines(wordWidths, 0.28, availableWidth);
        const params = { preferredFontSize: 300, minFontSize: 12, maxLines };
        const expected = largestFittingSize({ ...params, countLines });
        const layouts = countingLayouts(countLines);
        const result = searchFittingFontSize({ ...params, ...layouts });
        const label = `${wordWidths.length} words, ${maxLines} lines, ${availableWidth}px`;

        if (expected === null) {
          assert.equal(result.truncated, true, label);
          assert.equal(result.fontSize, 12, label);
        } else {
          assert.equal(result.fontSize, expected, label);
          assert.equal(result.truncated, false, label);
          assert.equal(result.fitted, expected !== 300, label);
        }
        // Stepping down a pixel at a time took up to 289 layouts for this range.
        assert.ok(layouts.sizes.length <= 11, `${label}: ${layouts.sizes.length} layouts`);
      }
    }
  }
});

test('max-lines fitting stops at the minimum size and marks the lyric truncated', () => {
  const layouts = countingLayouts(() => 6);
  const result = searchFittingFontSize({ preferredFontSize: 96, minFontSize: 32, maxLines: 2, ...layouts });

  assert.equal(result.fontSize, 32);
  assert.equal(result.fitted, true);
  assert.equal(result.truncated, true);
  assert.ok(layouts.sizes.every((size) => size >= 32 && size <= 96));
});

test('max-lines fitting only ever shrinks text below its preferred size', () => {
  // The panel accepts a font size under the minimum; the old fitter grew such text to the minimum.
  const fit = resolveMaxLinesFit({ maxLinesEnabled: true, maxLines: 2, minFontSize: 24, fontSize: 20 });
  assert.deepEqual(fit, { enabled: true, maxLines: 2, minFontSize: 20, preferredFontSize: 20 });

  const result = searchFittingFontSize({ ...fit, countLinesAt: () => 4 });
  assert.equal(result.fontSize, 20);
  assert.equal(result.fitted, false);
  assert.equal(result.truncated, true);
});

test('max-lines settings resolve to bounded fitting limits', () => {
  assert.deepEqual(
    resolveMaxLinesFit({ maxLinesEnabled: 1, maxLines: 40, minFontSize: 4, fontSize: 64 }),
    { enabled: true, maxLines: 10, minFontSize: 12, preferredFontSize: 64 },
  );
  assert.deepEqual(
    resolveMaxLinesFit({ maxLines: 'x', minFontSize: null, fontSize: Number.NaN }),
    { enabled: false, maxLines: 3, minFontSize: 24, preferredFontSize: 48 },
  );
});

test('stacked lyric blocks count their lines at their own line heights', () => {
  assert.equal(resolveLineHeightPx('57.6px', 48), 57.6);
  assert.equal(resolveLineHeightPx('1.25', 48), 60);
  assert.equal(resolveLineHeightPx('normal', 50), 60);

  assert.equal(countRenderedLines([
    { height: 115, lineHeight: 57.6 }, // a lyric wrapped to two lines, whole-pixel height
    { height: 38, lineHeight: 38.4 }, // its smaller translation on one line
    { height: 0, lineHeight: 40 }, // an empty line draws nothing
  ]), 3);
  // Glyphs taller than a tight line height still sit in one line box each.
  assert.equal(countRenderedLines([{ height: 77, lineHeight: 38.4 }]), 2);
  assert.equal(countRenderedLines([{ height: 12, lineHeight: 38.4 }]), 1);
});

test('a band locked to max lines follows later max-lines changes', () => {
  // Locking stored the max lines of the moment; the output kept drawing that stale count.
  assert.equal(resolveBackgroundBandLines({
    backgroundBandLockedToMaxLines: true,
    backgroundBandCustomLines: 3,
    maxLinesEnabled: true,
    maxLines: 4,
  }), 4);
  assert.equal(resolveBackgroundBandLines({
    backgroundBandCustomLines: 5,
    maxLinesEnabled: true,
    maxLines: 3,
  }), 3);
  assert.equal(resolveBackgroundBandLines({
    backgroundBandLockedToMaxLines: true,
    backgroundBandCustomLines: 5,
    maxLinesEnabled: false,
    maxLines: 3,
  }), 5);
  assert.equal(resolveBackgroundBandLines({ maxLinesEnabled: true, maxLines: 2 }), 2);
  assert.equal(resolveBackgroundBandLines({}), 3);
});

test('lyric outputs apply the max-lines fit before paint and refit on resize and font loads', () => {
  const fitHookSource = fs.readFileSync(new URL('../src/hooks/useMaxLinesFit.js', import.meta.url), 'utf8');

  assert.match(rendererSource, /useMaxLinesFit\(/);
  assert.match(rendererSource, /ref=\{maxLinesFitState\.measureRef\}/);
  assert.doesNotMatch(rendererSource, /calculateOptimalFontSize|requestAnimationFrame\(\(\) => \{\s*const containerWidth/);
  // Line changes swap the size in place; a font-size transition animated every fitted line.
  assert.doesNotMatch(rendererSource, /font-size \d+ms/);
  // A lyric that overflows even at the minimum size draws only the words that fit. Clamping
  // with overflow clipping let the next line's glyphs and shadow padding show under the last line.
  assert.doesNotMatch(rendererSource, /WebkitLineClamp|-webkit-box/);
  assert.match(rendererSource, /const truncatedTexts = useKineticText \? null : maxLinesFitState\.lines/);

  assert.match(fitHookSource, /useLayoutEffect\(/);
  assert.match(fitHookSource, /new ResizeObserver\(/);
  assert.match(fitHookSource, /addEventListener\('loadingdone'/);
  assert.doesNotMatch(fitHookSource, /document\.body\.appendChild/);
});

test('output windows report autosizing without rewriting their own settings', () => {
  // Each report used to replace the output's settings object and re-render the whole frame.
  assert.doesNotMatch(outputPageSource, /updateOutputSettings\(\{ autosizerActive/);
  assert.match(outputPageSource, /const handleAutosizeChange = useCallback\(/);
});

test('a lyric that overflows at the minimum size keeps whole blocks, then cuts the one crossing max lines', () => {
  // The reported case: a lyric on two lines and its translation on two more, with max lines 3.
  assert.deepEqual(planTruncation([2, 2], 3), { keepBlocks: 1, cutBlock: 1, linesLeft: 1 });
  assert.deepEqual(planTruncation([4, 1], 3), { keepBlocks: 0, cutBlock: 0, linesLeft: 3 });
  assert.deepEqual(planTruncation([0, 5], 2), { keepBlocks: 1, cutBlock: 1, linesLeft: 2 });
  // Blocks that fill max lines exactly: the last kept block carries the ellipsis.
  assert.deepEqual(planTruncation([3, 1], 3), { keepBlocks: 0, cutBlock: 0, linesLeft: 3 });
  assert.deepEqual(planTruncation([1, 2, 0], 3), null);
});

test('lyrics are cut between words, with separators dropped before the ellipsis', () => {
  assert.deepEqual(splitTruncationPieces('Akọro, akọrọ, akọ ọmara'), ['Akọro, ', 'akọrọ, ', 'akọ ', 'ọmara']);
  assert.deepEqual(splitTruncationPieces('(kelo vasta) orin'), ['(kelo ', 'vasta) ', 'orin']);
  assert.deepEqual(splitTruncationPieces(''), []);
  assert.equal(formatTruncatedText('Akọro, akọrọ, '), 'Akọro, akọrọ…');
  assert.equal(formatTruncatedText('kelo vasta.'), 'kelo vasta…');
  assert.equal(formatTruncatedText(''), '…');
});

test('a truncated lyric never draws past max lines', () => {
  // Each character is one unit wide on 20-unit lines.
  const wrap = (text) => {
    let lines = 0;
    let width = 0;
    for (const word of text.split(' ').filter(Boolean)) {
      if (lines === 0 || width + 1 + word.length > 20) {
        lines += Math.max(1, Math.ceil(word.length / 20));
        width = word.length % 20 || 20;
      } else {
        width += 1 + word.length;
      }
    }
    return lines;
  };
  const texts = ['kelo vasta orin moro brava tisane', 'akọro akọrọ akọ akọrọ ọmara ọmara'];
  const counts = texts.map(wrap);
  assert.deepEqual(counts, [2, 2]);

  const lines = truncateLyricBlocks({ texts, blockLineCounts: counts, maxLines: 3, countLinesOf: (_, text) => wrap(text) });
  assert.equal(lines.length, 2);
  assert.equal(lines[0], texts[0]);
  assert.match(lines[1], /…$/);
  assert.ok(wrap(lines[1]) <= 1, lines[1]);
  assert.ok(lines[1].length > 'akọro…'.length, 'keeps as many words as fit');

  // A single word longer than the lines left is cut inside the word.
  const [cut] = truncateLyricBlocks({
    texts: ['x'.repeat(70)],
    blockLineCounts: [4],
    maxLines: 2,
    countLinesOf: (_, text) => wrap(text),
  });
  assert.ok(wrap(cut) <= 2 && cut.length > 30 && cut.endsWith('…'), cut);

  assert.equal(truncateLyricBlocks({ texts, blockLineCounts: counts, maxLines: 4, countLinesOf: () => 1 }), null);
});
