import { BrowserWindow, app, ipcMain, nativeImage } from 'electron';
import { nativeDialog } from '../modalBridge.js';
import { spawn } from 'child_process';
import { createHash } from 'crypto';
import { access, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'fs/promises';
import { constants as fsConstants } from 'fs';
import path from 'path';
import { isDev, resolveProductionPath } from '../paths.js';
import {
  grantLyricVideoMediaFile,
  revokeLyricVideoMediaFile,
} from '../lyricVideoMediaProtocol.js';
import * as userPreferences from '../userPreferences.js';
import {
  isButterchurnBackground,
  normalizeLyricVideoVisualizer,
} from '../../shared/lyricVideoVisualizer.js';
import { extractZipArchive } from '../archiveExtraction.js';
import { runProbeProcess } from './ffmpegProbe.js';
import { createExportArgs, createFrameList, encodeOpaquePng, getEncoderOutputArgs, getSoftwareEncoderPlan } from './lyricVideoEncoding.js';
import { getBackendPort } from '../backend.js';

let activeExport = null;
const hardwareEncoderProbeCache = new Map();

const MAX_EXPORT_FRAMES = 250_000;
const FFMPEG_READINESS_TIMEOUT_MS = 6000;
const ENCODER_PROBE_TIMEOUT_MS = 8000;
const FFMPEG_DISCOVERY_MAX_ENTRIES = 2500;
const FFMPEG_DISCOVERY_MAX_DEPTH = 5;
// A strip below each captured picture carries its id, so a capture taken before the page
// repainted is recognized and taken again.
const MARKER_HEIGHT = 4;
const MARKER_BITS = 10;
const MAX_CAPTURE_ATTEMPTS = 400;
const MAX_PENDING_PICTURES = 4;
const VISUALIZER_BATCH_BYTES = 32 * 1024 * 1024;
const MAX_VISUALIZER_BATCH_FRAMES = 8;
const EXPORT_PERFORMANCE_MODES = new Set(['balanced', 'faster', 'best']);
const VALID_GAP_BEHAVIORS = new Set([
  'background-only',
  'blank',
  'show-title',
  'keep-previous-line',
]);
const AUDIO_MIME_TYPES = {
  '.aac': 'audio/aac',
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
};

const clampNumber = (value, fallback, min, max) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const nowMs = () => Number(process.hrtime.bigint()) / 1_000_000;

const sanitizeFileNamePart = (value, fallback = 'lyric-video') => {
  const cleaned = String(value || fallback)
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  return cleaned || fallback;
};

const ensureMp4FileName = (fileName) => (
  String(fileName || '').toLowerCase().endsWith('.mp4') ? fileName : `${fileName}.mp4`
);

const waitForLoad = (win) => new Promise((resolve, reject) => {
  const timeout = setTimeout(() => {
    cleanup();
    reject(new Error('Export renderer did not finish loading'));
  }, 20_000);

  const cleanup = () => {
    clearTimeout(timeout);
    win.webContents.removeListener('did-finish-load', onLoad);
    win.webContents.removeListener('did-fail-load', onFail);
  };

  const onLoad = () => {
    cleanup();
    resolve();
  };

  const onFail = (_event, _code, description) => {
    cleanup();
    reject(new Error(description || 'Export renderer failed to load'));
  };

  win.webContents.once('did-finish-load', onLoad);
  win.webContents.once('did-fail-load', onFail);
});

const writeToStream = async (stream, chunk) => {
  if (!stream || stream.destroyed || stream.writableEnded || stream.closed) {
    throw new Error('FFmpeg input stream is closed.');
  }

  await new Promise((resolve, reject) => {
    stream.write(chunk, (error) => {
      if (error) reject(error);
      else resolve();
    });
  });
};

const getFfmpegExecutableNames = () => (
  process.platform === 'win32' ? ['ffmpeg.exe', 'ffmpeg'] : ['ffmpeg']
);

const isFfmpegExecutableName = (filePath) => {
  const fileName = path.basename(String(filePath || '')).toLowerCase();
  return getFfmpegExecutableNames().includes(fileName);
};

const isZipFile = (filePath) => String(filePath || '').toLowerCase().endsWith('.zip');

const isVideoMedia = (media = {}) => (
  media?.mimeType?.startsWith?.('video/')
  || (!media?.mimeType && typeof media?.url === 'string' && /\.(mp4|webm|ogg|m4v|mov)$/i.test(media.url))
);

const fileExists = async (filePath) => {
  try {
    await access(filePath, fsConstants.F_OK);
    return true;
  } catch {
    return false;
  }
};

const getBundledFfmpegCandidates = () => {
  const names = getFfmpegExecutableNames();
  const roots = [
    resolveProductionPath('ffmpeg'),
    resolveProductionPath('bin'),
    resolveProductionPath('vendor', 'ffmpeg'),
    path.join(process.resourcesPath || '', 'ffmpeg'),
    path.join(process.resourcesPath || '', 'bin'),
  ].filter(Boolean);

  return roots.flatMap((root) => names.map((name) => path.join(root, name)));
};

// Single trust boundary for choosing the FFmpeg executable. Configured paths
// (advanced.ffmpegPath) are validated by name (isFfmpegExecutableName) and existence before
// use; FFMPEG_PATH is an operator-supplied escape hatch; bundled candidates are validated by
// construction. The final `return 'ffmpeg'` is the intentional bare-command fallback that must
// stay unmodified so FFmpeg is discovered via the OS PATH — never wrap it in path.resolve() at
// a spawn site, which would turn it into <cwd>/ffmpeg and defeat PATH lookup.
const resolveFfmpegPath = async () => {
  const savedPath = userPreferences.getPreference('advanced.ffmpegPath');
  if (typeof savedPath === 'string' && savedPath.trim()) {
    const normalizedSavedPath = savedPath.trim();
    if (isFfmpegExecutableName(normalizedSavedPath) && await fileExists(normalizedSavedPath)) {
      return normalizedSavedPath;
    }
    console.warn('[LyricVideoExport] Ignoring saved FFmpeg path because it is not an ffmpeg executable', {
      ffmpegPath: normalizedSavedPath,
    });
  }

  if (process.env.FFMPEG_PATH && process.env.FFMPEG_PATH.trim()) {
    return process.env.FFMPEG_PATH.trim();
  }

  for (const candidate of getBundledFfmpegCandidates()) {
    if (await fileExists(candidate)) {
      return candidate;
    }
  }

  return 'ffmpeg';
};

const getFfmpegDiscoveryDirectory = () => path.join(app.getPath('userData'), 'ffmpeg');

const scoreFfmpegCandidate = (filePath) => {
  const normalized = String(filePath || '').replace(/\\/g, '/').toLowerCase();
  let score = 0;
  if (normalized.endsWith('/bin/ffmpeg.exe') || normalized.endsWith('/bin/ffmpeg')) score += 100;
  if (normalized.includes('/bin/')) score += 20;
  if (normalized.includes('ffmpeg')) score += 5;
  return score;
};

const findFfmpegExecutableInDirectory = async (rootPath) => {
  const rootStat = await stat(rootPath);
  if (rootStat.isFile()) {
    return isFfmpegExecutableName(rootPath) ? rootPath : null;
  }
  if (!rootStat.isDirectory()) return null;

  const queue = [{ dirPath: rootPath, depth: 0 }];
  const candidates = [];
  let visitedEntries = 0;

  while (queue.length > 0 && visitedEntries < FFMPEG_DISCOVERY_MAX_ENTRIES) {
    const { dirPath, depth } = queue.shift();
    let entries = [];
    try {
      entries = await readdir(dirPath, { withFileTypes: true });
    } catch {
      continue;
    }

    const orderedEntries = entries.sort((left, right) => {
      const leftName = left.name.toLowerCase();
      const rightName = right.name.toLowerCase();
      if (leftName === 'bin') return -1;
      if (rightName === 'bin') return 1;
      return leftName.localeCompare(rightName);
    });

    for (const entry of orderedEntries) {
      visitedEntries += 1;
      if (visitedEntries > FFMPEG_DISCOVERY_MAX_ENTRIES) break;

      const entryPath = path.join(dirPath, entry.name);
      if (entry.isFile() && isFfmpegExecutableName(entry.name)) {
        candidates.push(entryPath);
        continue;
      }
      if (entry.isDirectory() && depth < FFMPEG_DISCOVERY_MAX_DEPTH) {
        queue.push({ dirPath: entryPath, depth: depth + 1 });
      }
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((left, right) => scoreFfmpegCandidate(right) - scoreFfmpegCandidate(left));
  return candidates[0];
};

const extractAndFindFfmpegExecutable = async (zipPath) => {
  const zipStat = await stat(zipPath);
  if (!zipStat.isFile()) return null;

  const hash = createHash('sha256')
    .update(`${zipPath}:${zipStat.size}:${zipStat.mtimeMs}`)
    .digest('hex')
    .slice(0, 16);
  const targetDir = path.join(getFfmpegDiscoveryDirectory(), hash);
  const markerPath = path.join(targetDir, '.lyricdisplay-ffmpeg-extracted');

  if (!await fileExists(markerPath)) {
    await rm(targetDir, { recursive: true, force: true });
    await mkdir(targetDir, { recursive: true });
    await extractZipArchive(zipPath, { dir: targetDir });
    await writeFile(markerPath, new Date().toISOString(), 'utf8');
  }

  return findFfmpegExecutableInDirectory(targetDir);
};

const resolveSelectedFfmpegPath = async (selectedPath) => {
  const selectedStat = await stat(selectedPath);
  if (selectedStat.isFile() && isFfmpegExecutableName(selectedPath)) {
    return {
      ffmpegPath: selectedPath,
      sourceType: 'executable',
    };
  }

  if (selectedStat.isFile() && isZipFile(selectedPath)) {
    const ffmpegPath = await extractAndFindFfmpegExecutable(selectedPath);
    return ffmpegPath
      ? { ffmpegPath, sourceType: 'zip', selectedPath }
      : { ffmpegPath: null, sourceType: 'zip', selectedPath };
  }

  if (selectedStat.isDirectory()) {
    const ffmpegPath = await findFfmpegExecutableInDirectory(selectedPath);
    return ffmpegPath
      ? { ffmpegPath, sourceType: 'directory', selectedPath }
      : { ffmpegPath: null, sourceType: 'directory', selectedPath };
  }

  return { ffmpegPath: null, sourceType: 'unknown', selectedPath };
};

const assertFfmpegAvailable = async (ffmpegPath) => new Promise((resolve, reject) => {
  console.info('[LyricVideoExport] FFmpeg availability probe spawning', { ffmpegPath });
  const child = spawn(ffmpegPath, ['-version'], { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore'] });
  let settled = false;
  const timeout = setTimeout(() => {
    try {
      child.kill('SIGTERM');
    } catch { }
    console.warn('[LyricVideoExport] FFmpeg availability probe timed out', {
      ffmpegPath,
      timeoutMs: FFMPEG_READINESS_TIMEOUT_MS,
    });
    settle(reject, new Error('FFmpeg did not respond in time. Choose a valid ffmpeg executable or install FFmpeg on PATH.'));
  }, FFMPEG_READINESS_TIMEOUT_MS);

  const settle = (callback, value) => {
    if (settled) return;
    settled = true;
    clearTimeout(timeout);
    callback(value);
  };

  child.once('error', (error) => {
    console.warn('[LyricVideoExport] FFmpeg availability probe failed to spawn', {
      ffmpegPath,
      error: error?.message || String(error),
    });
    settle(reject, new Error('FFmpeg was not found. Choose the FFmpeg executable in Lyric Video Studio, set FFMPEG_PATH, or install FFmpeg so it is available on PATH.'));
  });
  child.once('exit', (code) => {
    if (code === 0) {
      console.info('[LyricVideoExport] FFmpeg availability probe exited successfully', { ffmpegPath, code });
      settle(resolve);
    } else {
      console.warn('[LyricVideoExport] FFmpeg availability probe exited with failure', { ffmpegPath, code });
      settle(reject, new Error('FFmpeg is not available or could not be started.'));
    }
  });
});

const getFfmpegReadiness = async () => {
  const ffmpegPath = await resolveFfmpegPath();
  try {
    await assertFfmpegAvailable(ffmpegPath);
    return { available: true, ffmpegPath };
  } catch (error) {
    return {
      available: false,
      ffmpegPath,
      error: error?.message || 'FFmpeg is not available.',
    };
  }
};

const getExportFrameUrl = () => (
  isDev
    ? 'http://localhost:5173/lyric-video-export-frame'
    : `http://127.0.0.1:${getBackendPort()}/lyric-video-export-frame`
);

const getHardwareEncoderCandidates = async () => {
  if (process.platform === 'win32') {
    return [
      { encoder: 'h264_nvenc', label: 'NVIDIA NVENC' },
      { encoder: 'h264_qsv', label: 'Intel Quick Sync' },
      { encoder: 'h264_amf', label: 'AMD AMF' },
    ];
  }

  if (process.platform === 'darwin') {
    return [{ encoder: 'h264_videotoolbox', label: 'Apple VideoToolbox' }];
  }

  if (process.platform === 'linux') {
    console.info('[LyricVideoExport] Hardware encoder probe skipped', {
      encoder: 'h264_vaapi',
      reason: 'VAAPI is disabled for the compositor export path until the hardware-upload graph is verified.',
    });
  }

  return [];
};

const probeHardwareEncoder = async (ffmpegPath, candidate, exportSettings) => {
  const args = [
    '-hide_banner',
    '-loglevel', 'error',
    ...(candidate.extraInputArgs || []),
    '-f', 'lavfi',
    '-i', 'testsrc2=size=64x64:rate=1',
    '-frames:v', '1',
    '-an',
    ...(candidate.extraOutputArgs || []),
    ...getEncoderOutputArgs({
      encoder: candidate.encoder,
      mode: 'faster',
      width: exportSettings.width,
      height: exportSettings.height,
      fps: exportSettings.fps,
    }),
    '-f', 'null',
    '-',
  ];

  const result = await runProbeProcess(ffmpegPath, args, ENCODER_PROBE_TIMEOUT_MS, `${candidate.encoder} probe`);
  console.info('[LyricVideoExport] Hardware encoder probe result', {
    encoder: candidate.encoder,
    label: candidate.label,
    ok: result.ok,
    reason: result.reason,
    durationMs: result.durationMs,
    stderr: result.stderr,
  });
  return result;
};

const getVerifiedHardwareEncoder = async (ffmpegPath, exportSettings) => {
  const cacheKey = `${ffmpegPath}|${process.platform}`;
  if (!hardwareEncoderProbeCache.has(cacheKey)) {
    const candidates = await getHardwareEncoderCandidates();
    const results = [];
    let selected = null;

    for (const candidate of candidates) {
      const result = await probeHardwareEncoder(ffmpegPath, candidate, exportSettings);
      const entry = {
        encoder: candidate.encoder,
        label: candidate.label,
        ok: result.ok,
        reason: result.reason,
        durationMs: result.durationMs,
        stderr: result.stderr,
      };
      results.push(entry);
      if (result.ok && !selected) {
        selected = candidate;
        break;
      }
    }

    hardwareEncoderProbeCache.set(cacheKey, { selected, results });
  } else {
    console.info('[LyricVideoExport] Hardware encoder probe cache hit', { cacheKey });
  }

  return hardwareEncoderProbeCache.get(cacheKey);
};

const resolveEncoderPlan = async ({ ffmpegPath, mode, exportSettings, holdsPictures }) => {
  // Held pictures cost the software encoder almost nothing, so quality never has to be traded.
  if (holdsPictures) return getSoftwareEncoderPlan(mode === 'best' ? 'best' : 'balanced');
  if (mode !== 'faster') return getSoftwareEncoderPlan(mode);

  const probe = await getVerifiedHardwareEncoder(ffmpegPath, exportSettings);
  return probe?.selected ? { ...probe.selected, hardware: true, mode } : getSoftwareEncoderPlan(mode);
};

const getUploadDataRoots = () => {
  const userData = app.getPath('userData');
  return [
    path.join(userData, 'backend'),
    userData,
  ];
};

const getMediaUrlPathname = (urlPath) => {
  const text = String(urlPath || '').trim();
  if (!text) return '';
  try {
    if (/^[a-z][a-z\d+.-]*:\/\//i.test(text)) {
      return new URL(text).pathname;
    }
  } catch { }
  return text.split(/[?#]/)[0];
};

const getUploadedMediaPath = (urlPath) => {
  const pathname = getMediaUrlPathname(urlPath);
  const decoded = decodeURIComponent(pathname);
  const mappings = getUploadDataRoots().flatMap((dataRoot) => [
    {
      prefix: '/media/user-media/images/',
      dir: path.join(dataRoot, 'uploads', 'user-media', 'images'),
    },
    {
      prefix: '/media/user-media/videos/',
      dir: path.join(dataRoot, 'uploads', 'user-media', 'videos'),
    },
    {
      prefix: '/media/backgrounds/',
      dir: path.join(dataRoot, 'uploads', 'backgrounds'),
    },
  ]);

  const match = mappings.find(({ prefix }) => decoded.startsWith(prefix));
  if (!match) return null;

  const filename = path.basename(decoded.slice(match.prefix.length));
  if (!filename || filename !== decoded.slice(match.prefix.length)) return null;
  return path.join(match.dir, filename);
};

const resolveMediaFilePath = async (media = {}) => {
  if (!media?.url || media.dataUrl) return null;

  const candidates = [];
  if (media.bundled && typeof media.url === 'string') {
    candidates.push(resolveProductionPath('public', media.url.replace(/^[/\\]+/, '')));
  }

  const uploadedPath = getUploadedMediaPath(media.url);
  if (uploadedPath) candidates.push(uploadedPath);

  for (const candidate of candidates) {
    if (candidate && await fileExists(candidate)) {
      return candidate;
    }
  }

  return null;
};

// A background video plays behind the lyrics in FFmpeg. Any other background is drawn with them.
const getBackgroundVideo = async (settings = {}) => {
  const media = settings.fullScreenBackgroundMedia;
  if (!settings.fullScreenMode || settings.fullScreenBackgroundType !== 'media' || !media || !isVideoMedia(media)) return null;

  const filePath = await resolveMediaFilePath(media);
  if (!filePath) {
    throw new Error('The selected background video could not be resolved to a local media file for export. Re-select it from User Media and try again.');
  }
  return { filePath, bundled: media.bundled === true, opacity: clampNumber(settings.fullScreenBackgroundOpacity, 10, 0, 10) / 10 };
};

const materializeBundledBackground = async ({ plan, exportState }) => {
  if (!plan?.bundled || !plan.filePath) return plan;

  // Electron can read files inside app.asar, but FFmpeg is an external process and
  // cannot traverse the archive. Copy bundled media to a real temporary path first.
  const tempDir = await mkdtemp(path.join(app.getPath('temp'), 'lyric-video-media-'));
  exportState.tempDirs.push(tempDir);
  const sourceExtension = path.extname(plan.filePath).toLowerCase();
  const safeExtension = /^\.[a-z0-9]{1,10}$/.test(sourceExtension) ? sourceExtension : '';
  const materializedPath = path.join(tempDir, `background${safeExtension}`);
  await writeFile(materializedPath, await readFile(plan.filePath));

  return {
    ...plan,
    filePath: materializedPath,
  };
};

// Offscreen, because a normal window is shrunk to fit this computer's screen and scaled with it,
// which would change the size and layout of the video.
const createExportWindow = ({ width, height }) => {
  const win = new BrowserWindow({
    width,
    height: height + MARKER_HEIGHT,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      backgroundThrottling: false,
      offscreen: { deviceScaleFactor: 1 },
    },
  });
  win.setContentSize(width, height + MARKER_HEIGHT);
  win.webContents.setFrameRate(120);
  return win;
};

const readPictureId = (image, height) => {
  const strip = image.crop({ x: 0, y: height, width: MARKER_BITS * MARKER_HEIGHT, height: MARKER_HEIGHT }).toBitmap();
  const row = (MARKER_HEIGHT / 2) * MARKER_BITS * MARKER_HEIGHT;
  let id = 0;
  for (let bit = 0; bit < MARKER_BITS; bit += 1) {
    const offset = (row + bit * MARKER_HEIGHT + MARKER_HEIGHT / 2) * 4;
    // White is 255 in every channel whatever the channel order; black is not.
    if (Math.min(...strip.subarray(offset, offset + 4)) > 127) id |= 1 << bit;
  }
  return id;
};

const capturePicture = async ({ win, runInPage, timeMs, id, width, height }) => {
  await runInPage(`window.__lyricVideoExport.show(${timeMs}, ${id})`);
  for (let attempt = 0; attempt < MAX_CAPTURE_ATTEMPTS; attempt += 1) {
    const image = await win.webContents.capturePage();
    const size = image.getSize();
    if (size.width !== width || size.height !== height + MARKER_HEIGHT) {
      throw new Error(`The export renderer drew ${size.width}x${size.height - MARKER_HEIGHT} instead of ${width}x${height}.`);
    }
    if (readPictureId(image, height) === id) return image.crop({ x: 0, y: 0, width, height });
    await sleep(5);
  }
  throw new Error('The export renderer stopped drawing new frames.');
};

// Electron's bitmap channel order depends on the platform.
const isRedFirst = () => nativeImage
  .createFromDataURL('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC')
  .toBitmap()[0] > 127;

/** Run FFmpeg to completion, reporting encoded frames and optionally feeding its input. */
const runFfmpeg = async ({ ffmpegPath, args, exportState, onFrame, writeInput = null }) => {
  // nosemgrep: javascript.lang.security.detect-child-process.detect-child-process -- executable resolved at the resolveFfmpegPath() trust boundary; no shell, args passed as an array
  const ffmpeg = spawn(ffmpegPath, args, {
    windowsHide: true,
    shell: false,
    stdio: [writeInput ? 'pipe' : 'ignore', 'pipe', 'pipe'],
  });
  exportState.ffmpeg = ffmpeg;
  let stderr = '';
  ffmpeg.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-12000); });
  ffmpeg.stdout.on('data', (chunk) => {
    const frame = [...chunk.toString().matchAll(/^frame=\s*(\d+)/gm)].at(-1)?.[1];
    if (frame) onFrame?.(Number(frame));
  });
  ffmpeg.stdin?.on('error', () => { });

  const finished = new Promise((resolve, reject) => {
    ffmpeg.once('error', reject);
    ffmpeg.once('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`FFmpeg export failed.${stderr ? `\n${stderr}` : ''}`));
    });
  });
  finished.catch(() => { });

  try {
    if (writeInput) {
      try {
        await writeInput((chunk) => writeToStream(ffmpeg.stdin, chunk));
        ffmpeg.stdin.end();
      } catch (error) {
        // A closed input only says that FFmpeg stopped; its own message says why.
        if (ffmpeg.exitCode !== null || error?.code === 'EPIPE' || error?.code === 'EOF') await finished;
        throw error;
      }
    }
    await finished;
  } catch (error) {
    if (ffmpeg.exitCode === null && ffmpeg.pid) {
      ffmpeg.kill('SIGTERM');
      await Promise.race([finished.catch(() => { }), sleep(3000)]);
    }
    throw error;
  } finally {
    exportState.ffmpeg = null;
  }
};

/** Draw every distinct picture once and list how long each is held. */
const writePictures = async ({ win, runInPage, segments, settings, opaque, exportState, ffmpegPath, onProgress }) => {
  const directory = await mkdtemp(path.join(app.getPath('temp'), 'lyric-video-frames-'));
  exportState.tempDirs.push(directory);
  const { width, height } = settings;
  const redFirst = isRedFirst();
  const files = new Map();
  const pictures = [];
  const writes = [];
  try {
    for (const [index, segment] of segments.entries()) {
      if (!files.has(segment.key)) {
        const file = `${files.size}.png`;
        const id = (files.size + 1) % (1 << MARKER_BITS);
        const image = await capturePicture({ win, runInPage, timeMs: segment.timeMs, id, width, height });
        const write = (async () => writeFile(
          path.join(directory, file),
          opaque ? await encodeOpaquePng(image.toBitmap(), { width, height, redFirst }) : image.toPNG()
        ))();
        write.catch(() => { });
        writes.push(write);
        files.set(segment.key, file);
        // The next picture is drawn while these are written, but only so many are kept in memory.
        if (writes.length >= MAX_PENDING_PICTURES) await writes[writes.length - MAX_PENDING_PICTURES];
      }
      pictures.push({ file: files.get(segment.key), frameCount: segment.frameCount });
      onProgress((index + 1) / segments.length);
    }
    await Promise.all(writes);
  } finally {
    // The folder cannot be removed while a canceled export is still writing to it.
    await Promise.allSettled(writes);
  }

  const listPath = path.join(directory, 'frames.txt');
  await writeFile(listPath, createFrameList(pictures, settings.fps));
  const check = await runProbeProcess(
    ffmpegPath,
    ['-v', 'error', '-f', 'concat', '-safe', '0', '-i', listPath, '-frames:v', '1', '-f', 'null', '-'],
    FFMPEG_READINESS_TIMEOUT_MS,
    'frame list check'
  );
  if (!check.ok) await writeFile(listPath, createFrameList(pictures, settings.fps, { precise: false }));
  return { listPath, pictureCount: files.size };
};

/** Hand the visualizer page each distinct lyric picture, to be drawn over its frames. */
const loadLyricPictures = async ({ win, runInPage, segments, settings, onProgress }) => {
  const loaded = new Set();
  for (const [index, segment] of segments.entries()) {
    if (!loaded.has(segment.key)) {
      loaded.add(segment.key);
      const image = await capturePicture({ win, runInPage, timeMs: segment.timeMs, id: loaded.size % (1 << MARKER_BITS), ...settings });
      await runInPage(`window.__lyricVideoExport.setLyricPicture(${JSON.stringify(segment.key)}, 'data:image/png;base64,${image.toPNG().toString('base64')}')`);
    }
    onProgress((index + 1) / segments.length);
  }
  return loaded.size;
};

const writeVisualizerFrames = async ({ write, runInPage, frameCount, settings, onProgress }) => {
  const frameBytes = (settings.width * settings.height * 3) / 2;
  const batchSize = Math.max(1, Math.min(MAX_VISUALIZER_BATCH_FRAMES, Math.floor(VISUALIZER_BATCH_BYTES / frameBytes)));
  const render = (start) => {
    const count = Math.min(batchSize, frameCount - start);
    if (count <= 0) return null;
    const batch = runInPage(`window.__lyricVideoExport.renderVisualizerFrames(${start}, ${count})`);
    batch.catch(() => { });
    return batch;
  };

  await runInPage('window.__lyricVideoExport.resetVisualizer()');
  // The next batch renders while FFmpeg takes this one.
  let next = render(0);
  for (let start = 0; next; start += batchSize) {
    const bytes = await next;
    next = render(start + batchSize);
    await write(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    onProgress(Math.min(frameCount, start + batchSize) / frameCount);
  }
};

const waitForExportApi = async (win) => {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (!win || win.isDestroyed()) {
      throw new Error('Export renderer was closed before it initialized.');
    }

    const ready = await win.webContents.executeJavaScript(
      'typeof window.__lyricVideoExport === "object"',
      true
    ).catch(() => false);

    if (ready) return;
    await sleep(50);
  }

  throw new Error('Export renderer did not initialize.');
};

const sanitizeIntro = (intro = {}) => {
  const enabled = Boolean(intro?.enabled);
  return {
    enabled,
    title: String(intro?.title || '').slice(0, 120),
    subtitle: String(intro?.subtitle || '').slice(0, 160),
    details: String(intro?.details || '').slice(0, 400),
    durationMs: enabled
      ? clampNumber(intro?.durationMs, 3000, 500, 30_000)
      : 0,
  };
};

const sanitizeExportPayload = (payload = {}) => {
  const settings = payload.exportSettings || {};
  const width = clampNumber(settings.width, 1920, 320, 7680);
  const height = clampNumber(settings.height, 1080, 180, 4320);
  const fps = clampNumber(settings.fps, 30, 1, 120);
  const introPaddingMs = clampNumber(settings.introPaddingMs, 0, 0, 300_000);
  const outroPaddingMs = clampNumber(settings.outroPaddingMs, 3000, 0, 300_000);
  const intro = sanitizeIntro(payload.intro || payload.openingScreen);
  const performanceMode = EXPORT_PERFORMANCE_MODES.has(settings.performanceMode)
    ? settings.performanceMode
    : 'balanced';
  const audioDurationMs = clampNumber(payload.audio?.durationMs, 0, 0, 24 * 60 * 60 * 1000);
  const totalDurationMs = Math.max(1000, intro.durationMs + introPaddingMs + audioDurationMs + outroPaddingMs);
  const lyrics = Array.isArray(payload.lyrics)
    ? payload.lyrics.slice(0, 5000).map((line) => String(line ?? '').slice(0, 1000))
    : [];
  const timestamps = Array.isArray(payload.timestamps)
    ? payload.timestamps.slice(0, lyrics.length).map((timestamp) => {
        const parsed = Number(timestamp);
        return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
      })
    : [];
  const gapBehavior = VALID_GAP_BEHAVIORS.has(payload.gapBehavior)
    ? payload.gapBehavior
    : 'background-only';

  return {
    lyrics,
    timestamps,
    offsetMs: clampNumber(payload.offsetMs, 0, -600_000, 600_000),
    gapBehavior,
    clearAfterMs: clampNumber(payload.clearAfterMs, 2500, 0, 300_000),
    title: sanitizeFileNamePart(payload.title || 'Lyric Video', 'Lyric Video'),
    settings: payload.settings || {},
    visualizer: normalizeLyricVideoVisualizer(payload.visualizer),
    intro,
    audio: {
      filePath: typeof payload.audio?.filePath === 'string' ? payload.audio.filePath : '',
      durationMs: audioDurationMs,
      sourceUrl: '',
    },
    exportSettings: {
      format: 'mp4',
      // Visualizer frames are read back four pixels at a time.
      width: Math.round(width / 4) * 4,
      height: Math.round(height / 2) * 2,
      fps,
      introPaddingMs,
      outroPaddingMs,
      introDurationMs: intro.durationMs,
      performanceMode,
      totalDurationMs,
    },
  };
};

const hasUsableTimedLyrics = (payload) => (
  payload.lyrics.length > 0
  && payload.timestamps.some((timestamp, index) => (
    index < payload.lyrics.length
    && typeof timestamp === 'number'
    && Number.isFinite(timestamp)
    && timestamp >= 0
  ))
);

export function registerLyricVideoExportHandlers() {
  ipcMain.handle('lyric-video:get-export-readiness', async (_event, payload = {}) => {
    const requestId = payload?.requestId || `main-${Date.now()}`;
    const source = payload?.source || 'unknown';
    console.info('[LyricVideoExport] FFmpeg readiness check started', { requestId, source });
    const result = await getFfmpegReadiness();
    const log = result.available ? console.info : console.warn;
    log('[LyricVideoExport] FFmpeg readiness check completed', {
      requestId,
      source,
      available: result.available,
      ffmpegPath: result.ffmpegPath,
      error: result.error,
    });
    return result;
  });

  ipcMain.handle('lyric-video:select-ffmpeg', async (event) => {
    const win = event.sender ? BrowserWindow.fromWebContents(event.sender) : null;
    const result = await nativeDialog.showOpenDialog(win || undefined, {
      title: 'Choose FFmpeg Executable, Folder, or Zip',
      properties: ['openFile', 'openDirectory'],
      filters: process.platform === 'win32'
        ? [
            { name: 'FFmpeg executable or zip', extensions: ['exe', 'zip'] },
            { name: 'All Files', extensions: ['*'] },
          ]
        : [
            { name: 'FFmpeg archive', extensions: ['zip'] },
            { name: 'All Files', extensions: ['*'] },
          ],
    });

    if (result.canceled || !result.filePaths?.[0]) {
      return { success: false, canceled: true };
    }

    const selectedPath = result.filePaths[0];
    let resolved;
    try {
      resolved = await resolveSelectedFfmpegPath(selectedPath);
    } catch (error) {
      return {
        success: false,
        selectedPath,
        error: error?.message || 'The selected FFmpeg file, folder, or zip could not be inspected.',
      };
    }

    const ffmpegPath = resolved.ffmpegPath;
    if (!ffmpegPath) {
      return {
        success: false,
        selectedPath,
        sourceType: resolved.sourceType,
        error: process.platform === 'win32'
          ? 'Choose ffmpeg.exe directly, the extracted FFmpeg folder, or the downloaded FFmpeg zip. Installers and source-code archives do not contain a usable ffmpeg.exe.'
          : 'Choose ffmpeg directly, the extracted FFmpeg folder, or a downloaded FFmpeg zip. Installers and source-code archives do not contain a usable ffmpeg binary.',
      };
    }

    try {
      await assertFfmpegAvailable(ffmpegPath);
      userPreferences.setPreference('advanced.ffmpegPath', ffmpegPath);
      return {
        success: true,
        ffmpegPath,
        selectedPath,
        sourceType: resolved.sourceType,
      };
    } catch (error) {
      return {
        success: false,
        ffmpegPath,
        selectedPath,
        sourceType: resolved.sourceType,
        error: error?.message || 'Selected file could not be used as FFmpeg.',
      };
    }
  });

  ipcMain.handle('lyric-video:cancel-export', async () => {
    if (!activeExport) {
      return { success: true };
    }

    const exportState = activeExport;
    const exportDonePromise = exportState.donePromise;
    exportState.canceled = true;
    exportState.abort?.(new Error('Export canceled'));
    try {
      exportState.ffmpeg?.kill('SIGTERM');
    } catch { }
    try {
      exportState.window?.destroy();
    } catch { }

    if (exportDonePromise) {
      const timedOut = await Promise.race([
        exportDonePromise,
        sleep(8000).then(() => 'timeout'),
      ]);
      if (timedOut === 'timeout' && activeExport === exportState) {
        console.warn('[LyricVideoExport] Force-clearing stale export after cancellation timeout');
        activeExport = null;
        exportState.resolveDone?.('forced');
      }
    }

    return { success: true };
  });

  ipcMain.handle('lyric-video:export-video', async (event, payload = {}) => {
    if (activeExport) {
      return { success: false, error: 'A lyric video export is already running' };
    }

    const normalized = sanitizeExportPayload(payload);
    if (!normalized.audio.filePath || !path.isAbsolute(normalized.audio.filePath)) {
      return { success: false, error: 'Select an audio file from the desktop app before exporting.' };
    }
    if (!normalized.audio.durationMs) {
      return { success: false, error: 'Audio metadata is not ready yet. Wait for the audio duration to load before exporting.' };
    }
    if (!hasUsableTimedLyrics(normalized)) {
      return { success: false, error: 'Timed lyrics are required for export.' };
    }

    try {
      const audioStat = await stat(normalized.audio.filePath);
      if (!audioStat.isFile()) {
        return { success: false, error: 'The selected audio path is not a file.' };
      }
    } catch {
      return { success: false, error: 'The selected audio file could not be read. It may have been moved or deleted.' };
    }

    const win = event.sender ? BrowserWindow.fromWebContents(event.sender) : null;
    const saveResult = await nativeDialog.showSaveDialog(win || undefined, {
      title: 'Export Lyric Video',
      defaultPath: ensureMp4FileName(sanitizeFileNamePart(normalized.title, 'lyric-video')),
      filters: [{ name: 'MP4 Video', extensions: ['mp4'] }],
    });

    if (saveResult.canceled || !saveResult.filePath) {
      return { success: false, canceled: true };
    }

    const outputPath = saveResult.filePath.toLowerCase().endsWith('.mp4')
      ? saveResult.filePath
      : `${saveResult.filePath}.mp4`;
    const ffmpegPath = await resolveFfmpegPath();
    const { fps, introPaddingMs, introDurationMs, totalDurationMs, performanceMode } = normalized.exportSettings;
    const frameCount = Math.max(1, Math.ceil((totalDurationMs / 1000) * fps));

    if (frameCount > MAX_EXPORT_FRAMES) {
      return {
        success: false,
        error: `Export is too long for the selected frame rate (${frameCount.toLocaleString()} frames). Lower FPS or shorten the audio/outro before exporting.`,
      };
    }

    let exportWindow = null;
    let resolveExportDone = null;
    let abort = null;
    const donePromise = new Promise((resolve) => {
      resolveExportDone = resolve;
    });
    const aborted = new Promise((_resolve, reject) => {
      abort = reject;
    });
    aborted.catch(() => { });
    const exportState = {
      canceled: false,
      window: null,
      ffmpeg: null,
      abort,
      donePromise,
      resolveDone: resolveExportDone,
      tempDirs: [],
      mediaSourceUrls: [],
    };
    activeExport = exportState;

    let lastPercent = -1;
    const sendProgress = (phase, fraction) => {
      const percent = Math.max(0, Math.min(100, Math.floor(fraction * 100)));
      if (percent === lastPercent && phase !== 'complete') return;
      lastPercent = percent;
      try {
        event.sender.send('lyric-video:export-progress', { phase, percent });
      } catch { }
    };
    // Written beside the target and renamed when complete, so a canceled or failed export never
    // replaces a finished video.
    const partialPath = outputPath.replace(/\.mp4$/i, '.partial.mp4');

    try {
      await assertFfmpegAvailable(ffmpegPath);
      const startedAt = nowMs();
      const visualizerEnabled = isButterchurnBackground(normalized.visualizer);
      const backgroundVideo = visualizerEnabled
        ? null
        : await materializeBundledBackground({ plan: await getBackgroundVideo(normalized.settings), exportState });
      const holdsPictures = !visualizerEnabled && !backgroundVideo;
      if (visualizerEnabled) {
        const extension = path.extname(normalized.audio.filePath).toLowerCase();
        normalized.audio.sourceUrl = grantLyricVideoMediaFile(
          normalized.audio.filePath,
          AUDIO_MIME_TYPES[extension] || 'audio/*'
        );
        exportState.mediaSourceUrls.push(normalized.audio.sourceUrl);
      }

      sendProgress('drawing', 0);
      exportWindow = createExportWindow(normalized.exportSettings);
      exportState.window = exportWindow;
      exportWindow.webContents.once('render-process-gone', () => abort(new Error('The export renderer stopped unexpectedly.')));
      const runInPage = (code) => Promise.race([exportWindow.webContents.executeJavaScript(code, true), aborted]);
      const loadPromise = waitForLoad(exportWindow);
      exportWindow.loadURL(getExportFrameUrl()).catch(() => { });
      await Promise.race([loadPromise, aborted]);
      await Promise.race([waitForExportApi(exportWindow), aborted]);

      const pagePayload = {
        ...normalized,
        renderMode: holdsPictures ? 'picture' : 'overlay',
        markerHeight: MARKER_HEIGHT,
        markerBits: MARKER_BITS,
      };
      await runInPage(`window.__lyricVideoExport.load(${JSON.stringify(pagePayload)})`);
      const segments = await runInPage(`window.__lyricVideoExport.plan(${frameCount})`);

      const settings = normalized.exportSettings;
      const drawingShare = holdsPictures ? 0.3 : 0.15;
      const onDrawn = (fraction) => sendProgress('drawing', fraction * drawingShare);
      let source;
      let pictureCount;
      if (visualizerEnabled) {
        pictureCount = await loadLyricPictures({ win: exportWindow, runInPage, segments, settings, onProgress: onDrawn });
        source = { type: 'stream' };
      } else {
        const pictures = await writePictures({ win: exportWindow, runInPage, segments, settings, opaque: holdsPictures, exportState, ffmpegPath, onProgress: onDrawn });
        pictureCount = pictures.pictureCount;
        source = { type: 'pictures', listPath: pictures.listPath, backgroundVideo };
      }
      const drawnAt = nowMs();

      const encode = async (encoderPlan) => {
        const onEncoded = (fraction) => sendProgress('encoding', drawingShare + Math.min(1, fraction) * (1 - drawingShare));
        console.info('[LyricVideoExport] Encoding started', {
          mode: performanceMode,
          encoder: encoderPlan.encoder,
          source: visualizerEnabled ? 'visualizer' : backgroundVideo ? 'background video' : 'pictures',
          pictureCount,
          frameCount,
          fps,
          resolution: `${settings.width}x${settings.height}`,
        });
        await runFfmpeg({
          ffmpegPath,
          args: createExportArgs({
            source,
            settings: { ...settings, audioDelayMs: introDurationMs + introPaddingMs },
            encoderPlan,
            audioPath: normalized.audio.filePath,
            outputPath: partialPath,
          }),
          exportState,
          onFrame: visualizerEnabled ? null : (frame) => onEncoded(frame / frameCount),
          writeInput: visualizerEnabled
            ? (write) => writeVisualizerFrames({ write, runInPage, frameCount, settings, onProgress: onEncoded })
            : null,
        });
      };

      const encoderPlan = await resolveEncoderPlan({ ffmpegPath, mode: performanceMode, exportSettings: settings, holdsPictures });
      try {
        await encode(encoderPlan);
      } catch (error) {
        if (exportState.canceled || !encoderPlan.hardware) throw error;
        console.warn('[LyricVideoExport] Retrying export with libx264 after hardware encoder failure', {
          failedEncoder: encoderPlan.encoder,
          reason: error?.message || String(error),
        });
        await encode(getSoftwareEncoderPlan('faster'));
      }
      if (exportState.canceled) return { success: false, canceled: true };

      await rename(partialPath, outputPath);
      console.info('[LyricVideoExport] Export completed', {
        drawMs: Math.round(drawnAt - startedAt),
        encodeMs: Math.round(nowMs() - drawnAt),
        videoMs: totalDurationMs,
      });
      sendProgress('complete', 1);
      return { success: true, outputPath };
    } catch (error) {
      if (exportState.canceled) return { success: false, canceled: true };
      console.warn('[LyricVideoExport] Export failed', { error: error?.message || String(error) });
      return { success: false, error: error?.message || 'Failed to export lyric video' };
    } finally {
      try {
        exportWindow?.destroy();
      } catch { }
      await Promise.allSettled([
        rm(partialPath, { force: true }),
        ...exportState.tempDirs.map((tempDir) => rm(tempDir, { recursive: true, force: true })),
      ]);
      exportState.mediaSourceUrls.forEach((sourceUrl) => {
        revokeLyricVideoMediaFile(sourceUrl);
      });
      if (activeExport === exportState) {
        activeExport = null;
      }
      resolveExportDone?.();
    }
  });
}
