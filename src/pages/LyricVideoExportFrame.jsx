import React, { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import LyricVisualFrame from '../components/output/LyricVisualFrame';
import IntroOverlay from '../components/LyricVideoStudio/IntroOverlay';
import ButterchurnBackground from '../components/LyricVideoStudio/ButterchurnBackground';
import {
  getLyricVideoExportFrame,
  getLyricVideoSongStartMs,
  planLyricVideoExportFrames,
} from '../utils/lyricVideoTimeline';
import { createLyricVideoFrameReader } from '../utils/lyricVideoFrameReader';
import { isButterchurnBackground, normalizeLyricVideoVisualizer } from '../../shared/lyricVideoVisualizer.js';

const SETTLE_TIMEOUT_MS = 15_000;
const BACKGROUND_LAYERS = '[data-background-layer-key], [data-lyric-background-color]';

const nextFrame = () => new Promise((resolve) => { requestAnimationFrame(() => resolve()); });

// A captured picture can stay on screen for many seconds of video, so fonts and images must be
// in place first.
const waitUntilSettled = async (root, expectsBackground) => {
  await document.fonts?.ready;
  const deadline = performance.now() + SETTLE_TIMEOUT_MS;
  for (;;) {
    const layers = [...root.querySelectorAll(BACKGROUND_LAYERS)];
    if (layers.some((layer) => layer.tagName === 'IMG' && layer.complete && layer.naturalWidth === 0)) {
      throw new Error('The background image could not be loaded for export. Choose it again and try once more.');
    }
    const backgroundReady = !expectsBackground
      || (layers.length > 0 && layers.every((layer) => getComputedStyle(layer).opacity === '1'));
    if (backgroundReady && [...root.querySelectorAll('img')].every((image) => image.complete)) return;
    if (performance.now() > deadline) throw new Error('The video background took too long to load for export.');
    await nextFrame();
  }
};

/**
 * Draws lyric video frames for the export process (main/ipc/lyricVideoExport.js), which drives
 * it through `window.__lyricVideoExport`.
 */
export default function LyricVideoExportFrame() {
  const [payload, setPayload] = useState(null);
  const [currentTimeMs, setCurrentTimeMs] = useState(0);
  const [pictureId, setPictureId] = useState(0);
  const rootRef = useRef(null);
  const payloadRef = useRef(null);
  const visualizerRef = useRef(null);
  const loadWaiterRef = useRef(null);

  useEffect(() => {
    let segments = [];
    let reader = null;
    let shownKey = null;
    const lyricPictures = new Map();

    window.__lyricVideoExport = {
      load: (nextPayload) => new Promise((resolve, reject) => {
        payloadRef.current = nextPayload;
        if (isButterchurnBackground(nextPayload.visualizer)) loadWaiterRef.current = { resolve, reject };
        setPayload(nextPayload);
        if (!loadWaiterRef.current) resolve(true);
      }),

      plan: (frameCount) => {
        segments = planLyricVideoExportFrames(payloadRef.current, frameCount);
        return segments;
      },

      // The id is painted with the picture, so a capture can be matched to what it should show.
      show: async (timeMs, id) => {
        const { settings, renderMode } = payloadRef.current;
        flushSync(() => setCurrentTimeMs(timeMs));
        const media = settings.fullScreenBackgroundType === 'media' ? settings.fullScreenBackgroundMedia : null;
        const expectsBackground = renderMode === 'picture' && settings.fullScreenMode
          && Boolean(settings.fullScreenBackgroundType === 'color' || media?.url || media?.dataUrl);
        await waitUntilSettled(rootRef.current, expectsBackground);
        flushSync(() => setPictureId(id));
        await nextFrame();
        return true;
      },

      setLyricPicture: async (key, dataUrl) => {
        const image = new Image();
        image.src = dataUrl;
        await image.decode();
        lyricPictures.set(key, await createImageBitmap(image, { premultiplyAlpha: 'premultiply' }));
        return true;
      },

      resetVisualizer: async () => {
        await visualizerRef.current.waitUntilReady();
        shownKey = null;
        return visualizerRef.current.reset();
      },

      renderVisualizerFrames: async (startFrame, count) => {
        const { exportSettings, visualizer } = payloadRef.current;
        const { fps } = exportSettings;
        const brightness = 1 - normalizeLyricVideoVisualizer(visualizer).dimming / 100;
        reader ||= createLyricVideoFrameReader(exportSettings);
        for (let index = 0; index < count; index += 1) {
          const frame = startFrame + index;
          const { key } = segments.findLast((segment) => segment.startFrame <= frame);
          if (key !== shownKey) {
            reader.setLyrics(lyricPictures.get(key));
            shownKey = key;
          }
          await visualizerRef.current.renderFrame({ timelineTimeMs: frame * (1000 / fps), elapsedTime: 1 / fps });
          reader.queueFrame(index, visualizerRef.current.getCanvas(), { brightness });
        }
        return reader.readFrames(count);
      },
    };

    return () => {
      loadWaiterRef.current?.reject(new Error('Export renderer was closed before the visualizer initialized.'));
      loadWaiterRef.current = null;
      reader?.dispose();
      lyricPictures.forEach((bitmap) => bitmap.close());
      delete window.__lyricVideoExport;
    };
  }, []);

  const settleLoad = (outcome, value) => {
    loadWaiterRef.current?.[outcome](value);
    loadWaiterRef.current = null;
  };

  if (!payload) return null;

  const { exportSettings, settings, visualizer } = payload;
  const { width, height, fps } = exportSettings;
  const visualizerEnabled = isButterchurnBackground(visualizer);
  const drawsBackground = payload.renderMode === 'picture';
  const { line, activeLine, introOpacity } = getLyricVideoExportFrame(payload, currentTimeMs);

  return (
    <div className="fixed left-0 top-0 overflow-hidden" style={{ width, height: height + payload.markerHeight }}>
      {visualizerEnabled && (
        // Rendered but not shown: its frames are read straight from the canvas.
        <div className="invisible">
          <ButterchurnBackground
            ref={visualizerRef}
            enabled
            visualizer={visualizer}
            audioSource={payload.audio.sourceUrl}
            audioStartTimeMs={getLyricVideoSongStartMs(payload)}
            width={width}
            height={height}
            fps={fps}
            manual
            onReady={() => settleLoad('resolve', true)}
            onError={(error) => settleLoad('reject', error)}
          />
        </div>
      )}
      <div ref={rootRef} className={`absolute left-0 top-0 overflow-hidden ${drawsBackground ? 'bg-black' : ''}`} style={{ width, height }}>
        <LyricVisualFrame
          line={line}
          currentLine={activeLine}
          settings={settings}
          visible={Boolean(line)}
          active
          previewMode
          disableAnimations
          frameKey={line || 'gap'}
          label="Lyric Video Export"
          className="relative h-full w-full overflow-hidden"
          renderBackgroundLayer={drawsBackground}
        />
        {introOpacity > 0 && (
          <IntroOverlay intro={payload.intro} title={payload.title} currentTimeMs={currentTimeMs} canvasHeight={height} />
        )}
      </div>
      {/* The picture id in black and white blocks, just below the picture; cropped off after capture. */}
      <div className="absolute left-0 flex bg-black" style={{ top: height, width, height: payload.markerHeight }}>
        {Array.from({ length: payload.markerBits }, (_, bit) => (
          <span key={bit} style={{ width: payload.markerHeight, background: (pictureId >> bit) & 1 ? '#fff' : '#000' }} />
        ))}
      </div>
    </div>
  );
}
