import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rename, rm, stat, unlink, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createFileNavigatorIndex, openFileNavigatorStore } from '../main/fileNavigatorIndex.js';

const createMemoryStore = ({ rows = [], folders = [] } = {}) => {
  const files = new Map(rows.map((row) => [row.filePath, row]));
  let savedFolders = folders;
  const writes = [];
  return {
    files,
    writes,
    get folders() { return savedFolders; },
    * readRecords(batchSize) {
      const all = [...files.values()];
      for (let start = 0; start < all.length; start += batchSize) yield all.slice(start, start + batchSize);
    },
    readFolders: () => savedFolders,
    write({ upserts = [], deletes = [], folders: nextFolders = null }) {
      writes.push({ upserts: upserts.map((row) => row.filePath), deletes: [...deletes] });
      for (const filePath of deletes) files.delete(filePath);
      for (const row of upserts) files.set(row.filePath, { ...row });
      if (nextFolders) savedFolders = nextFolders;
    },
    close() { },
  };
};

const withLibrary = async (songs, run) => {
  const base = await realpath(await mkdtemp(path.join(os.tmpdir(), 'lyricdisplay-index-')));
  const root = path.join(base, 'Songs');
  await mkdir(root, { recursive: true });
  for (const [relativePath, content] of Object.entries(songs)) {
    await mkdir(path.dirname(path.join(root, relativePath)), { recursive: true });
    await writeFile(path.join(root, relativePath), content, 'utf8');
  }
  try {
    await run({ base, root, at: (...parts) => path.join(root, ...parts) });
  } finally {
    await rm(base, { recursive: true, force: true });
  }
};

const createIndex = (roots, store = createMemoryStore()) => {
  const events = [];
  const index = createFileNavigatorIndex({ onChange: () => events.push(index.size) });
  index.setRoots(roots);
  events.length = 0;
  return { index, store, events };
};

const sync = async (index, root, options) => {
  const result = await index.reconcile(root, options);
  await result.contentDone;
  return result;
};

const names = (items) => items.map((item) => item.fileName).sort();

test('saved songs are searchable and browsable before any folder is scanned', async () => {
  const root = path.resolve(os.tmpdir(), 'lyricdisplay-never-created');
  const parentPath = path.join(root, 'Hymns');
  const store = createMemoryStore({
    rows: [{
      filePath: path.join(parentPath, 'Amazing Grace.txt'),
      rootPath: root,
      fileName: 'Amazing Grace.txt',
      fileType: 'txt',
      relativePath: path.join('Hymns', 'Amazing Grace.txt'),
      parentPath,
      size: 23,
      modifiedMs: 5,
      contentText: 'How sweet the sound',
    }],
  });
  const { index } = createIndex([root], store);
  await index.hydrate(store);

  assert.deepEqual(names(index.search({ query: 'amazing' })), ['Amazing Grace.txt']);
  assert.equal(index.search({ query: 'sweet sound' })[0].matchedField, 'content');
  // Folders are known from the songs inside them, so an older index opens instantly too.
  assert.deepEqual(names(index.listFolder(root).items), ['Hymns']);
  assert.deepEqual(names(index.listFolder(parentPath).items), ['Amazing Grace.txt']);
  assert.equal(index.listFolder(parentPath).parentPath, root);
  assert.equal(index.listFolder(root).parentPath, null);
  assert.equal(store.writes.length, 0);
});

test('songs saved by older Windows editors are searchable, also when an earlier index garbled them', async (t) => {
  await withLibrary({ 'Hold On.txt': '' }, async ({ base, root, at }) => {
    await writeFile(at('Hold On.txt'), Buffer.from('Don\x92t let go of l\xe9on', 'latin1'));
    const { size, mtimeMs } = await stat(at('Hold On.txt'));
    const databasePath = path.join(base, 'index.sqlite3');
    const earlier = await openFileNavigatorStore(databasePath);
    if (!earlier) return t.skip('better-sqlite3 is not available');
    earlier.write({
      upserts: [{
        filePath: at('Hold On.txt'),
        rootPath: root,
        fileName: 'Hold On.txt',
        fileType: 'txt',
        relativePath: 'Hold On.txt',
        parentPath: root,
        size,
        modifiedMs: mtimeMs,
        contentText: 'Don\uFFFDt let go of l\uFFFDon',
      }],
    });
    earlier.close();
    const { default: Database } = await import('better-sqlite3');
    const database = new Database(databasePath);
    database.pragma('user_version = 0');
    database.close();

    const { index } = createIndex([root]);
    await index.hydrate(await openFileNavigatorStore(databasePath));
    await sync(index, root);
    assert.equal(index.getContent(at('Hold On.txt')), 'Don’t let go of léon');
    assert.deepEqual(names(index.search({ query: '"don\'t let go of leon"' })), ['Hold On.txt']);
    index.close();
  });
});

test('checking folders that have not changed is silent and rewrites nothing', async () => {
  await withLibrary({ 'One.txt': 'first', 'Sub/Two.lrc': '[00:01.00]second' }, async ({ root }) => {
    const { index, store, events } = createIndex([root]);
    await index.hydrate(store);
    await sync(index, root);
    assert.equal(index.size, 2);
    assert.equal(index.search({ query: 'second' }).length, 1);

    const reopened = createIndex([root], store);
    await reopened.index.hydrate(store);
    store.writes.length = 0;
    const result = await sync(reopened.index, root);

    assert.equal(result.changed, false);
    assert.deepEqual(reopened.events, []);
    assert.deepEqual(store.writes, []);
    assert.ok(events.length > 0);
  });
});

test('a sync only saves the songs that were added, edited, or removed', async () => {
  await withLibrary({ 'Keep.txt': 'keep', 'Edit.txt': 'before', 'Remove.txt': 'gone' }, async ({ root, at }) => {
    const { index, store } = createIndex([root]);
    await index.hydrate(store);
    await sync(index, root);
    store.writes.length = 0;

    await writeFile(at('Edit.txt'), 'after the edit', 'utf8');
    await writeFile(at('Added.txt'), 'brand new', 'utf8');
    await unlink(at('Remove.txt'));
    await sync(index, root);

    const saved = new Set(store.writes.flatMap((entry) => entry.upserts));
    assert.deepEqual([...saved].sort(), [at('Added.txt'), at('Edit.txt')].sort());
    assert.deepEqual(store.writes.flatMap((entry) => entry.deletes), [at('Remove.txt')]);
    assert.equal(index.search({ query: '"after the edit"' }).length, 1);
    assert.equal(index.search({ query: '"brand new"' }).length, 1);
    assert.equal(store.files.has(at('Remove.txt')), false);
  });
});

test('file events update single songs and ignore access-time and attribute noise', async () => {
  await withLibrary({ 'One.txt': 'first', 'Two.txt': 'second' }, async ({ base, root, at }) => {
    const { index, store, events } = createIndex([root]);
    await index.hydrate(store);
    await sync(index, root);
    store.writes.length = 0;
    events.length = 0;

    // Reading a song or syncing it to the cloud reports a change without changing it.
    const before = await stat(at('One.txt'));
    await utimes(at('One.txt'), new Date(), before.mtime);
    const accessed = await stat(at('One.txt'));
    if (accessed.mtimeMs === before.mtimeMs) {
      assert.equal(await index.applyPaths([at('One.txt'), at('Missing.txt'), at('notes.tmp')]), false);
      assert.deepEqual(events, []);
      assert.deepEqual(store.writes, []);
    }

    await writeFile(at('Three.txt'), 'third song', 'utf8');
    await unlink(at('Two.txt'));
    assert.equal(await index.applyPaths([at('Three.txt'), at('Two.txt')]), true);
    assert.deepEqual(names(index.listFolder(root).items), ['One.txt', 'Three.txt']);
    assert.equal(index.search({ query: '"third song"' }).length, 1);

    // Moving a folder in or out arrives as one event for the folder itself.
    await mkdir(path.join(base, 'Incoming', 'Deep'), { recursive: true });
    await writeFile(path.join(base, 'Incoming', 'Four.txt'), 'four', 'utf8');
    await writeFile(path.join(base, 'Incoming', 'Deep', 'Five.txt'), 'five', 'utf8');
    await rename(path.join(base, 'Incoming'), at('Incoming'));
    await index.applyPaths([at('Incoming')]);
    assert.equal(index.size, 4);
    assert.deepEqual(names(index.listFolder(at('Incoming')).items), ['Deep', 'Four.txt']);

    await rename(at('Incoming'), path.join(base, 'Outgoing'));
    await index.applyPaths([at('Incoming')]);
    assert.equal(index.size, 2);
    assert.equal(index.listFolder(at('Incoming')), null);
  });
});

test('songs changed while a folder is being scanned are not undone by that scan', async () => {
  await withLibrary({ 'One.txt': 'first', 'Two.txt': 'second' }, async ({ root, at }) => {
    const { index, store } = createIndex([root]);
    await index.hydrate(store);
    await sync(index, root);

    const scan = await index.scan(root);
    await writeFile(at('Saved During Scan.txt'), 'new', 'utf8');
    await unlink(at('Two.txt'));
    await index.applyPaths([at('Saved During Scan.txt'), at('Two.txt')]);
    await sync(index, root, { scan });

    assert.deepEqual(names(index.listFolder(root).items), ['One.txt', 'Saved During Scan.txt']);
  });
});

test('a disconnected folder hides its songs and brings them back without reindexing', async () => {
  await withLibrary({ 'One.txt': 'first song' }, async ({ base, root }) => {
    const { index, store } = createIndex([root]);
    await index.hydrate(store);
    await sync(index, root);

    await rename(root, path.join(base, 'Unplugged'));
    await sync(index, root);
    assert.equal(index.isRootAvailable(root), false);
    assert.equal(index.size, 0);
    assert.deepEqual(index.search({ query: 'first' }), []);
    assert.equal(store.files.size, 1);

    await rename(path.join(base, 'Unplugged'), root);
    store.writes.length = 0;
    await sync(index, root);
    assert.equal(index.isRootAvailable(root), true);
    assert.equal(index.search({ query: '"first song"' }).length, 1);
    assert.deepEqual(store.writes, []);
  });
});

test('changing folders keeps the songs they share and drops the rest', async () => {
  await withLibrary({ 'Hymns/One.txt': 'first', 'Praise/Two.txt': 'second' }, async ({ root, at }) => {
    const { index, store } = createIndex([at('Hymns'), at('Praise')]);
    await index.hydrate(store);
    await sync(index, at('Hymns'));
    await sync(index, at('Praise'));

    // A parent folder takes over its children without losing what was already read.
    assert.deepEqual(index.setRoots([root]), [root]);
    assert.equal(index.size, 2);
    assert.equal(index.search({ query: 'first' })[0].relativePath, path.join('Hymns', 'One.txt'));

    index.setRoots([at('Praise')]);
    await index.flush();
    assert.equal(index.size, 1);
    assert.deepEqual([...store.files.keys()], [at('Praise', 'Two.txt')]);
  });
});

test('adding a folder reuses the scan that checked its size', async () => {
  await withLibrary({ 'One.txt': 'first' }, async ({ root }) => {
    const { index, store } = createIndex([root]);
    await index.hydrate(store);
    const scan = await index.scan(root);
    assert.equal(scan.error, null);
    assert.equal(scan.files.length, 1);
    await sync(index, root, { scan });
    assert.equal(index.size, 1);
  });
});
