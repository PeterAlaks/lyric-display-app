import path from 'path';
import { promises as fs } from 'fs';
import {
  decodeLyricText,
  getLyricImportFormatForName,
  isSupportedLyricsImportFile,
} from '../shared/lyricImportRegistry.js';
import {
  createNavigatorMatchSnippet,
  hasNavigatorTextContent,
  parseFileNavigatorQuery,
  prepareNavigatorSearchRecord,
  scoreNavigatorSearchRecord,
} from '../shared/fileNavigatorSearch.js';
import {
  FILE_NAVIGATOR_LIMITS,
  getFileNavigatorRootLimitError,
} from '../shared/fileNavigatorLimits.js';

export const MAX_INDEX_TEXT_BYTES = 2 * 1024 * 1024;
const MAX_INDEX_FILES = 100_000;
const MAX_SEARCH_RESULTS = 200;
const RECORD_BATCH_SIZE = 250;
const DISK_CONCURRENCY = 8;
// Reading a cloud-only song can stall on its download. Keeping this low leaves file-system
// threads free for the song the operator is opening or saving.
const CONTENT_CONCURRENCY = 2;
const CONTENT_ANNOUNCE_INTERVAL_MS = 1000;
const WARM_SLICE_MS = 8;
const SEARCHABLE_TYPES = ['ldsong', 'txt', 'lrc', 'md', 'rtf', 'docx'];
const IGNORED_DIRECTORIES = new Set([
  '.git',
  '.svn',
  'node_modules',
  '$recycle.bin',
  'system volume information',
]);

const naturalCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export const toPathKey = (value) => (
  process.platform === 'win32' ? String(value || '').toLowerCase() : String(value || '')
);

/** Both keys must come from absolute, normalized paths. */
export const isKeyWithin = (key, parentKey) => (
  key === parentKey
  || key.startsWith(parentKey.endsWith(path.sep) ? parentKey : `${parentKey}${path.sep}`)
);

const yieldToEventLoop = () => new Promise((resolve) => { setImmediate(resolve); });

export async function forEachConcurrent(items, concurrency, visit) {
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const item = items[cursor];
      cursor += 1;
      await visit(item);
    }
  }));
}

export async function pathIsDirectory(candidate) {
  try {
    return (await fs.stat(candidate)).isDirectory();
  } catch {
    return false;
  }
}

/** List the folders and lyric files directly inside a folder, or null when it cannot be read. */
export async function readLyricFolder(directoryPath) {
  let entries;
  try {
    entries = await fs.readdir(directoryPath, { withFileTypes: true });
  } catch {
    return null;
  }
  const folders = [];
  const files = [];
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (!IGNORED_DIRECTORIES.has(entry.name.toLowerCase())) folders.push(path.join(directoryPath, entry.name));
    } else if (entry.isFile() && isSupportedLyricsImportFile(entry.name)) {
      files.push(path.join(directoryPath, entry.name));
    }
  }
  return { folders, files };
}

/** Measure files; ones that vanished are left out and ones that cannot be read are reported. */
async function measureFiles(filePaths) {
  const files = [];
  const unreadable = [];
  await forEachConcurrent(filePaths, DISK_CONCURRENCY, async (filePath) => {
    try {
      const fileStat = await fs.stat(filePath);
      if (fileStat.isFile()) files.push({ filePath, size: fileStat.size, modifiedMs: fileStat.mtimeMs });
    } catch (error) {
      if (error?.code !== 'ENOENT') unreadable.push(filePath);
    }
  });
  return { files, unreadable };
}

/**
 * Open the on-disk copy of the index. It only caches what is already in the lyric folders,
 * so a damaged file is replaced rather than repaired.
 */
export async function openFileNavigatorStore(databasePath) {
  let Database;
  try {
    const imported = await import('better-sqlite3');
    Database = imported.default || imported;
  } catch (error) {
    console.warn('[FileNavigator] Saved index unavailable; using memory:', error?.message || error);
    return null;
  }

  const open = () => {
    const database = new Database(databasePath);
    try {
      database.pragma('journal_mode = WAL');
      database.pragma('synchronous = NORMAL');
      database.exec(`
        CREATE TABLE IF NOT EXISTS navigator_files (
          filePath TEXT PRIMARY KEY,
          rootPath TEXT NOT NULL,
          fileName TEXT NOT NULL,
          fileType TEXT NOT NULL,
          relativePath TEXT NOT NULL,
          parentPath TEXT NOT NULL,
          size INTEGER NOT NULL,
          modifiedMs REAL NOT NULL,
          contentText TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE IF NOT EXISTS navigator_folders (folderPath TEXT PRIMARY KEY);
      `);
      if (database.pragma('user_version', { simple: true }) < 1) {
        // Songs from older Windows editors were once read with the wrong encoding. A modified
        // time that cannot match makes the next check read just those songs again.
        database.exec(`
          UPDATE navigator_files SET contentText = '', modifiedMs = 0
          WHERE instr(contentText, char(65533)) > 0;
          PRAGMA user_version = 1;
        `);
      }
      return database;
    } catch (error) {
      try { database.close(); } catch { }
      throw error;
    }
  };

  let database;
  try {
    database = open();
  } catch (error) {
    if (!/^SQLITE_(CORRUPT|NOTADB)/.test(String(error?.code || ''))) {
      console.warn('[FileNavigator] Saved index unavailable; using memory:', error?.message || error);
      return null;
    }
    console.warn('[FileNavigator] Saved index was damaged and will be rebuilt:', error?.message || error);
    try {
      await Promise.all(['', '-wal', '-shm'].map((suffix) => fs.rm(`${databasePath}${suffix}`, { force: true })));
      database = open();
    } catch (retryError) {
      console.warn('[FileNavigator] Saved index unavailable; using memory:', retryError?.message || retryError);
      return null;
    }
  }

  const upsertFile = database.prepare(`
    INSERT INTO navigator_files (
      filePath, rootPath, fileName, fileType, relativePath, parentPath, size, modifiedMs, contentText
    ) VALUES (
      @filePath, @rootPath, @fileName, @fileType, @relativePath, @parentPath, @size, @modifiedMs, @contentText
    )
    ON CONFLICT(filePath) DO UPDATE SET
      rootPath = excluded.rootPath,
      fileName = excluded.fileName,
      fileType = excluded.fileType,
      relativePath = excluded.relativePath,
      parentPath = excluded.parentPath,
      size = excluded.size,
      modifiedMs = excluded.modifiedMs,
      contentText = excluded.contentText
  `);
  const deleteFile = database.prepare('DELETE FROM navigator_files WHERE filePath = ?');
  const insertFolder = database.prepare('INSERT OR IGNORE INTO navigator_folders (folderPath) VALUES (?)');
  const writeAll = database.transaction(({ upserts, deletes, folders }) => {
    for (const filePath of deletes) deleteFile.run(filePath);
    for (const row of upserts) upsertFile.run(row);
    if (folders) {
      database.prepare('DELETE FROM navigator_folders').run();
      for (const folderPath of folders) insertFolder.run(folderPath);
    }
  });

  return {
    // Paged rather than iterated so the event loop can run between batches.
    * readRecords(batchSize) {
      const page = database.prepare(
        'SELECT rowid AS rowNumber, * FROM navigator_files WHERE rowid > ? ORDER BY rowid LIMIT ?'
      );
      let lastRow = 0;
      while (database.open) {
        const rows = page.all(lastRow, batchSize);
        if (rows.length === 0) return;
        lastRow = rows[rows.length - 1].rowNumber;
        yield rows;
      }
    },
    readFolders: () => database.prepare('SELECT folderPath FROM navigator_folders').all()
      .map((row) => row.folderPath),
    write({ upserts = [], deletes = [], folders = null }) {
      writeAll({ upserts, deletes, folders });
    },
    close() {
      try { database.close(); } catch { }
    },
  };
}

/**
 * In-memory index of every lyric file in the configured folders.
 *
 * Browsing, searching, and previews are answered from memory, so they never wait for the disk.
 * Disk checks run behind them and change only the songs that are actually different: a check
 * that finds nothing new writes nothing and calls nobody.
 */
export function createFileNavigatorIndex({
  getContentByteLimit = async () => MAX_INDEX_TEXT_BYTES,
  onChange = () => { },
} = {}) {
  let roots = [];
  let rootsByDepth = [];
  let store = null;
  let closed = false;

  const records = new Map();
  const folders = new Map();
  const rootIssues = new Map();
  const unavailableRoots = new Set();

  // Every change is numbered so a slow scan cannot undo something that happened while it ran.
  let sequence = 0;
  const removals = new Map();

  let contentBytesTotal = 0;
  const contentBytesByRoot = new Map();
  let contentTruncated = false;
  let filesTruncated = false;

  const unsavedRecords = new Map();
  const unsavedDeletes = new Set();
  let foldersUnsaved = false;

  const rootForKey = (key) => rootsByDepth.find((root) => isKeyWithin(key, root.key)) || null;
  const isVisible = (entry) => unavailableRoots.size === 0 || !unavailableRoots.has(entry.rootKey);
  const announce = () => { if (!closed) onChange(); };

  // --- Memory -----------------------------------------------------------------------------

  const hasContentRoom = (rootKey, bytes, replacing = null) => {
    const freed = replacing?.contentBytes || 0;
    const freedInRoot = replacing?.rootKey === rootKey ? freed : 0;
    return contentBytesTotal - freed + bytes <= FILE_NAVIGATOR_LIMITS.maxSearchableContentBytesTotal
      && (contentBytesByRoot.get(rootKey) || 0) - freedInRoot + bytes
        <= FILE_NAVIGATOR_LIMITS.maxSearchableContentBytesPerRoot;
  };

  const countContent = (record, direction) => {
    if (!record?.contentBytes) return;
    contentBytesTotal += direction * record.contentBytes;
    contentBytesByRoot.set(
      record.rootKey,
      (contentBytesByRoot.get(record.rootKey) || 0) + direction * record.contentBytes
    );
  };

  const addFolder = (folderPath, root) => {
    let currentPath = folderPath;
    let key = toPathKey(currentPath);
    while (isKeyWithin(key, root.key) && !folders.has(key)) {
      const isRoot = key === root.key;
      const parentPath = path.dirname(currentPath);
      folders.set(key, {
        folderPath: currentPath,
        rootPath: root.path,
        rootKey: root.key,
        parentKey: isRoot ? null : toPathKey(parentPath),
      });
      foldersUnsaved = true;
      if (isRoot) return;
      currentPath = parentPath;
      key = toPathKey(currentPath);
    }
  };

  const putRecord = (file, root, { contentText = '', provisional = false } = {}) => {
    const key = toPathKey(file.filePath);
    const previous = records.get(key) || null;
    const fileType = file.fileType || getLyricImportFormatForName(file.filePath)?.fileType;
    if (!fileType) return null;
    if (!previous && records.size >= MAX_INDEX_FILES) {
      filesTruncated = true;
      return null;
    }

    let keptContent = contentText;
    let contentBytes = keptContent ? Buffer.byteLength(keptContent, 'utf8') : 0;
    if (contentBytes > 0 && !hasContentRoom(root.key, contentBytes, previous)) {
      contentTruncated = true;
      keptContent = '';
      contentBytes = 0;
    }

    const parentPath = path.dirname(file.filePath);
    sequence += 1;
    const record = prepareNavigatorSearchRecord({
      filePath: file.filePath,
      rootPath: root.path,
      fileName: path.basename(file.filePath),
      fileType,
      relativePath: path.relative(root.path, file.filePath),
      parentPath,
      size: Number(file.size) || 0,
      modifiedMs: Number(file.modifiedMs) || 0,
      contentText: keptContent,
      contentBytes,
      rootKey: root.key,
      parentKey: toPathKey(parentPath),
      provisional,
      sequence,
    });
    countContent(previous, -1);
    countContent(record, 1);
    records.set(key, record);
    removals.delete(key);
    addFolder(parentPath, root);
    // Windows treats a change of case as the same file, but the saved copy is keyed by exact path.
    if (previous && previous.filePath !== record.filePath) unsavedDeletes.add(previous.filePath);
    return record;
  };

  const saveRecord = (record) => {
    if (!record) return;
    unsavedDeletes.delete(record.filePath);
    unsavedRecords.set(record.filePath, record);
  };

  const dropRecord = (key) => {
    const record = records.get(key);
    if (!record) return false;
    countContent(record, -1);
    records.delete(key);
    unsavedRecords.delete(record.filePath);
    unsavedDeletes.add(record.filePath);
    sequence += 1;
    removals.set(key, sequence);
    return true;
  };

  const dropTree = (baseKey) => {
    let changed = false;
    for (const key of [...records.keys()]) {
      if (isKeyWithin(key, baseKey)) changed = dropRecord(key) || changed;
    }
    for (const key of [...folders.keys()]) {
      if (!isKeyWithin(key, baseKey)) continue;
      folders.delete(key);
      foldersUnsaved = true;
      changed = true;
    }
    return changed;
  };

  const setRootAvailable = (rootKey, available) => {
    if (available === !unavailableRoots.has(rootKey)) return false;
    if (available) unavailableRoots.delete(rootKey);
    else unavailableRoots.add(rootKey);
    return true;
  };

  /** Lyrics that belong in the index but are not in it yet. */
  const needsContent = (record, byteLimit) => (
    !record.contentText
    && record.size > 0
    && record.size <= byteLimit
    && hasNavigatorTextContent(record.fileType)
  );

  // --- Saved copy ---------------------------------------------------------------------------

  const takeBatch = (collection, size) => {
    const batch = [];
    for (const entry of collection) {
      batch.push(entry);
      if (batch.length >= size) break;
    }
    return batch;
  };

  /** Save outstanding changes in short transactions so the app stays responsive. */
  async function flush() {
    while (store && !closed && (unsavedRecords.size > 0 || unsavedDeletes.size > 0 || foldersUnsaved)) {
      const upserts = takeBatch(unsavedRecords.values(), RECORD_BATCH_SIZE);
      const deletes = takeBatch(unsavedDeletes, RECORD_BATCH_SIZE);
      for (const record of upserts) unsavedRecords.delete(record.filePath);
      for (const filePath of deletes) unsavedDeletes.delete(filePath);
      const savedFolders = foldersUnsaved ? [...folders.values()].map((folder) => folder.folderPath) : null;
      foldersUnsaved = false;
      try {
        store.write({
          upserts: upserts.map((record) => ({
            filePath: record.filePath,
            rootPath: record.rootPath,
            fileName: record.fileName,
            fileType: record.fileType,
            relativePath: record.relativePath,
            parentPath: record.parentPath,
            size: record.size,
            modifiedMs: record.modifiedMs,
            contentText: record.contentText || '',
          })),
          deletes,
          folders: savedFolders,
        });
      } catch (error) {
        console.warn('[FileNavigator] Could not save index changes:', error?.message || error);
        return;
      }
      await yieldToEventLoop();
    }
  }

  /** Load the saved copy. Titles are ready when this resolves; lyrics follow in `warmContent`. */
  async function hydrate(nextStore) {
    store = nextStore;
    if (!store) return;
    try {
      for (const folderPath of store.readFolders()) {
        const root = rootForKey(toPathKey(folderPath));
        if (root) addFolder(folderPath, root);
      }
      for (const rows of store.readRecords(RECORD_BATCH_SIZE)) {
        for (const row of rows) {
          const key = toPathKey(row.filePath);
          const root = rootForKey(key);
          if (!root) unsavedDeletes.add(row.filePath);
          else if (!records.has(key)) putRecord(row, root, { contentText: row.contentText || '' });
        }
        await yieldToEventLoop();
        if (closed) return;
      }
    } catch (error) {
      console.warn('[FileNavigator] Could not load the saved index:', error?.message || error);
    }
    // Everything just read is already saved; only stale rows are left to clean up.
    foldersUnsaved = false;
  }

  /** Prepare lyrics for searching in short slices, so the first lyric search is quick too. */
  async function warmContent() {
    let sliceStartedAt = performance.now();
    for (const record of [...records.values()]) {
      if (closed) return;
      void record.normalizedContent;
      if (performance.now() - sliceStartedAt < WARM_SLICE_MS) continue;
      await new Promise((resolve) => { setTimeout(resolve, WARM_SLICE_MS); });
      sliceStartedAt = performance.now();
    }
  }

  // --- Folders ------------------------------------------------------------------------------

  /** Replace the indexed folders. Returns the ones that still need to be scanned. */
  function setRoots(rootPaths) {
    const previousKeys = new Set(roots.map((root) => root.key));
    roots = rootPaths.map((rootPath) => ({ path: rootPath, key: toPathKey(rootPath) }));
    rootsByDepth = [...roots].sort((a, b) => b.key.length - a.key.length);

    for (const [key, record] of [...records]) {
      const root = rootForKey(key);
      if (!root) {
        dropRecord(key);
        removals.delete(key);
      } else if (root.key !== record.rootKey) {
        saveRecord(putRecord(record, root, {
          contentText: record.contentText,
          provisional: record.provisional,
        }));
      }
    }
    for (const [key, folder] of [...folders]) {
      const root = rootForKey(key);
      if (root?.key === folder.rootKey) continue;
      folders.delete(key);
      foldersUnsaved = true;
      if (root) addFolder(folder.folderPath, root);
    }

    const currentKeys = new Set(roots.map((root) => root.key));
    for (const collection of [rootIssues, unavailableRoots, contentBytesByRoot]) {
      for (const key of [...collection.keys()]) if (!currentKeys.has(key)) collection.delete(key);
    }
    return roots.filter((root) => !previousKeys.has(root.key)).map((root) => root.path);
  }

  /** Walk and measure a folder without changing the index. */
  async function scan(basePath) {
    const startSequence = sequence;
    const fileLimit = FILE_NAVIGATOR_LIMITS.maxFilesPerRoot;
    const walk = await walkFolder(basePath, fileLimit);
    if (!walk.available || walk.filePaths.length > fileLimit) {
      return {
        ...walk,
        startSequence,
        files: [],
        error: walk.available ? getFileNavigatorRootLimitError({ fileCount: walk.filePaths.length }) : null,
      };
    }
    const measured = await measureFiles(walk.filePaths);
    return {
      ...walk,
      startSequence,
      files: measured.files,
      unreadable: [...walk.unreadable, ...measured.unreadable],
      error: getFileNavigatorRootLimitError({
        fileCount: measured.files.length,
        sourceBytes: measured.files.reduce((total, file) => total + file.size, 0),
      }),
    };
  }

  async function walkFolder(basePath, fileLimit) {
    const filePaths = [];
    const folderPaths = [];
    const unreadable = [];
    const queue = [basePath];
    while (queue.length > 0 && filePaths.length <= fileLimit && !closed) {
      const level = queue.splice(0, DISK_CONCURRENCY);
      const listings = await Promise.all(level.map(readLyricFolder));
      listings.forEach((listing, position) => {
        if (!listing) {
          unreadable.push(level[position]);
          return;
        }
        folderPaths.push(level[position]);
        queue.push(...listing.folders);
        for (const filePath of listing.files) filePaths.push(filePath);
      });
    }
    return { available: folderPaths.length > 0, filePaths, folderPaths, unreadable };
  }

  /** Fold measured files into the index. Returns the ones whose lyrics still have to be read. */
  function mergeFiles(files, root, { startSequence, byteLimit }) {
    const pending = [];
    let changed = false;
    for (const file of files) {
      const key = toPathKey(file.filePath);
      if ((removals.get(key) || 0) > startSequence) continue;
      const existing = records.get(key);

      if (!existing || existing.provisional) {
        const record = putRecord(file, root);
        if (!record) continue;
        saveRecord(record);
        changed = true;
        if (needsContent(record, byteLimit)) pending.push({ file, root, expected: record });
        continue;
      }
      if (existing.sequence > startSequence) continue;

      const unchanged = existing.size === file.size
        && existing.modifiedMs === file.modifiedMs
        && existing.filePath === file.filePath;
      if (unchanged) {
        if (needsContent(existing, byteLimit)) pending.push({ file, root, expected: existing });
        continue;
      }
      if (hasNavigatorTextContent(existing.fileType)) {
        // The old lyrics stay searchable until the new ones have been read.
        pending.push({ file, root, expected: existing });
        continue;
      }
      saveRecord(putRecord(file, root));
      changed = true;
    }
    return { changed, pending };
  }

  async function readContent(pending, byteLimit, { isCurrent = () => true } = {}) {
    let changed = false;
    let unannounced = false;
    let lastAnnouncedAt = Date.now();

    await forEachConcurrent(pending, CONTENT_CONCURRENCY, async ({ file, root, expected }) => {
      const key = toPathKey(file.filePath);
      const isStillExpected = () => !closed && isCurrent() && records.get(key) === expected;
      if (!isStillExpected()) return;

      const metadataChanged = expected.size !== file.size
        || expected.modifiedMs !== file.modifiedMs
        || expected.filePath !== file.filePath;
      let contentText = '';
      if (file.size > 0 && file.size <= byteLimit) {
        if (hasContentRoom(root.key, file.size, expected)) {
          try { contentText = decodeLyricText(await fs.readFile(file.filePath)); } catch { }
        } else {
          contentTruncated = true;
        }
      }
      if (!isStillExpected() || (!contentText && !metadataChanged)) return;

      saveRecord(putRecord(file, root, { contentText }));
      changed = true;
      unannounced = true;
      if (unsavedRecords.size >= RECORD_BATCH_SIZE) await flush();
      if (Date.now() - lastAnnouncedAt >= CONTENT_ANNOUNCE_INTERVAL_MS) {
        lastAnnouncedAt = Date.now();
        unannounced = false;
        announce();
      }
    });

    await flush();
    if (unannounced) announce();
    return changed;
  }

  /**
   * Bring the index in line with a folder on disk. Resolves once names, sizes, and dates are
   * current; `contentDone` resolves when new or edited lyrics have been read as well.
   */
  async function reconcile(basePath, { scan: finishedScan = null } = {}) {
    const unchangedResult = { changed: false, pendingContent: 0, contentDone: Promise.resolve(false) };
    const baseKey = toPathKey(basePath);
    const root = rootForKey(baseKey);
    if (!root || closed) return unchangedResult;
    const isRoot = baseKey === root.key;
    const isCurrent = () => !closed && rootForKey(baseKey)?.key === root.key;

    const startSequence = finishedScan?.startSequence ?? sequence;
    const fileLimit = FILE_NAVIGATOR_LIMITS.maxFilesPerRoot;
    const walk = finishedScan || await walkFolder(basePath, fileLimit);
    if (!isCurrent()) return unchangedResult;

    if (!walk.available) {
      const changed = isRoot && setRootAvailable(root.key, false);
      if (changed) announce();
      return { ...unchangedResult, changed };
    }
    let changed = isRoot && setRootAvailable(root.key, true);

    const reject = async (issue) => {
      const issueChanged = rootIssues.get(root.key) !== issue;
      rootIssues.set(root.key, issue);
      const dropped = dropTree(root.key);
      addFolder(root.path, root);
      await flush();
      if (issueChanged || dropped || changed) announce();
      return { ...unchangedResult, changed: issueChanged || dropped || changed };
    };

    if (isRoot && walk.filePaths.length > fileLimit) {
      return await reject(getFileNavigatorRootLimitError({ fileCount: walk.filePaths.length }));
    }

    let { files, unreadable } = walk;
    if (!finishedScan) {
      // Measuring thousands of files on a slow disk takes a while, so new names go in first.
      let named = false;
      for (const filePath of walk.filePaths) {
        const key = toPathKey(filePath);
        if (records.has(key) || (removals.get(key) || 0) > startSequence) continue;
        named = Boolean(putRecord({ filePath }, root, { provisional: true })) || named;
      }
      if (named) {
        changed = true;
        announce();
      }
      const measured = await measureFiles(walk.filePaths);
      files = measured.files;
      unreadable = [...walk.unreadable, ...measured.unreadable];
      if (!isCurrent()) return unchangedResult;
    }

    if (isRoot) {
      const issue = getFileNavigatorRootLimitError({
        fileCount: files.length,
        sourceBytes: files.reduce((total, file) => total + file.size, 0),
      });
      if (issue) return await reject(issue);
      changed = rootIssues.delete(root.key) || changed;
    }

    const byteLimit = await getContentByteLimit();
    const merged = mergeFiles(files, root, { startSequence, byteLimit });
    changed = merged.changed || changed;

    const unreadableKeys = unreadable.map(toPathKey);
    const wasReadable = (key) => !unreadableKeys.some((unreadableKey) => isKeyWithin(key, unreadableKey));
    const seenFiles = new Set(files.map((file) => toPathKey(file.filePath)));
    for (const [key, record] of [...records]) {
      if (!isKeyWithin(key, baseKey) || seenFiles.has(key) || !wasReadable(key)) continue;
      if (record.sequence > startSequence && !record.provisional) continue;
      changed = dropRecord(key) || changed;
    }

    const seenFolders = new Set(walk.folderPaths.map(toPathKey));
    for (const folderPath of walk.folderPaths) {
      if (folders.has(toPathKey(folderPath))) continue;
      addFolder(folderPath, root);
      changed = true;
    }
    const occupiedFolders = new Set();
    for (const record of records.values()) occupiedFolders.add(record.parentKey);
    for (const key of [...folders.keys()]) {
      if (!isKeyWithin(key, baseKey) || seenFolders.has(key) || !wasReadable(key)) continue;
      if ([...occupiedFolders].some((occupiedKey) => isKeyWithin(occupiedKey, key))) continue;
      folders.delete(key);
      foldersUnsaved = true;
      changed = true;
    }

    await flush();
    if (changed) announce();
    return {
      changed,
      pendingContent: merged.pending.length,
      contentDone: merged.pending.length > 0
        ? readContent(merged.pending, byteLimit, { isCurrent })
        : Promise.resolve(false),
    };
  }

  /**
   * Update the index for specific files or folders that may have changed, such as those named
   * by file-system events. Resolves true only if something really was different.
   */
  async function applyPaths(changedPaths) {
    const filesByRoot = new Map();
    const changedFolders = [];
    let changed = false;
    const startSequence = sequence;

    await forEachConcurrent([...new Set(changedPaths)], DISK_CONCURRENCY, async (changedPath) => {
      const key = toPathKey(changedPath);
      const root = rootForKey(key);
      if (!root || closed || rootIssues.has(root.key)) return;
      const segments = path.relative(root.path, changedPath).toLowerCase().split(path.sep);
      if (segments.some((segment) => IGNORED_DIRECTORIES.has(segment))) return;

      let fileStat;
      try {
        fileStat = await fs.lstat(changedPath);
      } catch (error) {
        if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') return;
        if (!records.has(key) && !folders.has(key)) return;
        // An unplugged drive reports every song as deleted; keep them for when it returns.
        if (await pathIsDirectory(root.path)) changed = dropTree(key) || changed;
        else changed = setRootAvailable(root.key, false) || changed;
        return;
      }
      if (fileStat.isSymbolicLink()) return;
      if (fileStat.isDirectory()) {
        changedFolders.push(changedPath);
        return;
      }
      if (!fileStat.isFile() || !isSupportedLyricsImportFile(changedPath)) return;

      let filePath = changedPath;
      const existing = records.get(key);
      if (existing && existing.filePath !== changedPath) {
        try { filePath = await fs.realpath(changedPath); } catch { }
      }
      if (!filesByRoot.has(root)) filesByRoot.set(root, []);
      filesByRoot.get(root).push({ filePath, size: fileStat.size, modifiedMs: fileStat.mtimeMs });
    });

    const byteLimit = await getContentByteLimit();
    const pending = [];
    for (const [root, files] of filesByRoot) {
      const merged = mergeFiles(files, root, { startSequence, byteLimit });
      changed = merged.changed || changed;
      pending.push(...merged.pending);
    }
    await flush();
    if (changed) announce();
    changed = await readContent(pending, byteLimit) || changed;

    for (const folderPath of changedFolders) {
      const result = await reconcile(folderPath);
      changed = await result.contentDone || result.changed || changed;
    }
    return changed;
  }

  /** Check one folder's names against the disk, for folders that cannot be watched. */
  async function refreshFolder(directoryPath) {
    const key = toPathKey(directoryPath);
    const listing = await readLyricFolder(directoryPath);
    if (!listing) return applyPaths([directoryPath]);
    const present = new Set([...listing.folders, ...listing.files].map(toPathKey));
    const differences = [
      ...listing.folders.filter((folderPath) => !folders.has(toPathKey(folderPath))),
      ...listing.files.filter((filePath) => !records.has(toPathKey(filePath))),
    ];
    for (const [recordKey, record] of records) {
      if (record.parentKey === key && !present.has(recordKey)) differences.push(record.filePath);
    }
    for (const [folderKey, folder] of folders) {
      if (folder.parentKey === key && !present.has(folderKey)) differences.push(folder.folderPath);
    }
    return differences.length > 0 ? applyPaths(differences) : false;
  }

  // --- Queries ------------------------------------------------------------------------------

  const publicRecord = (record, { query = '', matchedField = null } = {}) => ({
    kind: 'file',
    filePath: record.filePath,
    rootPath: record.rootPath,
    fileName: record.fileName,
    fileType: record.fileType,
    relativePath: record.relativePath,
    parentPath: record.parentPath,
    size: record.size,
    modifiedMs: record.modifiedMs,
    previewAvailable: hasNavigatorTextContent(record.fileType),
    matchedField,
    matchSnippet: matchedField === 'content'
      ? createNavigatorMatchSnippet(record.contentText, query, record.fileType)
      : '',
  });

  function search({ query = '', fileTypes = [], limit = 80 } = {}) {
    const parsed = parseFileNavigatorQuery(query);
    const queryHadTypeFilters = parsed.fileTypes.length > 0;
    // Only punctuation was typed; that is not a request for every song.
    if (parsed.input && parsed.terms.length === 0 && !queryHadTypeFilters) return [];
    const requestedTypes = [...new Set((Array.isArray(fileTypes) ? fileTypes : [])
      .map((value) => String(value || '').toLowerCase())
      .filter((value) => SEARCHABLE_TYPES.includes(value)))];
    if (requestedTypes.length > 0) {
      parsed.fileTypes = queryHadTypeFilters
        ? parsed.fileTypes.filter((value) => requestedTypes.includes(value))
        : requestedTypes;
      if (parsed.fileTypes.length === 0) return [];
    }

    const scored = [];
    for (const record of records.values()) {
      if (!isVisible(record)) continue;
      if (!parsed.terms.length) {
        if (parsed.fileTypes.length > 0 && !parsed.fileTypes.includes(record.fileType)) continue;
        scored.push({ record, score: 0, matchedField: null });
      } else {
        const match = scoreNavigatorSearchRecord(record, parsed);
        if (match) scored.push({ record, ...match });
      }
    }
    scored.sort((a, b) => (
      b.score - a.score
      || (parsed.terms.length ? b.record.modifiedMs - a.record.modifiedMs : 0)
      || naturalCollator.compare(a.record.fileName, b.record.fileName)
    ));
    const safeLimit = Math.max(1, Math.min(MAX_SEARCH_RESULTS, Number(limit) || 80));
    return scored.slice(0, safeLimit).map(({ record, matchedField }) => (
      publicRecord(record, { query, matchedField })
    ));
  }

  /** A folder's contents from memory, or null if it is not indexed (yet). Items are unsorted. */
  function listFolder(directoryPath) {
    const key = toPathKey(directoryPath);
    const folder = folders.get(key);
    if (!folder || !isVisible(folder)) return null;
    const items = [];
    for (const child of folders.values()) {
      if (child.parentKey !== key) continue;
      items.push({
        kind: 'folder',
        filePath: child.folderPath,
        rootPath: child.rootPath,
        fileName: path.basename(child.folderPath),
        relativePath: path.relative(child.rootPath, child.folderPath),
        parentPath: folder.folderPath,
      });
    }
    for (const record of records.values()) {
      if (record.parentKey === key) items.push(publicRecord(record));
    }
    return {
      directoryPath: folder.folderPath,
      rootPath: folder.rootPath,
      parentPath: folder.parentKey === null ? null : path.dirname(folder.folderPath),
      items,
    };
  }

  const visibleRecord = (filePath) => {
    const record = records.get(toPathKey(filePath));
    return record && isVisible(record) ? record : null;
  };

  return {
    applyPaths,
    flush,
    hydrate,
    listFolder,
    reconcile,
    refreshFolder,
    scan,
    search,
    setRoots,
    warmContent,
    close() {
      closed = true;
      store?.close();
      store = null;
    },
    getContent: (filePath) => visibleRecord(filePath)?.contentText || '',
    getFile: (filePath) => {
      const record = visibleRecord(filePath);
      return record ? publicRecord(record) : null;
    },
    getFolderPaths: (rootPath) => {
      const rootKey = toPathKey(rootPath);
      return [...folders.values()].filter((folder) => folder.rootKey === rootKey).map((folder) => folder.folderPath);
    },
    getRootIssue: (rootPath) => rootIssues.get(toPathKey(rootPath)) || null,
    getStatus: () => ({
      truncated: filesTruncated || rootIssues.size > 0,
      contentTruncated,
      limitedRoots: [...rootIssues.keys()],
    }),
    isRootIndexed: (rootPath) => folders.has(toPathKey(rootPath)),
    isRootAvailable: (rootPath) => !unavailableRoots.has(toPathKey(rootPath)),
    listFiles: () => [...records.values()].filter(isVisible),
    rootForPath: (filePath) => rootForKey(toPathKey(path.resolve(filePath)))?.path || null,
    setRootAvailable(rootPath, available) {
      const changed = setRootAvailable(toPathKey(rootPath), available);
      if (changed) announce();
      return changed;
    },
    get size() {
      if (unavailableRoots.size === 0) return records.size;
      let count = 0;
      for (const record of records.values()) if (isVisible(record)) count += 1;
      return count;
    },
  };
}
