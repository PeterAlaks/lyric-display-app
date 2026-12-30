import { promisify } from 'util';
import { crc32, deflate } from 'zlib';

const deflateAsync = promisify(deflate);

// FFmpeg arguments and input files for lyric video exports. Kept free of Electron so they can be tested.

// H.264 in MP4 is read as BT.709 by players, so pictures are converted and labelled as such.
const TO_BT709 = 'out_color_matrix=bt709:out_range=tv';
const COLOR_LABELS = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'];

export const getSoftwareEncoderPlan = (mode) => ({
  encoder: 'libx264',
  label: mode === 'best' ? 'libx264 best quality' : mode === 'faster' ? 'libx264 faster fallback' : 'libx264 balanced',
  hardware: false,
  mode,
});

const getEncoderQualityArgs = ({ encoder, mode, width, height, fps }) => {
  if (encoder === 'libx264') {
    if (mode === 'best') return ['-preset', 'slow', '-crf', '18'];
    if (mode === 'faster') return ['-preset', 'ultrafast', '-crf', '23'];
    return ['-preset', 'veryfast', '-crf', '20'];
  }

  const pixelsPerSecond = Math.max(1, width * height * fps);
  const targetMbps = Math.round(Math.min(24, Math.max(4, (pixelsPerSecond * 0.07) / 1_000_000)));
  const rateArgs = ['-b:v', `${targetMbps}M`, '-maxrate', `${Math.round(targetMbps * 1.5)}M`, '-bufsize', `${targetMbps * 2}M`];
  if (encoder === 'h264_nvenc') return ['-preset', 'fast', ...rateArgs];
  if (encoder === 'h264_amf') return ['-quality', 'speed', ...rateArgs];
  if (encoder === 'h264_qsv') return ['-preset', 'veryfast', ...rateArgs];
  return rateArgs;
};

export const getEncoderOutputArgs = ({ encoder, mode, width, height, fps }) => [
  '-c:v', encoder,
  ...getEncoderQualityArgs({ encoder, mode, width, height, fps }),
  '-pix_fmt', 'yuv420p',
];

/**
 * A list FFmpeg reads as a video that holds each picture for a number of frames.
 * Pictures default to 25 fps timing, which would shift changes by up to a frame; `precise`
 * times them in milliseconds instead (FFmpeg 5 and later).
 */
export const createFrameList = (pictures, fps, { precise = true } = {}) => [
  'ffconcat version 1.0',
  ...pictures.flatMap(({ file, frameCount }) => [
    `file '${file}'`,
    ...(precise ? ['option framerate 1000'] : []),
    `duration ${(frameCount / fps).toFixed(6)}`,
  ]),
  '',
].join('\n');

/**
 * @param {object} options
 * @param {{ type: 'pictures', listPath: string, backgroundVideo?: { filePath: string, opacity?: number } } | { type: 'stream' }} options.source
 *   `pictures` holds a list of still frames, over a looping video when one is given. `stream`
 *   reads finished NV12 frames from stdin.
 */
export const createExportArgs = ({ source, settings, encoderPlan, audioPath, outputPath }) => {
  const { width, height, fps, totalDurationMs, audioDelayMs = 0 } = settings;
  const inputs = [];
  let filter;

  if (source.type === 'stream') {
    inputs.push(
      '-f', 'rawvideo', '-pix_fmt', 'nv12', '-video_size', `${width}x${height}`, '-framerate', String(fps),
      '-colorspace', 'bt709', '-color_range', 'tv', '-i', 'pipe:0'
    );
    filter = '[0:v]format=yuv420p[v]';
  } else {
    inputs.push('-f', 'concat', '-safe', '0', '-i', source.listPath);
    if (source.backgroundVideo) {
      const { filePath, opacity = 1 } = source.backgroundVideo;
      inputs.push('-stream_loop', '-1', '-i', filePath);
      const dim = opacity < 1
        ? `,lutyuv=y=16+(val-16)*${opacity}:u=128+(val-128)*${opacity}:v=128+(val-128)*${opacity}`
        : '';
      filter = [
        `[1:v]fps=${fps},scale=${width}:${height}:force_original_aspect_ratio=increase:${TO_BT709},crop=${width}:${height},setsar=1,format=yuv420p${dim}[bg]`,
        `[0:v]scale=${TO_BT709},format=yuva420p,fps=${fps}[lyrics]`,
        '[bg][lyrics]overlay=0:0:format=yuv420:eof_action=repeat[v]',
      ].join(';');
    } else {
      // Converted before the frame rate is filled in, so each picture is converted once.
      filter = `[0:v]scale=${TO_BT709},format=yuv420p,setsar=1,fps=${fps},tpad=stop_mode=clone:stop=-1[v]`;
    }
  }

  const audioIndex = source.backgroundVideo ? 2 : 1;
  return [
    '-y', '-hide_banner', '-nostats', '-progress', 'pipe:1',
    ...(encoderPlan.extraInputArgs || []),
    ...inputs,
    '-itsoffset', String(audioDelayMs / 1000), '-i', audioPath,
    '-filter_complex', filter,
    '-map', '[v]', '-map', `${audioIndex}:a:0?`,
    ...(encoderPlan.extraOutputArgs || []),
    ...getEncoderOutputArgs({ ...encoderPlan, width, height, fps }),
    ...COLOR_LABELS,
    '-c:a', 'aac', '-b:a', '192k',
    '-t', String(totalDurationMs / 1000),
    '-movflags', '+faststart',
    outputPath,
  ];
};

const pngChunk = (type, data) => {
  const chunk = Buffer.alloc(data.length + 12);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, 'latin1');
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, data.length + 8)), data.length + 8);
  return chunk;
};

/**
 * Write 32-bit pixels as an opaque PNG. Compression runs off the main thread, unlike
 * nativeImage.toPNG(), which blocks it for most of a second on a photo background.
 */
export const encodeOpaquePng = async (bitmap, { width, height, redFirst = false }) => {
  const red = redFirst ? 0 : 2;
  const blue = 2 - red;
  const stride = width * 4;
  const rows = Buffer.allocUnsafe((width * 3 + 1) * height);
  let out = 0;
  for (let y = 0; y < height; y += 1) {
    // Each row stores its difference from the row above, which compresses far better.
    rows[out] = y > 0 ? 2 : 0;
    out += 1;
    for (let at = y * stride, end = at + stride; at < end; at += 4) {
      rows[out] = bitmap[at + red] - (y > 0 ? bitmap[at + red - stride] : 0);
      rows[out + 1] = bitmap[at + 1] - (y > 0 ? bitmap[at + 1 - stride] : 0);
      rows[out + 2] = bitmap[at + blue] - (y > 0 ? bitmap[at + blue - stride] : 0);
      out += 3;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', await deflateAsync(rows, { level: 1 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
};
