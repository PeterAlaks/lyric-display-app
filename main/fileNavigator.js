import { app, BrowserWindow } from 'electron';
import path from 'path';
import { promises as fs, watch as watchFileSystem } from 'fs';
import {
  decodeLyricText,
  getLyricImportFormatForName,
  isSupportedLyricsImportFile,
} from '../shared/lyricImportRegistry.js';
import {
  createNavigatorPreview,
  hasNavigatorTextContent,
} from '../shared/fileNavigatorSearch.js';
import { validateNavigatorSaveName } from '../shared/fileNavigatorSave.js';
import { FILE_NAVIGATOR_LIMITS } from '../shared/fileNavigatorLimits.js';
import {
  convertTextSongFileToLdsong,
  getActiveLyricImportByteLimit,
  grantLyricWritePath,
  normalizeLyricPath,
} from './lyricFiles.js';
import { getRecents } from './recents.js';
import { arrangeRootsWithLibrary, countUserRoots, ensureNavigatorDirectory } from './fileNavigatorDirectories.js';
import {
  createFileNavigatorIndex,
  forEachConcurrent,
  isKeyWithin,
  MAX_INDEX_TEXT_BYTES,
  openFileNavigatorStore,
  pathIsDirectory,
  readLyricFolder,
  toPathKey,
} from './fileNavigatorIndex.js';
import {
  APP_NAME,
  EASYWORSHIP_IMPORT_FOLDER_NAME,
  PRESENTATION_IMPORT_FOLDER_NAME,
} from './appIdentity.js';
import { saveTextFileAtomically } from './atomicFileSave.js';

const CONFIG_VERSION = 1;
const MAX_FALLBACK_WATCHERS = 2048;
const WATCH_SETTLE_MS = 300;
const WATCH_MAX_WAIT_MS = 2000;
const CHANGE_ANNOUNCE_DELAY_MS = 80;
// A disconnected network drive can take the system half a minute to report.
const ROOT_CHECK_TIMEOUT_MS = 5000;
const RECENT_CHECK_TIMEOUT_MS = 120;
// Only a sync that has to read this many songs is worth showing as activity.
const VISIBLE_CONTENT_READS = 50;

/*
 * Three steps, so that opening the navigator never waits for the disk:
 *   1. load     - the saved index comes into memory during app startup
 *   2. activate - once the control panel is up, folders are checked and watched
 *   3. watch    - individual file events keep the index current from then on
 * Everything the navigator shows is answered from step 1.
 */
let loadPromise = null;
let libraryPromise = null;
let activatePromise = null;
let closed = false;

// The song library: Documents/LyricDisplay/Lyrics, always indexed and the default save home.
let libraryPath = null;
let roots = [];
let rootMutationTail = Promise.resolve();

let revision = 0;
let activityCount = 0;
let status = { scanning: false, scanId: 0, lastIndexedAt: null, error: null };

const naturalCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const index = createFileNavigatorIndex({
  getContentByteLimit: getIndexTextByteLimit,
  onChange: announceChange,
});

async function getIndexTextByteLimit() {
  return Math.min(MAX_INDEX_TEXT_BYTES, await getActiveLyricImportByteLimit());
}

function getConfigPath() {
  return path.join(app.getPath('userData'), 'file-navigator.json');
}

function getDatabasePath() {
  return path.join(app.getPath('userData'), 'file-navigator-index.sqlite3');
}

const withTimeout = (promise, timeoutMs, fallback) => {
  let timer = null;
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(fallback), timeoutMs); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

// --- Status ---------------------------------------------------------------------------------

function getStatus() {
  return { ...status, ...index.getStatus(), indexedFiles: index.size, revision };
}

function broadcast(details = {}) {
  if (closed) return;
  const next = { ...getStatus(), ...details };
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win || win.isDestroyed()) continue;
    try { win.webContents.send('file-navigator:update', next); } catch { }
  }
}

let announceTimer = null;

/** Songs or folders are different; anything showing them should ask again. */
function announceChange() {
  revision += 1;
  // Imports change songs one after another; one update covers those that land together.
  announceTimer ??= setTimeout(() => {
    announceTimer = null;
    broadcast();
  }, CHANGE_ANNOUNCE_DELAY_MS);
}

/** Show that folders are being read. The navigator stays usable while this is on. */
function beginActivity() {
  activityCount += 1;
  if (activityCount === 1) {
    status = { ...status, scanning: true, scanId: status.scanId + 1 };
    broadcast();
  }
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    activityCount -= 1;
    if (activityCount > 0) return;
    status = { ...status, scanning: false, lastIndexedAt: Date.now() };
    broadcast();
  };
}

// --- Folders --------------------------------------------------------------------------------

function withRootMutationLock(operation) {
  const result = rootMutationTail.then(operation, operation);
  rootMutationTail = result.then(() => undefined, () => undefined);
  return result;
}

async function persistConfig() {
  const payload = JSON.stringify({
    version: CONFIG_VERSION,
    initialized: true,
    library: libraryPath,
    roots,
  }, null, 2);
  await saveTextFileAtomically(getConfigPath(), payload);
}

/** Replace the indexed folders and remember them. Returns the ones still to be scanned. */
async function applyRoots(nextRoots) {
  roots = nextRoots;
  const unscanned = index.setRoots(roots);
  const rootKeys = new Set(roots.map(toPathKey));
  for (const key of [...watchers.keys()]) if (!rootKeys.has(key)) stopWatching(key);
  announceChange();
  await persistConfig();
  void index.flush();
  return unscanned;
}

async function loadConfig() {
  let parsed = null;
  try {
    parsed = JSON.parse(await fs.readFile(getConfigPath(), 'utf8'));
  } catch { }
  if (parsed?.initialized !== true || !Array.isArray(parsed.roots)) return;

  const configured = [...new Set(parsed.roots.map((entry) => normalizeLyricPath(entry)).filter(Boolean))];
  const libraryKey = toPathKey(normalizeLyricPath(parsed.library) || getSongLibraryFolderPath());
  libraryPath = configured.find((entry) => toPathKey(entry) === libraryKey) || null;
  const allowed = FILE_NAVIGATOR_LIMITS.maxRoots + (libraryPath ? 1 : 0);
  roots = configured.slice(0, allowed);
  if (configured.length > roots.length) {
    status = {
      ...status,
      error: `Only the first ${FILE_NAVIGATOR_LIMITS.maxRoots} indexed folders were loaded.`,
    };
    await persistConfig();
  }
}

export function getSongLibraryFolderPath() {
  return path.join(app.getPath('documents'), APP_NAME, 'Lyrics');
}

const isLibraryRoot = (rootPath) => Boolean(libraryPath) && toPathKey(rootPath) === toPathKey(libraryPath);

async function ensureSongLibraryRoot() {
  const previousLibrary = libraryPath;
  try {
    const target = getSongLibraryFolderPath();
    await ensureNavigatorDirectory(path.dirname(target), 'The LyricDisplay Documents folder');
    await ensureNavigatorDirectory(target, 'The song library');
    libraryPath = await fs.realpath(target);
  } catch (error) {
    status = { ...status, error: `The song library could not be set up. ${error?.message || ''}`.trim() };
    libraryPromise = null;
    return;
  }
  const arranged = arrangeRootsWithLibrary(roots, libraryPath);
  if (arranged.length !== roots.length || arranged.some((root, position) => root !== roots[position])) {
    await applyRoots(arranged);
  } else if (previousLibrary !== libraryPath) {
    await persistConfig();
  }
}

async function addAutomaticImportRoots() {
  const importRoot = path.join(app.getPath('documents'), APP_NAME);
  let nextRoots = roots;
  for (const folderName of [EASYWORSHIP_IMPORT_FOLDER_NAME, PRESENTATION_IMPORT_FOLDER_NAME]) {
    const candidate = path.join(importRoot, folderName);
    if (index.rootForPath(candidate) || !await pathIsDirectory(candidate)) continue;
    try {
      const realRoot = await fs.realpath(candidate);
      if (index.rootForPath(realRoot)) continue;
      const scan = await index.scan(realRoot);
      if (scan.error || scan.files.length === 0) continue;
      const retained = nextRoots.filter((entry) => !isKeyWithin(toPathKey(entry), toPathKey(realRoot)));
      if (countUserRoots(retained, libraryPath) >= FILE_NAVIGATOR_LIMITS.maxRoots) continue;
      nextRoots = [...retained, realRoot];
    } catch { }
  }
  if (nextRoots !== roots) await applyRoots(nextRoots);
}

// --- Startup --------------------------------------------------------------------------------

async function load() {
  const startedAt = performance.now();
  await loadConfig();
  index.setRoots(roots);
  await index.hydrate(await openFileNavigatorStore(getDatabasePath()));
  console.log(`[FileNavigator] ${index.size} songs ready in ${Math.round(performance.now() - startedAt)} ms`);
}

/** Bring the saved index into memory. Reads only LyricDisplay's own data, never the lyric folders. */
export function loadFileNavigator() {
  loadPromise ??= load().then(() => {
    void index.warmContent();
  }).catch((error) => {
    loadPromise = null;
    throw error;
  });
  return loadPromise;
}

/** The song library exists and is one of the indexed folders. */
async function ensureLibraryReady() {
  await loadFileNavigator();
  libraryPromise ??= withRootMutationLock(ensureSongLibraryRoot).catch((error) => {
    libraryPromise = null;
    throw error;
  });
  await libraryPromise;
}

/** Check the indexed folders against the disk and start watching them. Runs once per session. */
export function activateFileNavigator() {
  activatePromise ??= (async () => {
    await ensureLibraryReady();
    await requestSync(roots);
    await withRootMutationLock(addAutomaticImportRoots);
    await requestSync(roots.filter((rootPath) => !syncedRoots.has(toPathKey(rootPath))));
  })().catch((error) => {
    activatePromise = null;
    console.warn('[FileNavigator] Could not check the lyric folders:', error?.message || error);
  });
  return activatePromise;
}

// --- Sync -----------------------------------------------------------------------------------

const queuedRoots = new Set();
const syncedRoots = new Set();
const rootChecks = new Map();
let syncPromise = null;

/** At most one check per folder, because a dead network path can hold a system thread for a while. */
function checkRoot(rootPath) {
  const key = toPathKey(rootPath);
  if (!rootChecks.has(key)) {
    rootChecks.set(key, pathIsDirectory(rootPath).finally(() => rootChecks.delete(key)));
  }
  return rootChecks.get(key);
}

async function syncRoot(rootPath) {
  const check = checkRoot(rootPath);
  const available = await withTimeout(check, ROOT_CHECK_TIMEOUT_MS, null);
  if (!available) {
    stopWatching(toPathKey(rootPath));
    index.setRootAvailable(rootPath, false);
    if (available === null) {
      void check.then((isDirectory) => { if (isDirectory) void requestSync([rootPath]); });
    }
    return;
  }

  // Watching starts first so nothing that changes during the scan is missed.
  startWatching(rootPath);
  const endActivity = index.isRootIndexed(rootPath) ? null : beginActivity();
  try {
    const result = await index.reconcile(rootPath);
    syncedRoots.add(toPathKey(rootPath));
    const endContentActivity = result.pendingContent >= VISIBLE_CONTENT_READS ? beginActivity() : null;
    try {
      await result.contentDone;
    } finally {
      endContentActivity?.();
    }
  } finally {
    endActivity?.();
  }
}

/** Compare folders with the disk, one at a time. Silent unless something is different. */
function requestSync(rootPaths) {
  for (const rootPath of rootPaths) queuedRoots.add(rootPath);
  syncPromise ??= (async () => {
    await null; // Let the promise be stored before the queue can run dry.
    while (queuedRoots.size > 0 && !closed) {
      const [rootPath] = queuedRoots;
      queuedRoots.delete(rootPath);
      if (!roots.includes(rootPath)) continue;
      try {
        await syncRoot(rootPath);
      } catch (error) {
        console.warn('[FileNavigator] Could not check a lyric folder:', error?.message || error);
      }
    }
    syncPromise = null;
  })();
  return syncPromise;
}

/** Notice drives that were connected or removed since the navigator was last opened. */
function checkRootsInBackground() {
  void activateFileNavigator();
  for (const rootPath of roots) {
    const key = toPathKey(rootPath);
    if (!syncedRoots.has(key) && index.isRootAvailable(rootPath)) continue;
    void checkRoot(rootPath).then((available) => {
      if (closed || !roots.includes(rootPath)) return;
      if (!available) {
        stopWatching(key);
        index.setRootAvailable(rootPath, false);
      } else if (!index.isRootAvailable(rootPath) || !watchers.has(key)) {
        void requestSync([rootPath]);
      }
    });
  }
}

// --- Watching -------------------------------------------------------------------------------

const watchers = new Map();
const changedPaths = new Set();
const overflowedRoots = new Set();
let watchTimer = null;
let watchDeadline = 0;
let pathUpdateTail = Promise.resolve();

function applyChangedPaths(paths) {
  const update = pathUpdateTail.then(() => index.applyPaths(paths));
  pathUpdateTail = update.catch((error) => {
    console.warn('[FileNavigator] Could not update changed songs:', error?.message || error);
  });
  return update;
}

function scheduleWatchedChanges() {
  const now = Date.now();
  if (watchTimer) clearTimeout(watchTimer);
  else watchDeadline = now + WATCH_MAX_WAIT_MS;
  watchTimer = setTimeout(() => {
    watchTimer = null;
    const paths = [...changedPaths];
    changedPaths.clear();
    const overflowed = [...overflowedRoots];
    overflowedRoots.clear();
    if (paths.length > 0) void applyChangedPaths(paths);
    if (overflowed.length > 0) void requestSync(overflowed);
  }, Math.max(0, Math.min(WATCH_SETTLE_MS, watchDeadline - now)));
  watchTimer.unref?.();
}

function handleWatchEvent(rootPath, watchedPath, eventType, fileName) {
  if (!fileName) {
    // The system dropped events because too much changed at once.
    overflowedRoots.add(rootPath);
    scheduleWatchedChanges();
    return;
  }
  const changedPath = path.join(watchedPath, String(fileName));
  // Opening files, antivirus scans, and cloud sync all "change" folders and unrelated files.
  if (eventType === 'change' && !isSupportedLyricsImportFile(changedPath)) return;
  changedPaths.add(changedPath);
  scheduleWatchedChanges();
}

function stopWatching(rootKey) {
  for (const watcher of watchers.get(rootKey) || []) {
    try { watcher.close(); } catch { }
  }
  watchers.delete(rootKey);
}

function startWatching(rootPath) {
  const key = toPathKey(rootPath);
  if (closed || watchers.has(key)) return;
  const active = [];
  const watchPath = (watchedPath, recursive) => {
    const watcher = watchFileSystem(watchedPath, { recursive }, (eventType, fileName) => {
      handleWatchEvent(rootPath, watchedPath, eventType, fileName);
    });
    // Usually the drive was removed. The next time the navigator opens, the folder is checked again.
    watcher.on('error', () => {
      stopWatching(key);
      void checkRoot(rootPath).then((available) => {
        if (!available && !closed) index.setRootAvailable(rootPath, false);
      });
    });
    watcher.unref?.();
    active.push(watcher);
  };

  try {
    watchPath(rootPath, true);
  } catch {
    for (const folderPath of [rootPath, ...index.getFolderPaths(rootPath)].slice(0, MAX_FALLBACK_WATCHERS)) {
      try { watchPath(folderPath, false); } catch { }
    }
  }
  if (active.length > 0) watchers.set(key, active);
}

// --- State ----------------------------------------------------------------------------------

function describeRoots() {
  return roots.map((rootPath) => {
    const issue = index.getRootIssue(rootPath);
    const library = isLibraryRoot(rootPath);
    return {
      path: rootPath,
      name: library ? 'Library' : (path.basename(rootPath) || rootPath),
      library,
      available: index.isRootAvailable(rootPath),
      indexable: !issue,
      issue,
    };
  });
}

const recentChecks = new Map();

/** Files opened from outside the indexed folders. Slow drives answer later, through an update. */
function checkRecentFile(filePath) {
  const key = toPathKey(filePath);
  const known = recentChecks.get(key) || {};
  if (!known.pending) {
    known.pending = fs.stat(filePath)
      .then((fileStat) => (fileStat.isFile() ? { size: fileStat.size, modifiedMs: fileStat.mtimeMs } : null))
      .catch(() => null)
      .then((details) => {
        const late = known.reported !== undefined && Boolean(known.reported) !== Boolean(details);
        known.details = details;
        known.pending = null;
        known.reported = undefined;
        if (late) announceChange();
        return details;
      });
    recentChecks.set(key, known);
  }
  return withTimeout(known.pending, RECENT_CHECK_TIMEOUT_MS, undefined).then((details) => {
    if (details !== undefined) return details;
    known.reported = known.details === undefined ? { size: 0, modifiedMs: 0 } : known.details;
    return known.reported;
  });
}

async function describeRecents() {
  const recentPaths = await getRecents();
  const entries = await Promise.all(recentPaths.map(async (filePath) => {
    const normalized = normalizeLyricPath(filePath);
    const format = normalized ? getLyricImportFormatForName(normalized) : null;
    if (!format) return null;
    const indexed = index.getFile(normalized);
    if (indexed) return { ...indexed, recent: true };

    const rootPath = index.rootForPath(normalized);
    const details = await checkRecentFile(normalized);
    return {
      kind: 'file',
      filePath: normalized,
      rootPath: details ? rootPath : null,
      fileName: path.basename(normalized),
      fileType: format.fileType,
      relativePath: details && rootPath ? path.relative(rootPath, normalized) : normalized,
      parentPath: path.dirname(normalized),
      size: details?.size || 0,
      modifiedMs: details?.modifiedMs || 0,
      previewAvailable: Boolean(details) && hasNavigatorTextContent(format.fileType),
      recent: true,
      missing: !details,
    };
  }));
  return entries.filter(Boolean);
}

/**
 * @param {{ prefetch?: boolean }} [options] A prefetch only reads what is already in memory;
 * otherwise the folders are also checked in the background.
 */
export async function getFileNavigatorState({ prefetch = false } = {}) {
  await loadFileNavigator();
  if (!prefetch) {
    checkRootsInBackground();
    if (roots.length === 0) await ensureLibraryReady();
  }
  return {
    recents: await describeRecents(),
    roots: describeRoots(),
    status: getStatus(),
    limits: { ...FILE_NAVIGATOR_LIMITS },
  };
}

export async function getFileNavigatorSaveDestinations(preferredDirectory = null) {
  await ensureLibraryReady();
  const destinations = [];
  const seen = new Set();

  if (preferredDirectory) {
    try {
      const preferred = await resolveDirectoryWithinRoots(preferredDirectory);
      seen.add(toPathKey(preferred.directoryPath));
      destinations.push({
        path: preferred.directoryPath,
        name: path.basename(preferred.directoryPath) || preferred.directoryPath,
        detail: 'Current song folder',
        available: true,
        preferred: true,
      });
    } catch { }
  }

  for (const root of describeRoots()) {
    const key = toPathKey(root.path);
    if (seen.has(key)) continue;
    seen.add(key);
    destinations.push({
      ...root,
      detail: root.library ? 'LyricDisplay song library' : 'Indexed lyrics folder',
      preferred: false,
    });
  }

  return destinations;
}

// --- Changing folders -----------------------------------------------------------------------

async function addFileNavigatorRootsUnlocked(rootPaths) {
  const allRequested = (Array.isArray(rootPaths) ? rootPaths : [rootPaths])
    .filter((entry) => typeof entry === 'string' && entry.trim());
  if (allRequested.length === 0) throw new Error('No folders were selected');
  const requestProcessingLimit = FILE_NAVIGATOR_LIMITS.maxRoots * 2;

  const skipped = [];
  const skip = (skippedPath, reason) => skipped.push({
    path: skippedPath,
    name: path.basename(skippedPath) || skippedPath,
    reason,
  });
  for (const selectedPath of allRequested.slice(requestProcessingLimit)) {
    skip(selectedPath, `Only ${requestProcessingLimit} folders can be evaluated at once.`);
  }

  const selections = [];
  const selectedKeys = new Set();
  for (const selectedPath of allRequested.slice(0, requestProcessingLimit)) {
    const normalized = normalizeLyricPath(selectedPath);
    if (!normalized || !await pathIsDirectory(normalized)) {
      skip(selectedPath, 'Folder is not available.');
      continue;
    }
    try {
      const realRoot = await fs.realpath(normalized);
      const key = toPathKey(realRoot);
      if (selectedKeys.has(key)) continue;
      selectedKeys.add(key);
      selections.push({ path: realRoot, key });
    } catch {
      skip(selectedPath, 'Folder could not be accessed.');
    }
  }

  // Parents are evaluated first so selecting both a parent and one of its
  // children produces one focused source regardless of picker ordering.
  selections.sort((a, b) => a.path.length - b.path.length || naturalCollator.compare(a.path, b.path));

  let nextRoots = roots.slice();
  const scans = new Map();
  for (const selection of selections) {
    const coveredBy = nextRoots.find((entry) => isKeyWithin(selection.key, toPathKey(entry)));
    if (coveredBy) {
      skip(selection.path, toPathKey(coveredBy) === selection.key
        ? 'Folder is already indexed.'
        : 'Folder is already covered by an indexed parent folder.');
      continue;
    }
    const retainedRoots = nextRoots.filter((entry) => !isKeyWithin(toPathKey(entry), selection.key));
    if (countUserRoots(retainedRoots, libraryPath) >= FILE_NAVIGATOR_LIMITS.maxRoots) {
      skip(selection.path, `The ${FILE_NAVIGATOR_LIMITS.maxRoots}-folder indexing limit was reached.`);
      continue;
    }
    const scan = await index.scan(selection.path);
    if (!scan.available || scan.error) {
      skip(selection.path, scan.error || 'Folder could not be accessed.');
      continue;
    }
    nextRoots = [...retainedRoots, selection.path];
    scans.set(selection.path, scan);
  }

  if (scans.size > 0) {
    await applyRoots(arrangeRootsWithLibrary(nextRoots, libraryPath));
    for (const [rootPath, scan] of scans) {
      if (!roots.includes(rootPath)) continue;
      startWatching(rootPath);
      // Songs are listed as soon as this resolves; their lyrics are read behind it.
      const result = await index.reconcile(rootPath, { scan });
      syncedRoots.add(toPathKey(rootPath));
      if (result.pendingContent > 0) void result.contentDone.finally(beginActivity());
    }
  }

  return {
    selection: {
      requestedCount: allRequested.length,
      addedCount: scans.size,
      addedPaths: [...scans.keys()],
      skipped,
    },
  };
}

export async function addFileNavigatorRoots(rootPaths) {
  await ensureLibraryReady();
  return withRootMutationLock(async () => {
    const endActivity = beginActivity();
    let result;
    try {
      result = await addFileNavigatorRootsUnlocked(rootPaths);
    } finally {
      endActivity();
    }
    return { ...(await getFileNavigatorState()), ...result };
  });
}

/** Make sure a folder songs were just imported into is indexed. */
export async function addFileNavigatorRoot(rootPath) {
  await ensureLibraryReady();
  const normalized = normalizeLyricPath(rootPath);
  if (normalized && index.rootForPath(normalized)) return null;
  return addFileNavigatorRoots([rootPath]);
}

export async function createFileNavigatorLyricsFolder() {
  const documentsPath = app.getPath('documents');
  const appDocumentsPath = path.join(documentsPath, 'LyricDisplay');
  const lyricsFolderPath = path.join(appDocumentsPath, 'Lyrics');
  await ensureNavigatorDirectory(documentsPath, 'Your Documents folder');
  await ensureNavigatorDirectory(appDocumentsPath, 'The LyricDisplay Documents folder');
  const folderCreated = await ensureNavigatorDirectory(lyricsFolderPath, 'The Lyrics folder');
  const resolvedLyricsFolderPath = await fs.realpath(lyricsFolderPath);
  const result = await addFileNavigatorRoots([resolvedLyricsFolderPath]);
  const indexedRoot = index.rootForPath(resolvedLyricsFolderPath);
  const indexedRootIssue = indexedRoot ? index.getRootIssue(indexedRoot) : null;
  if (!indexedRoot || indexedRootIssue) {
    const reason = result.selection?.skipped?.find((entry) => (
      toPathKey(entry.path) === toPathKey(resolvedLyricsFolderPath)
    ))?.reason || indexedRootIssue;
    throw new Error(folderCreated
      ? `The Lyrics folder was created but could not be indexed. ${reason || 'Add it from Preferences after resolving the folder issue.'}`
      : `The existing Lyrics folder could not be indexed. ${reason || 'Resolve the folder issue and try again.'}`);
  }
  return {
    ...result,
    createdFolderPath: resolvedLyricsFolderPath,
    folderCreated,
  };
}

export async function removeFileNavigatorRoot(rootPath) {
  await ensureLibraryReady();
  return withRootMutationLock(async () => {
    if (isLibraryRoot(rootPath)) {
      throw new Error('The LyricDisplay song library is always indexed and cannot be removed.');
    }
    const removedKey = toPathKey(normalizeLyricPath(rootPath));
    // Removing a folder that contained the library hands indexing back to the library itself.
    const unscanned = await applyRoots(arrangeRootsWithLibrary(
      roots.filter((entry) => toPathKey(entry) !== removedKey),
      libraryPath,
    ));
    syncedRoots.delete(removedKey);
    if (unscanned.length > 0) void requestSync(unscanned);
    return getFileNavigatorState();
  });
}

export async function rebuildFileNavigatorIndex() {
  await ensureLibraryReady();
  const endActivity = beginActivity();
  try {
    await requestSync(roots);
  } finally {
    endActivity();
  }
  return getFileNavigatorState();
}

/**
 * Write a structured .ldsong beside every indexed .txt song. Originals stay in place,
 * existing .ldsong files are never overwritten, and .lrc files are left alone because
 * .ldsong cannot hold their timestamps.
 */
export async function convertLibraryTextSongsToLdsong() {
  await ensureLibraryReady();
  await requestSync(roots);

  const [{ getParsingConfig }, { buildLyricsParsingOptions }, { getRememberedLyricsGrouping }] = await Promise.all([
    import('./userPreferences.js'),
    import('../shared/lyricsParsing/preferenceOptions.js'),
    import('./lyricsGroupingMetadata.js'),
  ]);
  const parsingOptions = buildLyricsParsingOptions(getParsingConfig());
  const convertedOn = new Date().toISOString().split('T')[0];
  const sourcePaths = index.listFiles()
    .filter((record) => record.fileType === 'txt')
    .map((record) => record.filePath)
    .sort((a, b) => naturalCollator.compare(a, b));

  const summary = { total: sourcePaths.length, converted: 0, skipped: 0, failed: 0, failures: [] };
  const createdPaths = [];
  for (const sourcePath of sourcePaths) {
    try {
      let groupingPlan = null;
      try {
        groupingPlan = getRememberedLyricsGrouping(sourcePath, decodeLyricText(await fs.readFile(sourcePath)));
      } catch { }
      const result = await convertTextSongFileToLdsong(sourcePath, { parsingOptions, groupingPlan, convertedOn });
      if (result.status === 'converted') {
        summary.converted += 1;
        createdPaths.push(result.targetPath);
      } else {
        summary.skipped += 1;
      }
    } catch (error) {
      summary.failed += 1;
      if (summary.failures.length < 20) {
        summary.failures.push({ fileName: path.basename(sourcePath), error: error?.message || 'Conversion failed' });
      }
    }
  }

  if (createdPaths.length > 0) await applyChangedPaths(createdPaths);
  return summary;
}

// --- Browsing -------------------------------------------------------------------------------

export async function searchFileNavigator(payload) {
  await loadFileNavigator();
  return index.search(payload);
}

async function resolveDirectoryWithinRoots(directoryPath) {
  const normalized = normalizeLyricPath(directoryPath);
  if (!normalized) throw new Error('Invalid folder path');
  const realDirectory = await fs.realpath(normalized);
  const matchingRoot = index.rootForPath(realDirectory);
  if (!matchingRoot) throw new Error('Folder is outside indexed sources');
  const directoryStat = await fs.stat(realDirectory);
  if (!directoryStat.isDirectory()) throw new Error('Path is not a folder');
  return { directoryPath: realDirectory, rootPath: matchingRoot };
}

/** Read a folder that has not been indexed yet straight from the disk. */
async function browseUnindexedFolder(directoryPath) {
  const resolved = await resolveDirectoryWithinRoots(directoryPath);
  const listing = await readLyricFolder(resolved.directoryPath);
  if (!listing) throw new Error('This folder could not be read.');

  const describe = (entryPath) => ({
    filePath: entryPath,
    rootPath: resolved.rootPath,
    fileName: path.basename(entryPath),
    relativePath: path.relative(resolved.rootPath, entryPath),
    parentPath: resolved.directoryPath,
  });
  const items = listing.folders.map((folderPath) => ({ kind: 'folder', ...describe(folderPath) }));
  await forEachConcurrent(listing.files, 8, async (filePath) => {
    try {
      const fileStat = await fs.stat(filePath);
      const { fileType } = getLyricImportFormatForName(filePath);
      items.push({
        kind: 'file',
        ...describe(filePath),
        fileType,
        size: fileStat.size,
        modifiedMs: fileStat.mtimeMs,
        previewAvailable: hasNavigatorTextContent(fileType),
        matchedField: null,
        matchSnippet: '',
      });
    } catch { }
  });

  return {
    directoryPath: resolved.directoryPath,
    rootPath: resolved.rootPath,
    parentPath: toPathKey(resolved.directoryPath) === toPathKey(resolved.rootPath)
      ? null
      : path.dirname(resolved.directoryPath),
    items,
  };
}

export async function browseFileNavigator(directoryPath) {
  await loadFileNavigator();
  const normalized = normalizeLyricPath(directoryPath);
  const rootPath = normalized ? index.rootForPath(normalized) : null;
  if (!rootPath) throw new Error('Folder is outside indexed sources');
  if (!index.isRootAvailable(rootPath)) {
    checkRootsInBackground();
    throw new Error('This folder is not available right now. Reconnect its drive or network location, then try again.');
  }

  const listing = index.listFolder(normalized);
  if (!listing) return browseUnindexedFolder(normalized);
  // Shown from memory; if the disk disagrees, an update follows.
  void index.refreshFolder(normalized).catch(() => { });
  return listing;
}

export async function prepareFileNavigatorSave({
  directoryPath,
  fileName,
  extension,
  overwrite = false,
} = {}) {
  await ensureLibraryReady();
  const resolved = await resolveDirectoryWithinRoots(directoryPath);
  const validatedName = validateNavigatorSaveName(fileName, extension);
  if (!validatedName.valid) throw new Error(validatedName.error);

  const targetPath = path.join(resolved.directoryPath, validatedName.fileName);
  if (!isKeyWithin(toPathKey(targetPath), toPathKey(resolved.directoryPath))) {
    throw new Error('Invalid save destination');
  }

  let exists = false;
  try {
    const targetStat = await fs.lstat(targetPath);
    exists = true;
    if (targetStat.isSymbolicLink()) throw new Error('Symbolic-link destinations cannot be replaced');
    if (!targetStat.isFile()) throw new Error('A folder already uses that name');
    const realTarget = await fs.realpath(targetPath);
    if (!index.rootForPath(realTarget)) throw new Error('Save destination is outside indexed sources');
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }

  if (!exists || overwrite === true) {
    grantLyricWritePath(targetPath, {
      collisionPolicy: overwrite === true ? 'replace' : 'create',
    });
  }

  return {
    directoryPath: resolved.directoryPath,
    filePath: targetPath,
    fileName: validatedName.fileName,
    baseName: validatedName.baseName,
    extension: validatedName.extension,
    exists,
    writeGranted: !exists || overwrite === true,
  };
}

async function resolveFileWithinRoots(filePath) {
  const normalized = normalizeLyricPath(filePath);
  if (!normalized || !isSupportedLyricsImportFile(normalized)) {
    throw new Error('Unsupported lyric file');
  }
  const realFilePath = await fs.realpath(normalized);
  if (!index.rootForPath(realFilePath)) {
    const recentKeys = (await getRecents()).map((entry) => toPathKey(normalizeLyricPath(entry)));
    if (!recentKeys.includes(toPathKey(normalized)) && !recentKeys.includes(toPathKey(realFilePath))) {
      throw new Error('File is outside indexed sources');
    }
  }
  const fileStat = await fs.stat(realFilePath);
  if (!fileStat.isFile()) throw new Error('Lyrics path is not a file');
  return realFilePath;
}

export async function resolveFileNavigatorSelection(filePath) {
  await loadFileNavigator();
  return resolveFileWithinRoots(filePath);
}

export async function getFileNavigatorPreview(filePath) {
  await loadFileNavigator();
  const normalized = normalizeLyricPath(filePath);
  let content = normalized ? index.getContent(normalized) : '';
  const format = normalized ? getLyricImportFormatForName(normalized) : null;
  if (!content) {
    const resolved = await resolveFileWithinRoots(filePath);
    if (!format || !hasNavigatorTextContent(format.fileType)) {
      return { available: false, content: '' };
    }
    const fileStat = await fs.stat(resolved);
    if (fileStat.size > await getIndexTextByteLimit()) {
      return { available: false, content: '', reason: 'File is too large to preview' };
    }
    content = decodeLyricText(await fs.readFile(resolved));
  }
  return {
    available: true,
    content: createNavigatorPreview(content, format.fileType),
    truncated: content.length > 20_000,
  };
}

/** Pick up a song LyricDisplay just wrote without waiting for the file system to report it. */
export async function refreshFileInNavigator(filePath) {
  if (!loadPromise) return false;
  await loadFileNavigator();
  const normalized = normalizeLyricPath(filePath);
  if (!normalized || !index.rootForPath(normalized) || !isSupportedLyricsImportFile(normalized)) return false;
  try {
    await applyChangedPaths([normalized]);
  } catch {
    return false;
  }
  return Boolean(index.getFile(normalized));
}

export function cleanupFileNavigator() {
  closed = true;
  if (watchTimer) clearTimeout(watchTimer);
  if (announceTimer) clearTimeout(announceTimer);
  watchTimer = null;
  announceTimer = null;
  for (const key of [...watchers.keys()]) stopWatching(key);
  index.close();
}
