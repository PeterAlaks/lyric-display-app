import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  LARGE_STATE_PAYLOAD_BYTES,
  PERIODIC_STATE_DIAGNOSTIC_SAMPLE_INTERVAL,
  describeStatePayload,
  isStatePayloadNoteworthy,
  shouldSamplePeriodicState,
} from '../server/realtime/stateDiagnostics.js';
import {
  applyRendererStorageMutation,
  reconcileRendererStorageSnapshot,
} from '../shared/rendererPersistentStorage.js';
import {
  createCoalescedPersistStorage,
  isLocalPassiveDisplayWindow,
} from '../src/utils/persistentStorage.js';

const lyricsStoreValue = (overrides = {}) => JSON.stringify({
  state: {
    hasSeenWelcome: true,
    timerControlSettings: { scheduleTitle: 'Sunday Service' },
    output1Settings: { fontSize: 72 },
    ...overrides,
  },
  version: 0,
});

// One storage shared by several windows, like same-origin localStorage.
const createSharedStorage = (entries = {}) => {
  const values = new Map(Object.entries(entries));
  const writes = [];
  return {
    writes,
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => {
      writes.push([key, String(value)]);
      values.set(key, String(value));
    },
    removeItem: (key) => values.delete(key),
  };
};

const createManualTimers = () => {
  const pending = new Map();
  const delays = [];
  let nextId = 0;
  return {
    delays,
    setTimeoutFn: (callback, delayMs) => {
      nextId += 1;
      pending.set(nextId, callback);
      delays.push(delayMs);
      return nextId;
    },
    clearTimeoutFn: (id) => pending.delete(id),
    runAll: () => {
      const callbacks = [...pending.values()];
      pending.clear();
      callbacks.forEach((callback) => callback());
    },
  };
};

const createWindowPersistStorage = (storage, timers, options = {}) => createCoalescedPersistStorage({
  getStorage: () => storage,
  setTimeoutFn: timers.setTimeoutFn,
  clearTimeoutFn: timers.clearTimeoutFn,
  flushOnPageHide: false,
  ...options,
});

test('persisted store writes coalesce bursts and skip updates that change nothing persisted', () => {
  const storage = createSharedStorage({ 'lyrics-store': lyricsStoreValue() });
  const timers = createManualTimers();
  const persist = createWindowPersistStorage(storage, timers);
  const hydrated = persist.getItem('lyrics-store');

  // zustand persist calls setItem after every set(), including no-op updates.
  for (let index = 0; index < 50; index += 1) {
    persist.setItem('lyrics-store', { state: { ...hydrated.state }, version: 0 });
  }
  timers.runAll();
  assert.equal(storage.writes.length, 0);

  for (let fontSize = 60; fontSize < 70; fontSize += 1) {
    persist.setItem('lyrics-store', {
      state: { ...hydrated.state, output1Settings: { fontSize } },
      version: 0,
    });
  }
  timers.runAll();
  assert.equal(storage.writes.length, 1);
  assert.equal(JSON.parse(storage.writes[0][1]).state.output1Settings.fontSize, 69);

  persist.setItem('lyrics-store', {
    state: { ...hydrated.state, output1Settings: { fontSize: 80 } },
    version: 0,
  });
  persist.flush();
  assert.equal(storage.writes.length, 2, 'flush writes pending state immediately for page hide');
  timers.runAll();
  assert.equal(storage.writes.length, 2);
});

test('persisted store writes are bounded by a maximum wait during continuous updates', () => {
  const storage = createSharedStorage({ 'lyrics-store': lyricsStoreValue() });
  const timers = createManualTimers();
  let now = 0;
  const persist = createWindowPersistStorage(storage, timers, {
    flushDelayMs: 400,
    maxWaitMs: 1000,
    now: () => now,
  });
  const { state } = persist.getItem('lyrics-store');

  persist.setItem('lyrics-store', { state: { ...state, hasSeenWelcome: false }, version: 0 });
  now = 900;
  persist.setItem('lyrics-store', { state: { ...state, hasSeenWelcome: true }, version: 0 });

  assert.deepEqual(timers.delays, [400, 100]);
});

test('a window persists only the keys it changed so it cannot overwrite newer state from another window', () => {
  const storage = createSharedStorage({ 'lyrics-store': lyricsStoreValue() });
  const timers = createManualTimers();
  const controlWindow = createWindowPersistStorage(storage, timers);
  const timerWindow = createWindowPersistStorage(storage, timers);
  const controlState = controlWindow.getItem('lyrics-store').state;
  const staleTimerState = timerWindow.getItem('lyrics-store').state;

  controlWindow.setItem('lyrics-store', { state: { ...controlState, lyrics: ['New song'] }, version: 0 });
  timers.runAll();

  timerWindow.setItem('lyrics-store', {
    state: { ...staleTimerState, timerControlSettings: { scheduleTitle: 'Evening Service' } },
    version: 0,
  });
  timers.runAll();

  const stored = JSON.parse(storage.getItem('lyrics-store')).state;
  assert.deepEqual(stored.lyrics, ['New song']);
  assert.equal(stored.timerControlSettings.scheduleTitle, 'Evening Service');
  assert.equal(stored.output1Settings.fontSize, 72);
});

test('local passive display windows read the persisted store but never write it', () => {
  const windowAt = (pathname, { hash = '', electron = true } = {}) => ({
    location: { pathname, hash },
    ...(electron ? { electronAPI: {} } : {}),
  });

  assert.equal(isLocalPassiveDisplayWindow(windowAt('/time')), true);
  assert.equal(isLocalPassiveDisplayWindow(windowAt('/stage')), true);
  assert.equal(isLocalPassiveDisplayWindow(windowAt('/', { hash: '#/output2?projection=1' })), true);
  assert.equal(isLocalPassiveDisplayWindow(windowAt('/lyric-video-export-frame', { electron: false })), true);
  assert.equal(isLocalPassiveDisplayWindow(windowAt('/')), false);
  assert.equal(isLocalPassiveDisplayWindow(windowAt('/timer-control')), false);
  // Browser sources on other machines keep their own storage as a first-paint cache.
  assert.equal(isLocalPassiveDisplayWindow(windowAt('/output1', { electron: false })), false);

  const storage = createSharedStorage({ 'lyrics-store': lyricsStoreValue() });
  const timers = createManualTimers();
  const persist = createWindowPersistStorage(storage, timers, { canWrite: () => false });
  const { state } = persist.getItem('lyrics-store');

  persist.setItem('lyrics-store', { state: { ...state, lyrics: ['Stale copy'] }, version: 0 });
  persist.flush();
  timers.runAll();
  assert.equal(storage.writes.length, 0);
});

test('Electron renderer state follows the app across production port origins', () => {
  const sourceEntries = [
    ['lyrics-store', lyricsStoreValue()],
    ['lyricdisplay_activeOutputTab', 'output2'],
  ];
  const initial = reconcileRendererStorageSnapshot({
    currentPort: 4000,
    legacyEntries: sourceEntries,
    storedSnapshot: null,
  });

  assert.equal(initial.success, true);
  assert.equal(initial.snapshot.lastPort, 4000);

  const targetOriginDefaults = [
    ['lyrics-store', lyricsStoreValue({
      hasSeenWelcome: false,
      timerControlSettings: { scheduleTitle: 'Timer Schedule' },
      output1Settings: { fontSize: 48 },
    })],
  ];
  const moved = reconcileRendererStorageSnapshot({
    currentPort: 7040,
    legacyEntries: targetOriginDefaults,
    storedSnapshot: initial.snapshot,
  });

  assert.equal(moved.success, true);
  assert.deepEqual(moved.snapshot.entries, sourceEntries);
  assert.equal(moved.snapshot.lastPort, 7040);
});

test('same-port browser storage can refresh the native snapshot without an empty origin erasing it', () => {
  const storedSnapshot = {
    version: 1,
    lastPort: 7040,
    entries: [['lyrics-store', lyricsStoreValue()]],
  };
  const newerEntries = [['lyrics-store', lyricsStoreValue({ selectedLine: 7 })]];

  const refreshed = reconcileRendererStorageSnapshot({
    currentPort: 7040,
    legacyEntries: newerEntries,
    storedSnapshot,
  });
  assert.deepEqual(refreshed.snapshot.entries, newerEntries);

  const recovered = reconcileRendererStorageSnapshot({
    currentPort: 7040,
    legacyEntries: [],
    storedSnapshot: refreshed.snapshot,
  });
  assert.deepEqual(recovered.snapshot.entries, newerEntries);
});

test('native renderer storage mutations are bounded and cannot corrupt the last valid snapshot', () => {
  const snapshot = {
    version: 1,
    lastPort: 4000,
    entries: [['lyrics-store', lyricsStoreValue()]],
  };
  const updated = applyRendererStorageMutation(snapshot, {
    type: 'set',
    key: 'lyricdisplay_activeOutputTab',
    value: 'stage',
  });
  assert.equal(updated.success, true);
  assert.deepEqual(updated.snapshot.entries.at(-1), ['lyricdisplay_activeOutputTab', 'stage']);

  const rejected = applyRendererStorageMutation(updated.snapshot, {
    type: 'set',
    key: '',
    value: 'invalid',
  });
  assert.equal(rejected.success, false);
  assert.equal(rejected.snapshot, null);
  assert.deepEqual(updated.snapshot.entries.at(-1), ['lyricdisplay_activeOutputTab', 'stage']);
});

test('Electron state persistence is wired through the native bridge instead of an origin-only store', () => {
  const mainStorageSource = fs.readFileSync(
    new URL('../main/rendererPersistentStorage.js', import.meta.url),
    'utf8',
  );
  const preloadSource = fs.readFileSync(new URL('../preload.js', import.meta.url), 'utf8');
  const lyricsStoreSource = fs.readFileSync(new URL('../src/context/LyricsStore.js', import.meta.url), 'utf8');
  const rendererStorageSource = fs.readFileSync(
    new URL('../src/utils/persistentStorage.js', import.meta.url),
    'utf8',
  );
  const preferencesIpcSource = fs.readFileSync(
    new URL('../main/ipc/preferences.js', import.meta.url),
    'utf8',
  );

  assert.match(mainStorageSource, /renderer-storage:initialize/);
  assert.match(mainStorageSource, /reconcileRendererStorageSnapshot/);
  assert.match(preloadSource, /persistentStorage:/);
  assert.match(preloadSource, /renderer-storage:initialize/);
  assert.match(lyricsStoreSource, /createCoalescedPersistStorage/);
  assert.match(lyricsStoreSource, /getPersistentStorage/);
  assert.match(lyricsStoreSource, /canWrite:\s*\(\)\s*=>\s*!isLocalPassiveDisplayWindow\(\)/);
  assert.match(rendererStorageSource, /window\.electronAPI\?\.persistentStorage/);
  assert.match(preferencesIpcSource, /prepareRendererPersistentStorageForPortChange/);
});

test('socket event hook subscribes only to stable store actions', () => {
  const source = fs.readFileSync(new URL('../src/hooks/useSocketEvents.js', import.meta.url), 'utf8');

  assert.doesNotMatch(source, /useLyricsStore\(\s*\)/);
  assert.match(source, /useLyricsStore\(\(state\) => state\.setLyrics\)/);
  assert.match(source, /useLyricsStore\(\(state\) => state\.updateOutputSettings\)/);
});

test('socket filename updates use the authoritative payload without the removed stale-state guard', () => {
  const source = fs.readFileSync(new URL('../src/hooks/useSocketEvents.js', import.meta.url), 'utf8');

  assert.doesNotMatch(source, /shouldIgnoreEmptyRemoteFileName/);
  assert.match(source, /if \(!isLyricsFileNamePayload\(fileName\)\)/);
  assert.match(source, /setLyricsFileName\(fileName\)/);
});

test('state diagnostics report controller snapshot size and composition', () => {
  const metrics = describeStatePayload(
    { type: 'desktop', purpose: 'control' },
    {
      lyrics: ['one', 'two'],
      setlistFiles: [{ id: '1' }],
      rawLyricsContent: 'one\ntwo',
      selectedLine: 0,
    },
    { buildMs: 1.25 }
  );

  assert.equal(metrics.clientType, 'desktop');
  assert.equal(metrics.purpose, 'control');
  assert.equal(metrics.lyrics, 2);
  assert.equal(metrics.setlistItems, 1);
  assert.equal(metrics.hasRawLyricsContent, true);
  assert.ok(metrics.approxBytes > 0);
  assert.equal(metrics.buildMs, 1.25);
  assert.equal(metrics.serializationError, null);
});

test('periodic diagnostics sample the first snapshot, bounded intervals, and slow builds', () => {
  assert.equal(shouldSamplePeriodicState(1, 0), true);
  assert.equal(shouldSamplePeriodicState(2, 0), false);
  assert.equal(shouldSamplePeriodicState(PERIODIC_STATE_DIAGNOSTIC_SAMPLE_INTERVAL, 0), true);
  assert.equal(shouldSamplePeriodicState(2, 20), true);
});

test('large or unserializable state snapshots are noteworthy without throwing', () => {
  const largeMetrics = describeStatePayload(
    { type: 'desktop' },
    { rawLyricsContent: 'x'.repeat(LARGE_STATE_PAYLOAD_BYTES) }
  );
  assert.equal(isStatePayloadNoteworthy(largeMetrics), true);

  const cyclic = {};
  cyclic.self = cyclic;
  const cyclicMetrics = describeStatePayload({ type: 'desktop' }, cyclic);
  assert.equal(cyclicMetrics.approxBytes, -1);
  assert.match(cyclicMetrics.serializationError, /circular|cyclic/i);
  assert.equal(isStatePayloadNoteworthy(cyclicMetrics), true);
});
