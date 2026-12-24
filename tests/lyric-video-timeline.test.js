import assert from 'node:assert/strict';
import test from 'node:test';
import { inflateSync } from 'node:zlib';
import {
  getActiveLyricVideoLine,
  getLyricVideoExportFrame,
  planLyricVideoExportFrames,
  timestampCsToMs,
} from '../src/utils/lyricVideoTimeline.js';
import { createExportArgs, createFrameList, encodeOpaquePng, getSoftwareEncoderPlan } from '../main/ipc/lyricVideoEncoding.js';

const lyrics = ['Intro', 'Verse', 'Chorus'];
const timestamps = [100, 250, 500];

test('converts centisecond timestamps to milliseconds', () => {
  assert.equal(timestampCsToMs(123), 1230);
  assert.equal(timestampCsToMs(null), null);
});

test('finds active line from audio time', () => {
  const result = getActiveLyricVideoLine({
    lyrics,
    timestamps,
    currentTimeMs: 2600,
    clearAfterMs: 5000,
  });

  assert.equal(result.activeIndex, 1);
  assert.equal(result.activeLine, 'Verse');
  assert.equal(result.nextIndex, 2);
  assert.equal(result.inGap, false);
  assert.equal(result.progressToNext > 0, true);
});

test('positive offset advances the lyric timeline', () => {
  const result = getActiveLyricVideoLine({
    lyrics,
    timestamps,
    currentTimeMs: 500,
    offsetMs: 600,
  });

  assert.equal(result.activeIndex, 0);
});

test('returns no active line when timestamps are missing', () => {
  const result = getActiveLyricVideoLine({
    lyrics,
    timestamps: [null, null, null],
    currentTimeMs: 3000,
  });

  assert.deepEqual(result, {
    activeIndex: null,
    activeLine: null,
    nextIndex: null,
    progressToNext: 0,
    inGap: false,
    gapMs: 0,
  });
});

test('clears between lines after clearAfterMs for background-only gaps', () => {
  const result = getActiveLyricVideoLine({
    lyrics,
    timestamps,
    currentTimeMs: 1800,
    gapBehavior: 'background-only',
    clearAfterMs: 500,
  });

  assert.equal(result.activeIndex, null);
  assert.equal(result.activeLine, null);
  assert.equal(result.nextIndex, 1);
  assert.equal(result.inGap, true);
  assert.equal(result.gapMs, 300);
});

test('keeps previous line during gaps when requested', () => {
  const result = getActiveLyricVideoLine({
    lyrics,
    timestamps,
    currentTimeMs: 1800,
    gapBehavior: 'keep-previous-line',
    clearAfterMs: 500,
  });

  assert.equal(result.activeIndex, 0);
  assert.equal(result.activeLine, 'Intro');
  assert.equal(result.inGap, true);
});

test('seeking before first lyric reports next index only', () => {
  const result = getActiveLyricVideoLine({
    lyrics,
    timestamps,
    currentTimeMs: 250,
  });

  assert.equal(result.activeIndex, null);
  assert.equal(result.nextIndex, 0);
  assert.equal(result.progressToNext, 0);
});

test('metadata never becomes the pre-lyric active line', () => {
  const result = getActiveLyricVideoLine({
    lyrics: ['[id: 42]', 'First lyric'],
    timestamps: [0, 300],
    currentTimeMs: 2000,
  });

  assert.equal(result.activeIndex, null);
  assert.equal(result.activeLine, null);
  assert.equal(result.nextIndex, 1);
});

test('seeking after last lyric can clear the last line', () => {
  const result = getActiveLyricVideoLine({
    lyrics,
    timestamps,
    currentTimeMs: 9000,
    clearAfterMs: 1000,
  });

  assert.equal(result.activeIndex, null);
  assert.equal(result.activeLine, null);
  assert.equal(result.nextIndex, null);
  assert.equal(result.progressToNext, 1);
  assert.equal(result.inGap, true);
});

test('duplicate and null timestamps resolve deterministically', () => {
  const result = getActiveLyricVideoLine({
    lyrics: ['First', 'Duplicate', 'Untimed', 'Next'],
    timestamps: [100, 100, null, 200],
    currentTimeMs: 1000,
    clearAfterMs: 5000,
  });

  assert.equal(result.activeIndex, 1);
  assert.equal(result.activeLine, 'Duplicate');
  assert.equal(result.nextIndex, 3);
});

const exportPayload = (overrides = {}) => ({
  lyrics,
  timestamps,
  gapBehavior: 'background-only',
  clearAfterMs: 1000,
  title: 'Song',
  exportSettings: { fps: 30, introPaddingMs: 0 },
  ...overrides,
});

test('export draws a picture only when the frame changes, and never misses a change', () => {
  for (const overrides of [
    {},
    { offsetMs: -137 },
    { gapBehavior: 'show-title' },
    { exportSettings: { fps: 24, introPaddingMs: 510 }, intro: { enabled: true, durationMs: 2000 } },
    { exportSettings: { fps: 59.94, introPaddingMs: 0 }, gapBehavior: 'keep-previous-line' },
  ]) {
    const payload = exportPayload(overrides);
    const { fps } = payload.exportSettings;
    const frameCount = Math.ceil(9 * fps);
    const segments = planLyricVideoExportFrames(payload, frameCount);

    // Holding each picture must match working out every single frame.
    const held = segments.flatMap((segment) => Array(segment.frameCount).fill(segment.key));
    const exact = Array.from({ length: frameCount }, (_, frame) => getLyricVideoExportFrame(payload, frame * (1000 / fps)).key);
    assert.deepEqual(held, exact);
    segments.forEach((segment, index) => {
      assert.equal(segment.startFrame, segments.slice(0, index).reduce((sum, entry) => sum + entry.frameCount, 0));
      assert.notEqual(segment.key, segments[index + 1]?.key);
    });
  }

  assert.equal(planLyricVideoExportFrames(exportPayload(), 270).length, 7);
});

test('repeated lyric lines and gaps share one picture in an export', () => {
  const segments = planLyricVideoExportFrames(exportPayload({ lyrics: ['Hallelujah', 'Praise', 'Hallelujah'] }), 270);
  assert.deepEqual(segments.map((segment) => segments.findIndex((entry) => entry.key === segment.key)), [0, 1, 0, 3, 0, 1, 0]);
});

test('held export pictures keep frame-accurate durations', () => {
  const list = createFrameList([{ file: '0.png', frameCount: 7 }, { file: '1.png', frameCount: 1 }], 30);
  assert.equal(list, [
    'ffconcat version 1.0',
    "file '0.png'", 'option framerate 1000', 'duration 0.233333',
    "file '1.png'", 'option framerate 1000', 'duration 0.033333',
    '',
  ].join('\n'));
  // FFmpeg 4 does not know per-file options.
  assert.equal(createFrameList([{ file: '0.png', frameCount: 7 }], 30, { precise: false }).includes('option'), false);
});

test('export arguments keep the chosen size, colours, and length for every background', () => {
  const settings = { width: 1920, height: 1080, fps: 30, totalDurationMs: 60_000, audioDelayMs: 3500 };
  const common = { settings, encoderPlan: getSoftwareEncoderPlan('balanced'), audioPath: 'song.mp3', outputPath: 'out.mp4' };
  const after = (args, flag) => args[args.indexOf(flag) + 1];

  const held = createExportArgs({ ...common, source: { type: 'pictures', listPath: 'frames.txt' } });
  const video = createExportArgs({ ...common, source: { type: 'pictures', listPath: 'frames.txt', backgroundVideo: { filePath: 'loop.mp4', opacity: 0.5 } } });
  const streamed = createExportArgs({ ...common, source: { type: 'stream' } });

  for (const args of [held, video, streamed]) {
    assert.equal(after(args, '-colorspace'), 'bt709');
    assert.equal(after(args, '-t'), '60');
    assert.equal(after(args, '-itsoffset'), '3.5');
    assert.equal(args.at(-1), 'out.mp4');
  }
  assert.equal(held.includes('-stream_loop'), false);
  assert.equal(after(video, '-stream_loop'), '-1');
  assert.match(after(video, '-filter_complex'), /crop=1920:1080/);
  assert.match(after(video, '-filter_complex'), /lutyuv/);
  assert.equal(after(streamed, '-video_size'), '1920x1080');
  assert.equal(after(streamed, '-i'), 'pipe:0');
});

test('exported pictures keep their colors in either channel order', async () => {
  // Two rows of one pixel: orange above blue.
  const pictures = [
    { redFirst: true, bitmap: Buffer.from([250, 120, 10, 255, 5, 20, 200, 255]) },
    { redFirst: false, bitmap: Buffer.from([10, 120, 250, 255, 200, 20, 5, 255]) },
  ];
  for (const { redFirst, bitmap } of pictures) {
    const png = await encodeOpaquePng(bitmap, { width: 1, height: 2, redFirst });
    const data = png.subarray(png.indexOf('IDAT') + 4, png.indexOf('IEND') - 8);
    const [, r, g, b, filter, dr, dg, db] = inflateSync(data);
    assert.deepEqual([r, g, b], [250, 120, 10]);
    assert.equal(filter, 2);
    assert.deepEqual([(r + dr) % 256, (g + dg) % 256, (b + db) % 256], [5, 20, 200]);
  }
});
