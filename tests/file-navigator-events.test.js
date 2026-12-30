import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  addNavigatorPicks,
  collectNavigatorPickFiles,
  getFolderSelectionNotice,
  getNavigatorPathKey,
  isNavigatorPathWithin,
  mergeFileNavigatorStatus,
  openFileNavigator,
  saveWithFileNavigator,
  toggleNavigatorPick,
} from '../src/utils/fileNavigatorEvents.js';

test('native lyrics folder picker supports selecting a batch of directories', async () => {
  const source = await readFile(new URL('../main/ipc/fileNavigator.js', import.meta.url), 'utf8');
  assert.match(source, /properties:\s*\['openDirectory', 'multiSelections'\]/);
  assert.match(source, /addFileNavigatorRoots\(result\.filePaths\)/);
});

test('default Lyrics folder creation is exposed across every navigator empty state', async () => {
  const [ipcSource, engineSource, preloadSource, navigatorSource, saveSource, preferencesSource] = await Promise.all([
    readFile(new URL('../main/ipc/fileNavigator.js', import.meta.url), 'utf8'),
    readFile(new URL('../main/fileNavigator.js', import.meta.url), 'utf8'),
    readFile(new URL('../preload.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/FileNavigatorModal.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/FileSaveNavigatorModal.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/UserPreferencesModal/IndexedLyricsFoldersPreferencesPage.jsx', import.meta.url), 'utf8'),
  ]);

  assert.match(ipcSource, /file-navigator:create-lyrics-folder/);
  assert.match(engineSource, /const documentsPath = app\.getPath\('documents'\)/);
  assert.match(engineSource, /path\.join\(documentsPath, 'LyricDisplay'\)/);
  assert.match(engineSource, /path\.join\(appDocumentsPath, 'Lyrics'\)/);
  assert.match(engineSource, /ensureNavigatorDirectory\(lyricsFolderPath, 'The Lyrics folder'\)/);
  assert.match(preloadSource, /createLyricsFolder:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('file-navigator:create-lyrics-folder'\)/);
  for (const source of [navigatorSource, saveSource, preferencesSource]) {
    assert.match(source, /createLyricsFolder/);
    assert.match(source, /Create lyrics folder/);
    assert.match(source, /Creating folder/);
  }
});

test('multi-folder indexing feedback summarizes complete and partial selections', () => {
  assert.deepEqual(getFolderSelectionNotice({
    requestedCount: 3,
    addedCount: 3,
    skipped: [],
  }), {
    title: '3 folders indexed',
    message: 'The selected folders are ready to search.',
    variant: 'success',
  });

  assert.deepEqual(getFolderSelectionNotice({
    requestedCount: 3,
    addedCount: 2,
    skipped: [{ reason: 'Folder is already indexed.' }],
  }), {
    title: '2 indexed, 1 skipped',
    message: 'Folder is already indexed.',
    variant: 'warning',
  });
  assert.equal(getFolderSelectionNotice({ requestedCount: 1, addedCount: 1 }), null);
});

test('file navigator re-renders only for status updates that change something', () => {
  const status = { scanning: true, revision: 3, indexedFiles: 20 };
  assert.equal(mergeFileNavigatorStatus(status, { scanning: true, revision: 3 }), status);
  // Songs can change while a check is still running, and must show up right away.
  assert.deepEqual(mergeFileNavigatorStatus(status, { scanning: true, revision: 4, indexedFiles: 25 }), {
    scanning: true,
    revision: 4,
    indexedFiles: 25,
  });
});

test('checking folders in the background never locks the file navigator', async () => {
  const [navigatorSource, hostSource] = await Promise.all([
    readFile(new URL('../src/components/FileNavigatorModal.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../main/fileNavigator.js', import.meta.url), 'utf8'),
  ]);

  // The saved song list is requested before the navigator is first opened.
  assert.match(navigatorSource, /void loadState\(\{ prefetch: true \}\);\s*const unsubscribe = /);
  assert.doesNotMatch(navigatorSource, /navigatorBlocked|Preparing file navigator|Indexing lyric folders/);
  assert.doesNotMatch(navigatorSource, /disabled=\{[^}]*(?:indexing|scanning)/);
  assert.match(hostSource, /export async function browseFileNavigator[\s\S]*?index\.listFolder\(normalized\)/);
});

const song = (name, folder = 'C:\\Songs') => ({ kind: 'file', fileName: `${name}.txt`, filePath: `${folder}\\${name}.txt` });
const names = (picks) => picks.map((pick) => pick.fileName.replace('.txt', ''));

test('setlist picks are collected in order across folders and can be taken back', () => {
  const [first, second, third] = [song('A'), song('B', 'D:\\Other'), song('C')];
  let picks = [];
  for (const entry of [first, second, third]) picks = toggleNavigatorPick(picks, entry, 10);
  assert.deepEqual(names(picks), ['A', 'B', 'C']);

  // Picking the same song from another view, where its path may be spelled differently, takes it back.
  picks = toggleNavigatorPick(picks, { ...second, filePath: 'd:/other/b.txt' }, 10);
  assert.deepEqual(names(picks), ['A', 'C']);
});

test('setlist picks stop at the room left and skip folders, missing files, and repeats', () => {
  const picks = [song('A')];
  const range = [
    { kind: 'folder', fileName: 'Sub', filePath: 'C:\\Songs\\Sub' },
    song('A'),
    { ...song('Gone'), missing: true },
    song('B'),
    song('C'),
    song('D'),
  ];
  const result = addNavigatorPicks(picks, range, 3);
  assert.deepEqual(names(result), ['A', 'B', 'C']);
  assert.equal(addNavigatorPicks(picks, [song('A')], 3), picks);
  // A full selection stays as it is, and songs can still be taken back.
  assert.equal(toggleNavigatorPick(result, song('E'), 3), result);
  assert.deepEqual(names(toggleNavigatorPick(result, song('B'), 3)), ['A', 'C']);
});

test('setlist files are handed over in the order they were picked', () => {
  const computerFile = { name: 'B.txt', content: 'from the file dialog' };
  const picks = [song('A'), { ...song('B'), file: computerFile }, song('Moved'), song('C')];
  const opened = [
    { name: 'C.txt', requestedPath: 'C:\\Songs\\C.txt' },
    { name: 'A.txt', requestedPath: 'C:\\Songs\\A.txt' },
  ];
  assert.deepEqual(collectNavigatorPickFiles(picks, opened).map((file) => file.name), ['A.txt', 'B.txt', 'C.txt']);
  assert.equal(collectNavigatorPickFiles(picks, opened)[1], computerFile);
});

test('folder containment is not fooled by folders with similar names', () => {
  assert.equal(isNavigatorPathWithin('C:\\Songs\\Hymns\\A.txt', 'c:/songs'), true);
  assert.equal(isNavigatorPathWithin('C:\\Songs 2\\A.txt', 'C:\\Songs'), false);
  assert.equal(isNavigatorPathWithin('C:\\Songs', 'C:\\Songs'), true);
  // Paths are only case-insensitive on Windows.
  assert.notEqual(getNavigatorPathKey('/songs/A.txt'), getNavigatorPathKey('/songs/a.txt'));
});

test('clicking a song in the setlist navigator selects it without a second button', async () => {
  const [navigatorSource, detailSource] = await Promise.all([
    readFile(new URL('../src/components/FileNavigatorModal.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/FileNavigatorModal/NavigatorDetails.jsx', import.meta.url), 'utf8'),
  ]);
  assert.doesNotMatch(`${navigatorSource}${detailSource}`, /Select for setlist/);
  assert.match(detailSource, /export function SelectionTray/);
  assert.match(detailSource, /aria-label=\{`Remove \$\{/);
});

test('file navigator keyboard focus stays in the search box, and Enter still works on real buttons', async () => {
  const source = await readFile(new URL('../src/components/FileNavigatorModal.jsx', import.meta.url), 'utf8');

  assert.match(source, /event\.target\.closest\?\.\('button'\)/);
  assert.match(source, /activateEntry\(entries\[activeIndex\]/);
});

test('file navigator requests preserve destination and setlist selection limits', () => {
  const previousWindow = globalThis.window;
  let receivedEvent = null;
  globalThis.window = {
    electronAPI: { fileNavigator: { getState: () => {} } },
    dispatchEvent: (event) => {
      receivedEvent = event;
      return true;
    },
  };

  try {
    assert.equal(openFileNavigator({ destination: 'setlist', maxSelections: 7 }), true);
    assert.equal(receivedEvent?.type, 'lyricdisplay:open-file-navigator');
    assert.deepEqual(receivedEvent?.detail, { destination: 'setlist', maxSelections: 7 });
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test('save navigator requests resolve with the selected indexed destination', async () => {
  const previousWindow = globalThis.window;
  let receivedEvent = null;
  globalThis.window = {
    electronAPI: {
      fileNavigator: {
        getState: () => {},
        prepareSave: () => {},
      },
    },
    dispatchEvent: (event) => {
      receivedEvent = event;
      return true;
    },
  };

  try {
    const selectionPromise = saveWithFileNavigator({
      suggestedName: 'Amazing Grace',
      extension: 'txt',
      initialDirectory: '/songs',
      contentByExtension: { txt: 'Amazing grace' },
    });
    assert.equal(receivedEvent?.type, 'lyricdisplay:open-file-save-navigator');
    assert.equal(receivedEvent?.detail?.suggestedName, 'Amazing Grace');
    assert.equal(receivedEvent?.detail?.extension, 'txt');
    assert.equal(receivedEvent?.detail?.initialDirectory, '/songs');
    assert.deepEqual(receivedEvent?.detail?.contentByExtension, { txt: 'Amazing grace' });
    receivedEvent.detail.onComplete({ success: true, filePath: '/songs/Amazing Grace.txt' });
    assert.deepEqual(await selectionPromise, {
      success: true,
      filePath: '/songs/Amazing Grace.txt',
    });
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test('the song library is set up on first launch, always indexed, and the default home for new songs', async () => {
  const [engineSource, navigatorSource, preferencesSource, easyWorshipSource, presentationSource] = await Promise.all([
    readFile(new URL('../main/fileNavigator.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/FileNavigatorModal.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/UserPreferencesModal/IndexedLyricsFoldersPreferencesPage.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/EasyWorshipImportModal.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/PresentationImportModal.jsx', import.meta.url), 'utf8'),
  ]);

  // Indexed before anything else so the navigator knows where songs are without setup.
  assert.match(engineSource, /withRootMutationLock\(ensureSongLibraryRoot\)/);
  assert.match(engineSource, /path\.join\(app\.getPath\('documents'\), APP_NAME, 'Lyrics'\)/);
  assert.match(engineSource, /if \(isLibraryRoot\(rootPath\)\) \{\s*throw new Error/);
  assert.match(engineSource, /countUserRoots\(retainedRoots, libraryPath\) >= FILE_NAVIGATOR_LIMITS\.maxRoots/);
  for (const source of [navigatorSource, preferencesSource]) {
    assert.match(source, /root\.library/);
  }
  assert.match(easyWorshipSource, /LyricDisplay\$\{separator\}Lyrics\$\{separator\}Imported from EasyWorship/);
  assert.match(presentationSource, /LyricDisplay\$\{separator\}Lyrics\$\{separator\}Imported from Presentations/);
});
