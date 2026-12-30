import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createGroupingPlan } from '../shared/lyricsParsing/groupingPlan.js';
import { stageTemplates } from '../src/utils/outputTemplates.js';
import {
  createDefaultOutputSettings,
  createOutputSlice,
  partializeOutputState,
  rehydrateOutputState,
} from '../src/context/lyricsStore/outputSlice.js';
import {
  defaultStageSettings,
  getStageScaleFactor,
  normalizeStageSettings,
  resolveStageLyricsFit,
  resolveStageWheelStarts,
  hasSelectedStageLyricLine,
  shouldClearStageIdleScreen,
} from '../src/context/lyricsStore/stageSlice.js';
import { registerConnectionHandlers } from '../server/realtime/handlers/connectionHandlers.js';
import { registerLyricsHandlers } from '../server/realtime/handlers/lyricsHandlers.js';
import { registerOutputHandlers } from '../server/realtime/handlers/outputHandlers.js';
import { registerSetlistHandlers } from '../server/realtime/handlers/setlistHandlers.js';
import {
  getLyricsParsingConfig,
  setLyricsParsingConfig,
} from '../server/realtime/lyricsParsingConfig.js';
import {
  applySessionSnapshot,
  createSessionSnapshot,
  sanitizePersistedStageTimerState,
} from '../server/realtime/sessionPersistence.js';
import { buildCurrentState, buildPeriodicState, state } from '../server/realtime/state.js';
import {
  emitIndividualOutputEvent,
  emitLyricsLoad,
  emitSetlistUpdate,
  emitStageMessagesUpdate,
  emitStageTimerUpdate,
  setCcliLicenseNumber,
} from '../server/realtime/broadcast.js';
import { findActiveSetlistIndex, getAdjacentSetlistItem } from '../shared/setlistNavigation.js';
import { getSocketConnectionScope } from '../server/realtime/utils.js';
import {
  OUTPUT_METRICS_RELAY_INTERVAL_MS,
  OUTPUT_PRESENCE_STALE_MS,
  cancelPendingOutputPresenceRelays,
  pruneStaleOutputPresence,
  refreshOutputPresenceInstance,
} from '../server/realtime/outputPresence.js';

function createSocketHarness() {
  const handlers = new Map();
  const socketEvents = [];
  const ioEvents = [];

  const socket = {
    id: 'socket-test',
    on(eventName, handler) {
      handlers.set(eventName, handler);
    },
    emit(eventName, payload) {
      socketEvents.push({ eventName, payload });
    },
  };

  const io = {
    emit(eventName, payload) {
      ioEvents.push({ eventName, payload });
    },
  };

  return { handlers, io, ioEvents, socket, socketEvents };
}

function createTrackedClient(socketId, { type, purpose = type, permissions = ['lyrics:read'] }) {
  const events = [];
  const socket = {
    id: socketId,
    connected: true,
    emit(eventName, payload) {
      events.push({ eventName, payload });
    },
  };

  state.connectedClients.set(socketId, {
    type,
    purpose,
    socket,
    permissions,
    deviceId: `${socketId}-device`,
    sessionId: `${socketId}-session`,
    connectedAt: Date.now(),
  });

  return { socket, events };
}

function createOutputStore() {
  let currentState;
  const get = () => currentState;
  const set = (update) => {
    const next = typeof update === 'function' ? update(currentState) : update;
    if (!next || next === currentState) return;
    currentState = { ...currentState, ...next };
  };

  currentState = createOutputSlice(set, get, (settings) => settings);
  return {
    getState: () => currentState,
  };
}

test('setlistLoad emits parsed LRC lyrics, timestamps, sections, and editable raw content', () => {
  const previousConnectedClients = state.connectedClients;
  const previousSetlist = state.setlistFiles;
  const previousLyrics = state.currentLyrics;
  const previousTimestamps = state.currentLyricsTimestamps;
  const previousEnhancedTimestamps = state.currentLyricsEnhancedTimestamps;
  const previousFileName = state.currentLyricsFileName;
  const previousRawLyricsContent = state.currentRawLyricsContent;
  const previousLyricsSource = state.currentLyricsSource;
  const previousSongMetadata = state.currentSongMetadata;
  const previousSections = state.currentLyricsSections;
  const previousLineToSection = state.currentLineToSection;

  state.connectedClients = new Map();
  state.setlistFiles = [{
    id: 'setlist_lrc',
    displayName: 'Service Song',
    originalName: 'Service Song.lrc',
    fileType: 'lrc',
    content: [
      '[00:05.00][Verse 1]',
      '[00:10.00]First line',
      '[00:20.00]Second line',
    ].join('\n'),
    metadata: { source: 'test' },
  }];

  try {
    const { handlers, io, ioEvents, socket } = createSocketHarness();
    registerSetlistHandlers({
      io,
      socket,
      hasPermission: (_socket, permission) => permission === 'lyrics:write',
      clientType: 'desktop',
      deviceId: 'device-test',
      sessionId: 'session-test',
    });

    handlers.get('setlistLoad')?.('setlist_lrc');

    assert.deepEqual(state.currentLyrics, ['[Verse 1]', 'First line', 'Second line']);
    assert.deepEqual(state.currentLyricsTimestamps, [500, 1000, 2000]);
    assert.deepEqual(state.currentLyricsEnhancedTimestamps, [[], [], []]);
    assert.equal(state.currentLyricsFileName, 'Service Song');
    assert.equal(state.currentRawLyricsContent, state.setlistFiles[0].content);
    assert.deepEqual(state.currentLyricsSource, {
      content: state.setlistFiles[0].content,
      fileType: 'lrc',
      filePath: null,
      fileName: 'Service Song.lrc',
      setlistItemId: 'setlist_lrc',
    });
    assert.equal(state.currentSongMetadata.title, 'Service Song');
    assert.equal(state.currentSongMetadata.source, 'test');

    assert.deepEqual(ioEvents
      .map((event) => event.eventName)
      .filter((eventName) => eventName !== 'actionLogUpdate'), [
      'lyricsLoad',
      'lyricsTimestampsUpdate',
      'lyricsSectionsUpdate',
      'setlistLoadSuccess',
    ]);

    const success = ioEvents.find((event) => event.eventName === 'setlistLoadSuccess')?.payload;
    const load = ioEvents.find((event) => event.eventName === 'lyricsLoad')?.payload;
    assert.equal(load.fileName, 'Service Song');
    assert.equal(load.rawLyricsContent, state.setlistFiles[0].content);
    assert.deepEqual(load.lyricsTimestamps, [500, 1000, 2000]);
    assert.deepEqual(load.lyricsEnhancedTimestamps, [[], [], []]);
    assert.equal(load.lyricsSource.fileName, 'Service Song.lrc');
    assert.equal(load.songMetadata.title, 'Service Song');
    assert.equal(success.fileName, 'Service Song');
    assert.equal(success.rawContent, state.setlistFiles[0].content);
    assert.equal(success.linesCount, 3);
    assert.equal(success.metadata.source, 'test');
    assert.ok(Array.isArray(success.metadata.sections));
  } finally {
    state.connectedClients = previousConnectedClients;
    state.setlistFiles = previousSetlist;
    state.currentLyrics = previousLyrics;
    state.currentLyricsTimestamps = previousTimestamps;
    state.currentLyricsEnhancedTimestamps = previousEnhancedTimestamps;
    state.currentLyricsFileName = previousFileName;
    state.currentRawLyricsContent = previousRawLyricsContent;
    state.currentLyricsSource = previousLyricsSource;
    state.currentSongMetadata = previousSongMetadata;
    state.currentLyricsSections = previousSections;
    state.currentLineToSection = previousLineToSection;
  }
});

test('setlistLoad applies the desktop line-length preference instead of the server default', () => {
  const previousConfig = getLyricsParsingConfig();
  const previousState = {
    connectedClients: state.connectedClients,
    setlistFiles: state.setlistFiles,
    currentLyrics: state.currentLyrics,
    currentLyricsTimestamps: state.currentLyricsTimestamps,
    currentLyricsEnhancedTimestamps: state.currentLyricsEnhancedTimestamps,
    currentLyricsFileName: state.currentLyricsFileName,
    currentRawLyricsContent: state.currentRawLyricsContent,
    currentLyricsSource: state.currentLyricsSource,
    currentSongMetadata: state.currentSongMetadata,
    currentSelectedLine: state.currentSelectedLine,
    currentLyricsSections: state.currentLyricsSections,
    currentLineToSection: state.currentLineToSection,
  };

  const content = [
    'CCLI SONG #426298 CCLI LICENSE #1259902',
    '',
    '© 1990 MERCY / VINEYARD PUBLISHING; VINEYARD SONGS CANADA',
    '',
    'CHORUS',
    '',
    "REFINER'S FIRE MY HEART'S ONE DESIRE",
    'IS TO BE HOLY SET APART FOR YOU LORD',
    '',
    'I CHOOSE TO BE HOLY SET APART FOR YOU MY MASTER',
    '',
    'READY TO DO YOUR WILL',
  ].join('\n');

  state.connectedClients = new Map();
  state.setlistFiles = [{
    id: 'setlist_refiners_fire',
    displayName: "Refiner's Fire",
    originalName: "Refiner's Fire.txt",
    fileType: 'txt',
    content,
    metadata: null,
  }];
  setLyricsParsingConfig({
    enableSplitting: false,
    normalGroupConfig: {
      ENABLED: true,
      MAX_LINE_LENGTH: 60,
      MAX_LINES_PER_GROUP: 2,
      CROSS_BLANK_LINE_GROUPING: true,
    },
    enableTranslationGrouping: true,
    structureTagsConfig: { MODE: 'isolate' },
  });

  try {
    assert.equal(
      buildCurrentState({ type: 'mobile', purpose: 'control' }).lyricsParsingOptions.groupingConfig.maxLineLength,
      60
    );
    assert.equal(
      buildCurrentState({ type: 'mobile', purpose: 'control' }).lyricsParsingOptions.groupingConfig.maxLinesPerGroup,
      2
    );
    assert.equal(
      buildCurrentState({ type: 'mobile', purpose: 'control' }).lyricsParsingOptions.enableSplitting,
      false
    );

    const { handlers, io, socket } = createSocketHarness();
    registerSetlistHandlers({
      io,
      socket,
      hasPermission: (_socket, permission) => permission === 'lyrics:write',
      clientType: 'desktop',
      deviceId: 'device-test',
      sessionId: 'session-test',
    });

    handlers.get('setlistLoad')?.('setlist_refiners_fire');

    assert.equal(state.currentLyrics.length, 4);
    assert.deepEqual(state.currentLyrics[0].lines, [
      'CCLI SONG #426298 CCLI LICENSE #1259902',
      '© 1990 MERCY / VINEYARD PUBLISHING; VINEYARD SONGS CANADA',
    ]);
    assert.equal(state.currentLyrics[1], 'CHORUS');
    assert.deepEqual(state.currentLyrics[2].lines, [
      "REFINER'S FIRE MY HEART'S ONE DESIRE",
      'IS TO BE HOLY SET APART FOR YOU LORD',
    ]);
    assert.deepEqual(state.currentLyrics[3].lines, [
      'I CHOOSE TO BE HOLY SET APART FOR YOU MY MASTER',
      'READY TO DO YOUR WILL',
    ]);
  } finally {
    setLyricsParsingConfig(previousConfig);
    Object.assign(state, previousState);
  }
});

test('lyricsLoad fanout sends render-only payloads to displays and skips timer clients', () => {
  const previousConnectedClients = state.connectedClients;
  const previousLyrics = state.currentLyrics;
  const previousTimestamps = state.currentLyricsTimestamps;
  const previousFileName = state.currentLyricsFileName;
  const previousRawLyricsContent = state.currentRawLyricsContent;
  const previousLyricsSource = state.currentLyricsSource;
  const previousSongMetadata = state.currentSongMetadata;
  const previousSections = state.currentLyricsSections;
  const previousLineToSection = state.currentLineToSection;

  state.connectedClients = new Map();
  const desktop = createTrackedClient('socket-desktop', { type: 'desktop', purpose: 'control', permissions: ['admin:full'] });
  const output = createTrackedClient('socket-output', { type: 'output1', purpose: 'output1' });
  const stage = createTrackedClient('socket-stage', { type: 'stage', purpose: 'stage-display' });
  const timerControl = createTrackedClient('socket-timer', { type: 'desktop', purpose: 'timer-control' });
  const timeDisplay = createTrackedClient('socket-time', { type: 'stage', purpose: 'time-display' });

  try {
    const { handlers, io, ioEvents, socket } = createSocketHarness();
    registerLyricsHandlers({
      io,
      socket,
      hasPermission: (_socket, permission) => permission === 'lyrics:write',
      clientType: 'desktop',
      deviceId: 'device-test',
      sessionId: 'session-test',
    });

    handlers.get('lyricsLoad')?.({
      lyrics: ['First line', 'Second line'],
      fileName: 'Service Song',
      rawLyricsContent: 'Raw source that displays should not receive',
      lyricsSource: { content: 'Raw source that displays should not receive', fileType: 'txt', fileName: 'Service Song.txt' },
      songMetadata: {
        title: 'Service Song',
        artists: ['Artist'],
        copyright: '© 2024 Example Music',
        ccliSongNumber: '1234567',
        filePath: 'C:/Users/operator/Private/Service Song.txt',
      },
      lyricsTimestamps: [1000, 2000],
      sections: [{ id: 'verse-1', label: 'Verse 1', startIndex: 0 }],
      lineToSection: { 0: 'verse-1' },
    });

    assert.equal(ioEvents.some((event) => event.eventName === 'lyricsLoad'), false);

    const desktopLoad = desktop.events.find((event) => event.eventName === 'lyricsLoad')?.payload;
    assert.equal(desktopLoad.rawLyricsContent, 'Raw source that displays should not receive');
    assert.equal(desktopLoad.lyricsSource.fileName, 'Service Song.txt');
    assert.equal(desktopLoad.songMetadata.title, 'Service Song');

    const outputLoad = output.events.find((event) => event.eventName === 'lyricsLoad')?.payload;
    assert.deepEqual(outputLoad.lyrics, ['First line', 'Second line']);
    const expectedSongCredits = {
      title: 'Service Song',
      artists: ['Artist'],
      copyright: '© 2024 Example Music',
      administrator: '',
      ccliSongNumber: '1234567',
      ccliLicenseNumber: '',
    };
    assert.deepEqual(outputLoad, {
      lyrics: ['First line', 'Second line'],
      fileName: 'Service Song',
      songCredits: expectedSongCredits,
      setlistItemId: null,
    });
    assert.equal(JSON.stringify(outputLoad).includes('Private'), false);
    assert.equal(Object.hasOwn(outputLoad, 'rawLyricsContent'), false);
    assert.equal(Object.hasOwn(outputLoad, 'lyricsSource'), false);
    assert.equal(Object.hasOwn(outputLoad, 'songMetadata'), false);

    const stageLoad = stage.events.find((event) => event.eventName === 'lyricsLoad')?.payload;
    assert.deepEqual(stageLoad, {
      lyrics: ['First line', 'Second line'],
      fileName: 'Service Song',
      songCredits: expectedSongCredits,
      setlistItemId: null,
    });

    assert.equal(timerControl.events.some((event) => event.eventName === 'lyricsLoad'), false);
    assert.equal(timeDisplay.events.some((event) => event.eventName === 'lyricsLoad'), false);
    assert.equal(timerControl.events.some((event) => event.eventName === 'lyricsSectionsUpdate'), false);
    assert.equal(timeDisplay.events.some((event) => event.eventName === 'lyricsSectionsUpdate'), false);
    assert.equal(output.events.some((event) => event.eventName === 'lyricsTimestampsUpdate'), false);
    assert.equal(output.events.some((event) => event.eventName === 'lyricsSectionsUpdate'), false);
    assert.equal(stage.events.some((event) => event.eventName === 'lyricsTimestampsUpdate'), false);
    assert.equal(stage.events.some((event) => event.eventName === 'lyricsSectionsUpdate'), false);
  } finally {
    state.connectedClients = previousConnectedClients;
    state.currentLyrics = previousLyrics;
    state.currentLyricsTimestamps = previousTimestamps;
    state.currentLyricsFileName = previousFileName;
    state.currentRawLyricsContent = previousRawLyricsContent;
    state.currentLyricsSource = previousLyricsSource;
    state.currentSongMetadata = previousSongMetadata;
    state.currentLyricsSections = previousSections;
    state.currentLineToSection = previousLineToSection;
  }
});

test('splitNormalGroup preserves aligned line and enhanced timestamps', () => {
  const previousConnectedClients = state.connectedClients;
  const previousLyrics = state.currentLyrics;
  const previousTimestamps = state.currentLyricsTimestamps;
  const previousEnhancedTimestamps = state.currentLyricsEnhancedTimestamps;
  const previousFileName = state.currentLyricsFileName;
  const previousRawLyricsContent = state.currentRawLyricsContent;
  const previousLyricsSource = state.currentLyricsSource;
  const previousSongMetadata = state.currentSongMetadata;
  const previousSections = state.currentLyricsSections;
  const previousLineToSection = state.currentLineToSection;

  state.connectedClients = new Map();
  state.currentLyrics = [
    {
      type: 'normal-group',
      id: 'group_1',
      lines: ['Hello world', 'Next line'],
      line1: 'Hello world',
      line2: 'Next line',
      displayText: 'Hello world\nNext line',
      searchText: 'Hello world Next line',
    },
    'Final line',
  ];
  state.currentLyricsTimestamps = [100, 300];
  state.currentLyricsEnhancedTimestamps = [
    [[{ time: 100, text: 'Hello' }], [{ time: 150, text: 'Next' }]],
    [{ time: 300, text: 'Final' }],
  ];
  state.currentLyricsFileName = 'Enhanced Song';
  state.currentRawLyricsContent = '';
  state.currentLyricsSource = null;
  state.currentSongMetadata = null;
  state.currentLyricsSections = [];
  state.currentLineToSection = {};

  try {
    const { handlers, ioEvents, socketEvents, socket } = createSocketHarness();
    registerLyricsHandlers({
      io: { emit(eventName, payload) { ioEvents.push({ eventName, payload }); } },
      socket,
      hasPermission: (_socket, permission) => permission === 'output:control',
      clientType: 'desktop',
      deviceId: 'device-test',
      sessionId: 'session-test',
    });

    handlers.get('splitNormalGroup')?.({ index: 0 });

    assert.deepEqual(state.currentLyrics, ['Hello world', 'Next line', 'Final line']);
    assert.deepEqual(state.currentLyricsTimestamps, [100, 100, 300]);
    assert.deepEqual(state.currentLyricsEnhancedTimestamps, [
      [{ time: 100, text: 'Hello' }],
      [{ time: 150, text: 'Next' }],
      [{ time: 300, text: 'Final' }],
    ]);

    const load = ioEvents.find((event) => event.eventName === 'lyricsLoad')?.payload;
    assert.deepEqual(load.lyricsTimestamps, [100, 100, 300]);
    assert.deepEqual(load.lyricsEnhancedTimestamps, state.currentLyricsEnhancedTimestamps);
    assert.deepEqual(socketEvents.at(-1), { eventName: 'lyricsSplitSuccess', payload: { index: 0 } });
  } finally {
    state.connectedClients = previousConnectedClients;
    state.currentLyrics = previousLyrics;
    state.currentLyricsTimestamps = previousTimestamps;
    state.currentLyricsEnhancedTimestamps = previousEnhancedTimestamps;
    state.currentLyricsFileName = previousFileName;
    state.currentRawLyricsContent = previousRawLyricsContent;
    state.currentLyricsSource = previousLyricsSource;
    state.currentSongMetadata = previousSongMetadata;
    state.currentLyricsSections = previousSections;
    state.currentLineToSection = previousLineToSection;
  }
});

test('setlistLoad fanout keeps raw load success on controllers only', () => {
  const previousConnectedClients = state.connectedClients;
  const previousSetlist = state.setlistFiles;
  const previousLyrics = state.currentLyrics;
  const previousTimestamps = state.currentLyricsTimestamps;
  const previousFileName = state.currentLyricsFileName;
  const previousRawLyricsContent = state.currentRawLyricsContent;
  const previousLyricsSource = state.currentLyricsSource;
  const previousSongMetadata = state.currentSongMetadata;
  const previousSections = state.currentLyricsSections;
  const previousLineToSection = state.currentLineToSection;

  state.connectedClients = new Map();
  const desktop = createTrackedClient('socket-desktop', { type: 'desktop', purpose: 'control', permissions: ['admin:full'] });
  const output = createTrackedClient('socket-output', { type: 'output1', purpose: 'output1' });
  const stage = createTrackedClient('socket-stage', { type: 'stage', purpose: 'stage-display' });
  const timerControl = createTrackedClient('socket-timer', { type: 'desktop', purpose: 'timer-control' });
  state.setlistFiles = [{
    id: 'setlist_txt',
    displayName: 'Plain Song',
    originalName: 'Plain Song.txt',
    fileType: 'txt',
    content: 'First line\nSecond line',
    metadata: { source: 'test' },
  }];

  try {
    const { handlers, io, ioEvents, socket } = createSocketHarness();
    registerSetlistHandlers({
      io,
      socket,
      hasPermission: (_socket, permission) => permission === 'lyrics:write',
      clientType: 'desktop',
      deviceId: 'device-test',
      sessionId: 'session-test',
    });

    handlers.get('setlistLoad')?.('setlist_txt');

    assert.equal(ioEvents.some((event) => event.eventName === 'lyricsLoad'), false);
    assert.equal(ioEvents.some((event) => event.eventName === 'setlistLoadSuccess'), false);

    assert.equal(desktop.events.find((event) => event.eventName === 'setlistLoadSuccess')?.payload.rawContent, 'First line\nSecond line');
    assert.equal(output.events.some((event) => event.eventName === 'setlistLoadSuccess'), false);
    assert.equal(stage.events.some((event) => event.eventName === 'setlistLoadSuccess'), false);
    assert.equal(timerControl.events.some((event) => event.eventName === 'setlistLoadSuccess'), false);

    const outputLoad = output.events.find((event) => event.eventName === 'lyricsLoad')?.payload;
    assert.equal(outputLoad.lyrics.length, 1);
    assert.equal(outputLoad.lyrics[0].displayText, 'First line\nSecond line');
    assert.equal(Object.hasOwn(outputLoad, 'lyricsTimestamps'), false);
    assert.equal(Object.hasOwn(outputLoad, 'sections'), false);
    assert.equal(Object.hasOwn(outputLoad, 'rawLyricsContent'), false);
    assert.equal(Object.hasOwn(outputLoad, 'lyricsSource'), false);
    assert.equal(Object.hasOwn(outputLoad, 'songMetadata'), false);
    const stageLoad = stage.events.find((event) => event.eventName === 'lyricsLoad')?.payload;
    assert.equal(stageLoad.lyrics.length, 1);
    assert.equal(Object.hasOwn(stageLoad, 'lyricsTimestamps'), false);
    assert.equal(Object.hasOwn(stageLoad, 'sections'), false);
    assert.equal(stage.events.some((event) => event.eventName === 'lyricsTimestampsUpdate'), false);
    assert.equal(stage.events.some((event) => event.eventName === 'lyricsSectionsUpdate'), false);
    assert.equal(timerControl.events.some((event) => event.eventName === 'lyricsLoad'), false);
  } finally {
    state.connectedClients = previousConnectedClients;
    state.setlistFiles = previousSetlist;
    state.currentLyrics = previousLyrics;
    state.currentLyricsTimestamps = previousTimestamps;
    state.currentLyricsFileName = previousFileName;
    state.currentRawLyricsContent = previousRawLyricsContent;
    state.currentLyricsSource = previousLyricsSource;
    state.currentSongMetadata = previousSongMetadata;
    state.currentLyricsSections = previousSections;
    state.currentLineToSection = previousLineToSection;
  }
});

test('setlistUpdate fanout sends full setlist to controllers and names only to stage displays', () => {
  const previousConnectedClients = state.connectedClients;
  const previousSetlist = state.setlistFiles;

  state.connectedClients = new Map();
  state.setlistFiles = [];
  const desktop = createTrackedClient('socket-desktop', { type: 'desktop', purpose: 'control', permissions: ['admin:full'] });
  const stage = createTrackedClient('socket-stage', { type: 'stage', purpose: 'stage-display' });
  const output = createTrackedClient('socket-output', { type: 'output1', purpose: 'output1' });
  const timerControl = createTrackedClient('socket-timer', { type: 'desktop', purpose: 'timer-control' });

  try {
    const { handlers, ioEvents, socket } = createSocketHarness();
    registerSetlistHandlers({
      io: { emit(eventName, payload) { ioEvents.push({ eventName, payload }); } },
      socket,
      hasPermission: (_socket, permission) => permission === 'setlist:write',
      clientType: 'desktop',
      deviceId: 'device-test',
      sessionId: 'session-test',
    });

    handlers.get('setlistAdd')?.([{
      name: 'Service Song.txt',
      content: 'First line\nSecond line',
      metadata: { source: 'test' },
      lastModified: 123,
    }]);

    assert.equal(ioEvents.some((event) => event.eventName === 'setlistUpdate'), false);

    const desktopUpdate = desktop.events.find((event) => event.eventName === 'setlistUpdate')?.payload;
    assert.equal(desktopUpdate.length, 1);
    assert.equal(desktopUpdate[0].content, 'First line\nSecond line');
    assert.equal(desktopUpdate[0].metadata.source, 'test');

    const stageUpdate = stage.events.find((event) => event.eventName === 'setlistUpdate')?.payload;
    assert.deepEqual(stageUpdate, [{
      id: desktopUpdate[0].id,
      displayName: 'Service Song',
      originalName: 'Service Song.txt',
    }]);
    assert.equal(Object.hasOwn(stageUpdate[0], 'content'), false);
    assert.equal(Object.hasOwn(stageUpdate[0], 'metadata'), false);

    assert.equal(output.events.some((event) => event.eventName === 'setlistUpdate'), false);
    assert.equal(timerControl.events.some((event) => event.eventName === 'setlistUpdate'), false);
  } finally {
    state.connectedClients = previousConnectedClients;
    state.setlistFiles = previousSetlist;
  }
});

test('setlistItemUpdate refreshes the stored song in place and subsequent loads use edited content', () => {
  const previousConnectedClients = state.connectedClients;
  const previousSetlist = state.setlistFiles;
  const previousLyrics = state.currentLyrics;
  const previousLyricsSource = state.currentLyricsSource;
  const previousRawLyricsContent = state.currentRawLyricsContent;
  const previousTimestamps = state.currentLyricsTimestamps;
  const previousEnhancedTimestamps = state.currentLyricsEnhancedTimestamps;
  const previousFileName = state.currentLyricsFileName;
  const previousSongMetadata = state.currentSongMetadata;
  const previousSelectedLine = state.currentSelectedLine;
  const previousSections = state.currentLyricsSections;
  const previousLineToSection = state.currentLineToSection;

  state.connectedClients = new Map();
  state.setlistFiles = [{
    id: 'setlist_edit_target',
    displayName: 'Editable Song',
    originalName: 'Editable Song.txt',
    fileType: 'txt',
    content: 'Old first line\nOld second line',
    lastModified: 100,
    addedAt: 50,
    metadata: { filePath: 'C:\\Lyrics\\Editable Song.txt', source: 'test' },
    addedBy: { clientType: 'desktop', deviceId: 'device-test', sessionId: 'session-test' },
  }];
  const desktop = createTrackedClient('socket-desktop-update', { type: 'desktop', purpose: 'control', permissions: ['admin:full'] });

  try {
    const { handlers, io, socket } = createSocketHarness();
    registerSetlistHandlers({
      io,
      socket,
      hasPermission: (_socket, permission) => permission === 'setlist:write' || permission === 'admin:full' || permission === 'lyrics:write',
      clientType: 'desktop',
      deviceId: 'device-test',
      sessionId: 'session-test',
    });

    let updateResult = null;
    handlers.get('setlistItemUpdate')?.({
      fileId: 'setlist_edit_target',
      file: {
        name: 'Editable Song.txt',
        content: 'Edited first line\n\nEdited second line',
        fileType: 'txt',
        lastModified: 200,
        metadata: {
          filePath: 'C:\\Lyrics\\Editable Song.txt',
          source: 'test',
          groupingPlan: createGroupingPlan(['Edited first line', 'Edited second line']),
        },
      },
    }, (result) => {
      updateResult = result;
    });

    assert.equal(updateResult.success, true);
    assert.equal(state.setlistFiles[0].id, 'setlist_edit_target');
    assert.equal(state.setlistFiles[0].addedAt, 50);
    assert.equal(state.setlistFiles[0].content.includes('Edited first line'), true);
    assert.equal(desktop.events.some((event) => event.eventName === 'setlistUpdate'), true);

    handlers.get('setlistLoad')?.('setlist_edit_target');

    assert.deepEqual(state.currentLyrics, ['Edited first line', 'Edited second line']);
    assert.equal(state.currentRawLyricsContent, state.setlistFiles[0].content);
    assert.equal(state.currentLyricsSource.setlistItemId, 'setlist_edit_target');
  } finally {
    state.connectedClients = previousConnectedClients;
    state.setlistFiles = previousSetlist;
    state.currentLyrics = previousLyrics;
    state.currentLyricsSource = previousLyricsSource;
    state.currentRawLyricsContent = previousRawLyricsContent;
    state.currentLyricsTimestamps = previousTimestamps;
    state.currentLyricsEnhancedTimestamps = previousEnhancedTimestamps;
    state.currentLyricsFileName = previousFileName;
    state.currentSongMetadata = previousSongMetadata;
    state.currentSelectedLine = previousSelectedLine;
    state.currentLyricsSections = previousSections;
    state.currentLineToSection = previousLineToSection;
  }
});

test('setlistItemUpdate rejects updates from a different non-admin session without mutation', () => {
  const previousConnectedClients = state.connectedClients;
  const previousSetlist = state.setlistFiles;
  const previousLiveSafety = state.liveSafety;

  state.connectedClients = new Map();
  state.liveSafety = { enabled: false, updatedAt: null, updatedBy: null };
  state.setlistFiles = [{
    id: 'owned-song',
    displayName: 'Owned Song',
    originalName: 'Owned Song.txt',
    fileType: 'txt',
    content: 'Original content',
    metadata: null,
    addedBy: { clientType: 'desktop', deviceId: 'owner-device', sessionId: 'owner-session' },
  }];

  try {
    const { handlers, io, socket, socketEvents } = createSocketHarness();
    registerSetlistHandlers({
      io,
      socket,
      hasPermission: (_socket, permission) => permission === 'setlist:write',
      clientType: 'web',
      deviceId: 'other-device',
      sessionId: 'other-session',
    });

    let result = null;
    handlers.get('setlistItemUpdate')?.({
      fileId: 'owned-song',
      file: { name: 'Owned Song.txt', content: 'Unauthorized edit', fileType: 'txt' },
    }, (payload) => {
      result = payload;
    });

    assert.equal(result.success, false);
    assert.match(result.error, /only update files you added/i);
    assert.equal(state.setlistFiles[0].content, 'Original content');
    assert.equal(socketEvents.some((event) => event.eventName === 'permissionError'), true);
  } finally {
    state.connectedClients = previousConnectedClients;
    state.setlistFiles = previousSetlist;
    state.liveSafety = previousLiveSafety;
  }
});

test('setlist replacement validates the complete batch before mutating live state', () => {
  const previousConnectedClients = state.connectedClients;
  const previousSetlist = state.setlistFiles;
  const previousLiveSafety = state.liveSafety;

  state.connectedClients = new Map();
  state.setlistFiles = [{
    id: 'existing-song',
    displayName: 'Existing Song',
    originalName: 'Existing Song.txt',
    content: 'Keep this lyric unless replacement succeeds',
    fileType: 'txt',
  }];
  state.liveSafety = { enabled: false, updatedAt: null, updatedBy: null };

  try {
    const { handlers, io, ioEvents, socket } = createSocketHarness();
    registerSetlistHandlers({
      io,
      socket,
      hasPermission: (_socket, permission) => permission === 'setlist:write' || permission === 'setlist:delete',
      clientType: 'desktop',
      deviceId: 'desktop-device',
      sessionId: 'desktop-session',
    });

    let invalidResult = null;
    handlers.get('setlistReplace')?.({
      files: [
        { name: 'Valid Song.txt', content: 'First' },
        { name: 'Second Song.txt', content: '' },
      ],
    }, (result) => {
      invalidResult = result;
    });

    assert.equal(invalidResult.success, false);
    assert.match(invalidResult.error, /missing content/i);
    assert.equal(state.setlistFiles.length, 1);
    assert.equal(state.setlistFiles[0].id, 'existing-song');

    let successResult = null;
    handlers.get('setlistReplace')?.({
      files: [
        { name: 'Song One.txt', content: 'First lyric' },
        { name: 'Song Two.lrc', content: '[00:01.00]Second lyric', fileType: 'lrc' },
      ],
    }, (result) => {
      successResult = result;
    });

    assert.deepEqual(successResult, {
      success: true,
      replacedCount: 1,
      totalCount: 2,
    });
    assert.deepEqual(state.setlistFiles.map((file) => file.displayName), ['Song One', 'Song Two']);
    assert.equal(ioEvents.some((event) => event.eventName === 'setlistUpdate'), true);
  } finally {
    state.connectedClients = previousConnectedClients;
    state.setlistFiles = previousSetlist;
    state.liveSafety = previousLiveSafety;
  }
});

test('setlist recovery is limited to the current Electron app session', () => {
  const previousState = {
    currentLyrics: state.currentLyrics,
    currentLyricsTimestamps: state.currentLyricsTimestamps,
    currentLyricsEnhancedTimestamps: state.currentLyricsEnhancedTimestamps,
    currentLyricsFileName: state.currentLyricsFileName,
    currentRawLyricsContent: state.currentRawLyricsContent,
    currentLyricsSource: state.currentLyricsSource,
    currentSongMetadata: state.currentSongMetadata,
    currentSelectedLine: state.currentSelectedLine,
    currentLyricsSections: state.currentLyricsSections,
    currentLineToSection: state.currentLineToSection,
    outputSettings: state.outputSettings,
    outputEnabled: state.outputEnabled,
    currentStageSettings: state.currentStageSettings,
    currentIsOutputOn: state.currentIsOutputOn,
    currentStageEnabled: state.currentStageEnabled,
    currentStageTimerState: state.currentStageTimerState,
    currentStageMessages: state.currentStageMessages,
    registeredOutputs: state.registeredOutputs,
    liveSafety: state.liveSafety,
    setlistFiles: state.setlistFiles,
  };

  state.setlistFiles = [{
    id: 'session-song',
    displayName: 'Session Song',
    originalName: 'Session Song.txt',
    content: 'Session lyric',
    lastModified: 123,
    addedAt: 456,
    fileType: 'txt',
    metadata: null,
    addedBy: { clientType: 'desktop', deviceId: 'device', sessionId: 'session' },
  }];

  try {
    const snapshot = createSessionSnapshot({ appSessionId: 'app-session-a' });
    assert.equal(snapshot.setlistFiles.length, 1);

    state.setlistFiles = [];
    assert.equal(applySessionSnapshot(snapshot, { appSessionId: 'app-session-a' }), true);
    assert.equal(state.setlistFiles[0].id, 'session-song');

    assert.equal(applySessionSnapshot(snapshot, { appSessionId: 'app-session-b' }), true);
    assert.deepEqual(state.setlistFiles, []);
  } finally {
    Object.assign(state, previousState);
  }
});

test('a running stage timer survives a backend restart within the same app session', () => {
  const previousTimerState = state.currentStageTimerState;
  const runningTimer = {
    status: 'running',
    running: true,
    paused: false,
    durationMs: 600_000,
    startTime: 1_000_000,
    endTime: 1_600_000,
    revision: 7,
    display: { label: 'Sermon' },
  };
  state.currentStageTimerState = runningTimer;

  try {
    const snapshot = createSessionSnapshot({ appSessionId: 'app-session-a' });
    assert.equal(snapshot.currentStageTimerState.running, true);

    state.currentStageTimerState = null;
    assert.equal(applySessionSnapshot(snapshot, { appSessionId: 'app-session-a' }), true);
    assert.equal(state.currentStageTimerState.status, 'running');
    assert.equal(state.currentStageTimerState.endTime, 1_600_000);
    assert.equal(state.currentStageTimerState.revision, 7);

    assert.equal(applySessionSnapshot(snapshot, { appSessionId: 'app-session-b' }), true);
    assert.equal(state.currentStageTimerState.status, 'idle');
    assert.equal(state.currentStageTimerState.running, false);
    assert.deepEqual(state.currentStageTimerState.display, { label: 'Sermon' });

    const sessionlessSnapshot = createSessionSnapshot({ appSessionId: null });
    assert.equal(sessionlessSnapshot.currentStageTimerState.running, false);
  } finally {
    state.currentStageTimerState = previousTimerState;
  }
});

test('setCustomOutputs normalizes ids, initializes new output state, and removes stale output state', () => {
  const store = createOutputStore();
  const stateBeforeRemoval = store.getState();

  stateBeforeRemoval.setCustomOutputs(['output5', 'output3', 'output3', 'output2', 'output7', 'bad']);
  assert.deepEqual(store.getState().customOutputIds, ['output3', 'output5']);
  assert.deepEqual(store.getState().getAllOutputIds(), ['output1', 'output2', 'output3', 'output5']);
  assert.equal(typeof store.getState().output3Enabled, 'boolean');
  assert.equal(store.getState().output3Settings.fontStyle, createDefaultOutputSettings().fontStyle);

  store.getState().setPreviewCustomOutputId('output5');
  assert.equal(store.getState().previewCustomOutputId, 'output5');

  store.getState().setCustomOutputs(['output3']);
  assert.deepEqual(store.getState().customOutputIds, ['output3']);
  assert.equal(store.getState().previewCustomOutputId, null);
  assert.equal(store.getState().output5Settings, undefined);
  assert.equal(store.getState().output5Enabled, undefined);
});

test('resetOutputConnectionState clears transient presence without changing output styling', () => {
  const store = createOutputStore();

  store.getState().setCustomOutputs(['output3']);
  store.getState().setOutputConnectionCount('stage', 1);
  store.getState().setOutputConnectionCount('stage', 0);
  assert.equal(Object.hasOwn(store.getState().outputConnectionCounts, 'stage'), false);
  store.getState().setOutputConnectionCount('output1', 2);
  store.getState().setOutputConnectionCount('output3', 1);
  store.getState().updateOutputSettings('output1', {
    fontSize: 91,
    autosizerActive: true,
    primaryViewportWidth: 1920,
    primaryViewportHeight: 1080,
    allInstances: [{ socketId: 'socket-output1', lastUpdate: Date.now() }],
    instanceCount: 1,
  });
  store.getState().updateOutputSettings('output3', {
    primaryViewportWidth: 1280,
    primaryViewportHeight: 720,
    allInstances: [{ socketId: 'socket-output3', lastUpdate: Date.now() }],
    instanceCount: 1,
  });

  store.getState().resetOutputConnectionState();

  assert.deepEqual(store.getState().outputConnectionCounts, {});
  assert.equal(store.getState().output1Settings.fontSize, 91);
  assert.equal(store.getState().output1Settings.autosizerActive, false);
  assert.equal(store.getState().output1Settings.primaryViewportWidth, null);
  assert.equal(store.getState().output1Settings.primaryViewportHeight, null);
  assert.equal(store.getState().output1Settings.allInstances, null);
  assert.equal(store.getState().output1Settings.instanceCount, 0);
  assert.equal(store.getState().output3Settings.primaryViewportWidth, null);
  assert.equal(store.getState().output3Settings.primaryViewportHeight, null);
  assert.equal(store.getState().output3Settings.allInstances, null);
  assert.equal(store.getState().output3Settings.instanceCount, 0);

  const clearedState = store.getState();
  clearedState.resetOutputConnectionState();
  assert.equal(store.getState(), clearedState);
});

test('an unchanged output heartbeat keeps presence fresh without replacing output settings', () => {
  const store = createOutputStore();
  const heartbeat = (reportedAt, instanceOverrides = {}) => ({
    instanceCount: 1,
    metrics: { autosizerActive: false, viewportWidth: 1920, viewportHeight: 1080 },
    allInstances: [{
      socketId: 'socket-output1',
      autosizerActive: false,
      viewportWidth: 1920,
      viewportHeight: 1080,
      lastUpdate: reportedAt,
      timestamp: reportedAt,
      ...instanceOverrides,
    }],
  });

  store.getState().applyOutputPresence('output1', heartbeat(1000), 1000);
  const settingsAfterFirstReport = store.getState().output1Settings;
  assert.equal(store.getState().outputConnectionCounts.output1, 1);
  assert.equal(settingsAfterFirstReport.primaryViewportWidth, 1920);

  // Every subscriber of the output's settings (the whole control panel) re-rendered on each
  // heartbeat because only the report timestamps had changed.
  store.getState().applyOutputPresence('output1', heartbeat(6000), 6000);
  assert.equal(store.getState().output1Settings, settingsAfterFirstReport);
  assert.equal(store.getState().outputPresenceSeenAt.output1, 6000);

  store.getState().applyOutputPresence('output1', heartbeat(11000, { autosizerActive: true }), 11000);
  assert.notEqual(store.getState().output1Settings, settingsAfterFirstReport);
  assert.equal(store.getState().output1Settings.allInstances[0].autosizerActive, true);

  store.getState().applyOutputPresence('time', { instanceCount: 1, metrics: {}, allInstances: [] }, 12000);
  assert.equal(store.getState().outputConnectionCounts.time, 1);
  assert.equal(store.getState().outputPresenceSeenAt.time, 12000);

  store.getState().resetOutputConnectionState();
  assert.deepEqual(store.getState().outputPresenceSeenAt, {});
});

test('removing a custom output notifies and disconnects every active instance', () => {
  const previousState = {
    connectedClients: state.connectedClients,
    outputInstances: state.outputInstances,
    outputSettings: state.outputSettings,
    outputEnabled: state.outputEnabled,
    registeredOutputs: state.registeredOutputs,
    liveSafety: state.liveSafety,
    sessionAuthority: state.sessionAuthority,
  };

  const outputEvents = [];
  let forcedDisconnect = false;
  const outputSocket = {
    id: 'socket-output3',
    connected: true,
    emit(eventName, payload) {
      outputEvents.push({ eventName, payload });
    },
    disconnect(force) {
      forcedDisconnect = force;
      this.connected = false;
    },
  };

  state.connectedClients = new Map([['socket-output3', {
    type: 'output3',
    purpose: 'output3',
    socket: outputSocket,
    permissions: ['lyrics:read'],
  }]]);
  state.outputInstances = new Map([
    ['output1', new Map()],
    ['output2', new Map()],
    ['output3', new Map([['socket-output3', { socketId: 'socket-output3' }]])],
  ]);
  state.outputSettings = new Map([['output1', {}], ['output2', {}], ['output3', {}]]);
  state.outputEnabled = new Map([['output1', true], ['output2', true], ['output3', true]]);
  state.registeredOutputs = new Set(['output1', 'output2', 'output3']);
  state.liveSafety = { enabled: false, updatedAt: null, updatedBy: null };

  try {
    const { handlers, io, socket } = createSocketHarness();
    registerOutputHandlers({
      io,
      socket,
      hasPermission: (_socket, permission) => permission === 'settings:write',
      clientType: 'desktop',
      deviceId: 'desktop-device',
      sessionId: 'desktop-session',
    });

    handlers.get('outputRemove')?.({ output: 'output3' });

    assert.equal(state.registeredOutputs.has('output3'), false);
    assert.equal(state.outputSettings.has('output3'), false);
    assert.equal(state.outputEnabled.has('output3'), false);
    assert.equal(state.outputInstances.has('output3'), false);
    assert.equal(forcedDisconnect, true);
    assert.deepEqual(outputEvents.find((event) => event.eventName === 'outputRemoved'), {
      eventName: 'outputRemoved',
      payload: { output: 'output3' },
    });
  } finally {
    Object.assign(state, previousState);
  }
});

test('output persistence includes custom outputs and rehydration clears stale runtime fields', () => {
  const persisted = partializeOutputState({
    isOutputOn: true,
    output1Enabled: true,
    output2Enabled: false,
    previewCustomOutputId: 'output3',
    output1Settings: createDefaultOutputSettings({ fontSize: 50 }),
    output2Settings: createDefaultOutputSettings({ fontSize: 60 }),
    customOutputIds: ['output3'],
    output3Enabled: true,
    output3Settings: createDefaultOutputSettings({
      autosizerActive: true,
      primaryViewportWidth: 1920,
      primaryViewportHeight: 1080,
      allInstances: [{ id: 'preview' }],
      instanceCount: 1,
    }),
  });

  assert.equal(persisted.output3Enabled, true);
  // Presence changes every few seconds and is cleared on rehydrate, so persisting it only
  // rewrote the whole store for every output heartbeat.
  assert.equal(persisted.output3Settings.fontSize, createDefaultOutputSettings().fontSize);
  assert.equal(persisted.output3Settings.primaryViewportWidth, null);
  assert.equal(persisted.output3Settings.allInstances, null);
  assert.equal(persisted.output3Settings.instanceCount, 0);
  assert.equal(persisted.output1Settings.fontSize, 50);

  const heartbeatState = {
    customOutputIds: [],
    output1Settings: createDefaultOutputSettings({ fontSize: 50 }),
    output2Settings: createDefaultOutputSettings({ fontSize: 60 }),
  };
  const first = partializeOutputState(heartbeatState);
  const second = partializeOutputState(heartbeatState);
  assert.equal(first.output1Settings, second.output1Settings, 'unchanged settings keep the same persisted object');

  rehydrateOutputState(persisted);
  assert.equal(persisted.previewCustomOutputId, 'output3');
  assert.equal(persisted.output3Settings.autosizerActive, false);
  assert.equal(persisted.output3Settings.primaryViewportWidth, null);
  assert.equal(persisted.output3Settings.primaryViewportHeight, null);
  assert.equal(persisted.output3Settings.allInstances, null);
  assert.equal(persisted.output3Settings.instanceCount, 0);

  persisted.customOutputIds = [];
  rehydrateOutputState(persisted);
  assert.equal(persisted.previewCustomOutputId, null);
});

test('stage clear-empty setting stays opt-in and only clears an idle display', () => {
  assert.equal(defaultStageSettings.clearEmptyLyricsScreen, false);
  assert.equal(shouldClearStageIdleScreen(false, null, 3), false);
  assert.equal(shouldClearStageIdleScreen(true, null, 3), true);
  assert.equal(shouldClearStageIdleScreen(true, 0, 0), true);
  assert.equal(shouldClearStageIdleScreen(true, 3, 3), true);
  assert.equal(shouldClearStageIdleScreen(true, 0, 3), false);
  assert.equal(shouldClearStageIdleScreen(true, 2, 3), false);
  assert.equal(hasSelectedStageLyricLine(-1, 3), false);
  assert.equal(hasSelectedStageLyricLine(1.5, 3), false);
  assert.equal(hasSelectedStageLyricLine('1', 3), false);
});

test('stage text keeps its 1080p proportions on any screen shape', () => {
  assert.equal(getStageScaleFactor(1920, 1080), 1);
  assert.equal(getStageScaleFactor(3840, 2160), 2);
  assert.equal(getStageScaleFactor(1280, 720), 1280 / 1920);
  // Whichever side is tighter decides, so 4:3, ultrawide and portrait screens don't clip.
  assert.equal(getStageScaleFactor(1024, 768), 1024 / 1920);
  assert.equal(getStageScaleFactor(2560, 1080), 1);
  assert.equal(getStageScaleFactor(1080, 1920), 1080 / 1920);
  // Phones keep readable text; the lyrics fit pass shrinks it further only if it overflows.
  assert.equal(getStageScaleFactor(390, 844), 0.35);
  assert.equal(getStageScaleFactor(0, 0), 1);
});

test('stage auto-fit fills the space with the live line and shrinks the other lines first', () => {
  // Stand-in layout: the live line needs 200 units of height at full size, the others 300.
  const fitIn = (available) => ({ live, support }) => live * (200 + 300 * support) <= available;

  // Room to spare: grow up to the cap, never past it.
  assert.deepEqual(resolveStageLyricsFit({ fitsAt: fitIn(5000), maxLive: 2 }), { live: 2, support: 1 });

  const crowded = resolveStageLyricsFit({ fitsAt: fitIn(600), maxLive: 3 });
  assert.ok(crowded.live > 600 / 500, 'the live line ends up larger than one shared size would allow');
  assert.ok(crowded.support < 1 && crowded.support >= 0.6, 'the other lines give way, but stay readable');
  assert.ok(fitIn(600)(crowded), 'the result always fits');

  // Fixed sizes: nothing grows, and every line shrinks together only when it must.
  assert.deepEqual(resolveStageLyricsFit({ fitsAt: fitIn(5000), maxLive: 1, shrinkSupport: false }), { live: 1, support: 1 });
  const fixed = resolveStageLyricsFit({ fitsAt: fitIn(250), maxLive: 1, shrinkSupport: false });
  assert.equal(fixed.support, 1);
  assert.ok(Math.abs(fixed.live - 0.5) < 0.01);
});

test('the stage wheel rolls lines from where they were without letting them cross', () => {
  const edges = (row, start) => {
    const half = (row.height * start.scale) / 2;
    return [row.centerY + start.y - half, row.centerY + start.y + half];
  };
  // Line 1 was live and line 2 next; now line 2 is live and line 3 comes in underneath.
  const rows = [
    { index: 1, anchorX: 0, centerY: 20, width: 600, height: 40, fontSize: 36 },
    { index: 2, anchorX: 0, centerY: 240, width: 900, height: 360, fontSize: 108 },
    { index: 3, anchorX: 30, centerY: 480, width: 300, height: 70, fontSize: 60 },
  ];
  const previous = new Map([
    [1, { anchorX: 0, centerY: 200, fontSize: 108 }],
    [2, { anchorX: 30, centerY: 430, fontSize: 54 }],
  ]);
  const starts = resolveStageWheelStarts({ rows, previous, direction: 1, travel: 50, maxWidth: 1200 });

  assert.deepEqual(starts[1], { x: 30, y: 190, scale: 0.5, entering: false });
  // A shrinking line that no longer wraps starts at the widest size the screen holds.
  assert.equal(starts[0].scale, 2);
  assert.equal(starts[0].y, 180);
  assert.equal(starts[2].entering, true);
  assert.ok(edges(rows[2], starts[2])[0] >= edges(rows[1], starts[1])[1], 'the new line starts clear of the one above');

  // Going back, the new line comes in from above the same way.
  const back = resolveStageWheelStarts({
    rows: rows.slice(0, 2), previous: new Map([[2, { anchorX: 0, centerY: 100, fontSize: 108 }]]), direction: -1, travel: 50, maxWidth: 1200,
  });
  assert.ok(edges(rows[0], back[0])[1] <= edges(rows[1], back[1])[0]);

  // Jumping to another part of the song shares no lines, so everything comes in together.
  const jump = resolveStageWheelStarts({ rows, previous: new Map(), direction: -1, travel: 50, maxWidth: 1200 });
  assert.deepEqual(jump.map(({ y, scale }) => [y, scale]), [[-50, 1], [-50, 1], [-50, 1]]);
});

test('compact stage controls edit settings the stage display reads', async () => {
  const source = await readFile(new URL('../src/components/OutputSettingsPanel.jsx', import.meta.url), 'utf8');
  const stagePanel = source.slice(source.indexOf("if (outputKey === 'stage')"), source.indexOf('<StageSettingsPanel'));
  const keys = [...stagePanel.matchAll(/updateStage\('(\w+)'/g)].map((match) => match[1]);
  assert.ok(keys.length > 0);
  for (const key of keys) assert.ok(Object.hasOwn(defaultStageSettings, key), `${key} is a stage setting`);
});

test('stage auto-fit is the default, and only untouched older settings move to it', () => {
  assert.equal(defaultStageSettings.autoFit, true);
  assert.deepEqual(normalizeStageSettings(undefined), defaultStageSettings);

  const untouched = {
    fontStyle: 'Bebas Neue', backgroundColor: '#000000', backgroundPaint: { type: 'solid', color: '#000000' },
    liveFontSize: 120, nextFontSize: 72, nextColor: '#808080', prevFontSize: 28, prevColor: '#404040',
    currentSongSize: 24, upcomingSongSize: 18, bottomBarSize: 20, showTime: false, upcomingSongMode: 'custom',
  };
  const upgraded = normalizeStageSettings(untouched);
  assert.equal(upgraded.autoFit, true);
  assert.equal(upgraded.fontStyle, defaultStageSettings.fontStyle);
  assert.equal(upgraded.showTime, false, 'choices that are not styling are kept');
  assert.equal(upgraded.upcomingSongMode, 'custom');

  const customised = { ...untouched, liveColor: '#FFFF00' };
  assert.deepEqual(normalizeStageSettings(customised), { ...customised, autoFit: false });
  // Once saved with the setting, going back to the old look is the operator's choice.
  assert.deepEqual(normalizeStageSettings({ ...untouched, autoFit: false }), { ...untouched, autoFit: false });
});

test('every stage template auto-fits and shows the background it names', () => {
  for (const { id, settings } of stageTemplates) {
    assert.equal(settings.autoFit, true, id);
    assert.deepEqual(settings.backgroundPaint, { type: 'solid', color: settings.backgroundColor }, id);
  }
});

test('last output disconnect broadcasts zero active instances', () => {
  const previousConnectedClients = state.connectedClients;
  const previousOutputInstances = state.outputInstances;
  const previousRegisteredOutputs = state.registeredOutputs;
  const previousOutputSettings = state.outputSettings;
  const previousOutputEnabled = state.outputEnabled;

  state.connectedClients = new Map();
  state.outputInstances = new Map([
    ['output1', new Map([
      ['socket-output', {
        socketId: 'socket-output',
        viewportWidth: 1280,
        viewportHeight: 720,
        autosizerActive: false,
        lastUpdate: Date.now(),
      }],
    ])],
  ]);
  state.registeredOutputs = new Set(['output1', 'output2']);
  state.outputSettings = new Map([['output1', {}]]);
  state.outputEnabled = new Map([['output1', true]]);

  try {
    const handlers = new Map();
    const ioEvents = [];
    const socketEvents = [];
    const socket = {
      id: 'socket-output',
      connected: true,
      userData: {
        permissions: ['lyrics:read'],
        connectedAt: Date.now(),
      },
      broadcast: {
        emit(eventName, payload) {
          socketEvents.push({ eventName, payload });
        },
      },
      on(eventName, handler) {
        if (!handlers.has(eventName)) handlers.set(eventName, []);
        handlers.get(eventName).push(handler);
      },
      emit(eventName, payload) {
        socketEvents.push({ eventName, payload });
      },
      disconnect() {},
    };
    const io = {
      emit(eventName, payload) {
        ioEvents.push({ eventName, payload });
      },
    };

    const connected = registerConnectionHandlers({
      io,
      socket,
      clientType: 'output1',
      deviceId: 'output-device',
      sessionId: 'output-session',
    });

    assert.equal(connected, true);
    handlers.get('disconnect')?.forEach((handler) => handler('transport close'));

    const metricsEvent = ioEvents.find((event) => (
      event.eventName === 'outputMetrics' &&
      event.payload?.output === 'output1' &&
      event.payload?.instanceCount === 0
    ));
    assert.deepEqual(metricsEvent, {
      eventName: 'outputMetrics',
      payload: {
        output: 'output1',
        metrics: {},
        allInstances: [],
        instanceCount: 0,
        remoteInstanceCount: 0,
        hasRemoteInstances: false,
      },
    });
    assert.equal(state.outputInstances.has('output1'), false);
  } finally {
    state.connectedClients = previousConnectedClients;
    state.outputInstances = previousOutputInstances;
    state.registeredOutputs = previousRegisteredOutputs;
    state.outputSettings = previousOutputSettings;
    state.outputEnabled = previousOutputEnabled;
  }
});

test('output connection immediately broadcasts an active instance', () => {
  const previousConnectedClients = state.connectedClients;
  const previousOutputInstances = state.outputInstances;
  const previousRegisteredOutputs = state.registeredOutputs;
  const previousOutputSettings = state.outputSettings;
  const previousOutputEnabled = state.outputEnabled;

  state.connectedClients = new Map();
  state.outputInstances = new Map([['output1', new Map()]]);
  state.registeredOutputs = new Set(['output1', 'output2']);
  state.outputSettings = new Map([['output1', {}]]);
  state.outputEnabled = new Map([['output1', true]]);

  try {
    const handlers = new Map();
    const ioEvents = [];
    const socketEvents = [];
    const socket = {
      id: 'socket-output',
      connected: true,
      handshake: { address: '203.0.113.25' },
      userData: {
        permissions: ['lyrics:read'],
        connectedAt: Date.now(),
      },
      broadcast: {
        emit(eventName, payload) {
          socketEvents.push({ eventName, payload });
        },
      },
      on(eventName, handler) {
        if (!handlers.has(eventName)) handlers.set(eventName, []);
        handlers.get(eventName).push(handler);
      },
      emit(eventName, payload) {
        socketEvents.push({ eventName, payload });
      },
      disconnect() {},
    };
    const io = {
      emit(eventName, payload) {
        ioEvents.push({ eventName, payload });
      },
    };

    const connected = registerConnectionHandlers({
      io,
      socket,
      clientType: 'output1',
      deviceId: 'output-device',
      sessionId: 'output-session',
    });

    assert.equal(connected, true);
    assert.equal(ioEvents.some((event) => event.eventName === 'outputMetrics'), false);
    const metricsEvent = socketEvents.find((event) => event.eventName === 'outputMetrics');
    assert.equal(metricsEvent.payload.output, 'output1');
    assert.equal(metricsEvent.payload.instanceCount, 1);
    assert.equal(metricsEvent.payload.allInstances.length, 1);
    assert.equal(metricsEvent.payload.allInstances[0].socketId, 'socket-output');
    assert.equal(metricsEvent.payload.allInstances[0].connectionScope, 'remote');
    assert.equal(metricsEvent.payload.remoteInstanceCount, 1);
    assert.equal(metricsEvent.payload.hasRemoteInstances, true);

    handlers.get('disconnect')?.forEach((handler) => handler('test cleanup'));
  } finally {
    state.connectedClients = previousConnectedClients;
    state.outputInstances = previousOutputInstances;
    state.registeredOutputs = previousRegisteredOutputs;
    state.outputSettings = previousOutputSettings;
    state.outputEnabled = previousOutputEnabled;
  }
});

test('reconnecting the same output instance replaces its superseded socket without double counting', () => {
  const previousConnectedClients = state.connectedClients;
  const previousOutputInstances = state.outputInstances;
  const previousRegisteredOutputs = state.registeredOutputs;
  const previousOutputSettings = state.outputSettings;
  const previousOutputEnabled = state.outputEnabled;

  state.connectedClients = new Map();
  state.outputInstances = new Map([['output1', new Map()]]);
  state.registeredOutputs = new Set(['output1', 'output2']);
  state.outputSettings = new Map([['output1', {}]]);
  state.outputEnabled = new Map([['output1', true]]);
  let first;
  let second;

  const createOutputSocket = (id) => {
    const handlers = new Map();
    const socket = {
      id,
      connected: true,
      userData: {
        permissions: ['lyrics:read'],
        connectedAt: Date.now(),
      },
      broadcast: { emit() {} },
      on(eventName, handler) {
        if (!handlers.has(eventName)) handlers.set(eventName, []);
        handlers.get(eventName).push(handler);
      },
      emit() {},
      disconnect(force) {
        this.forceDisconnected = force;
        this.connected = false;
        handlers.get('disconnect')?.forEach((handler) => handler('server namespace disconnect'));
      },
    };
    return { handlers, socket };
  };

  try {
    const io = { emit() {} };
    first = createOutputSocket('socket-output-old');
    second = createOutputSocket('socket-output-new');

    registerConnectionHandlers({
      io,
      socket: first.socket,
      clientType: 'output1',
      deviceId: 'output-device',
      sessionId: 'output-session',
      clientInstanceId: 'display-instance-1',
    });
    registerConnectionHandlers({
      io,
      socket: second.socket,
      clientType: 'output1',
      deviceId: 'output-device',
      sessionId: 'output-session',
      clientInstanceId: 'display-instance-1',
    });

    assert.equal(first.socket.forceDisconnected, true);
    assert.equal(state.outputInstances.get('output1').size, 1);
    assert.equal(state.outputInstances.get('output1').has('socket-output-new'), true);
    assert.equal(state.outputInstances.get('output1').get('socket-output-new').clientInstanceId, 'display-instance-1');

    second.socket.disconnect(false);
  } finally {
    if (first?.socket.connected) {
      first.handlers.get('disconnect')?.forEach((handler) => handler('test cleanup'));
    }
    if (second?.socket.connected) {
      second.handlers.get('disconnect')?.forEach((handler) => handler('test cleanup'));
    }
    state.connectedClients = previousConnectedClients;
    state.outputInstances = previousOutputInstances;
    state.registeredOutputs = previousRegisteredOutputs;
    state.outputSettings = previousOutputSettings;
    state.outputEnabled = previousOutputEnabled;
  }
});

test('stale output presence is evicted while fresh instances remain authoritative', () => {
  const previousConnectedClients = state.connectedClients;
  const previousOutputInstances = state.outputInstances;
  const previousRegisteredOutputs = state.registeredOutputs;
  const now = 1_800_000_000_000;
  const controllerEvents = [];

  const staleSocket = { connected: true, emit() {} };
  const freshSocket = { connected: true, emit() {} };
  const controllerSocket = {
    connected: true,
    emit(eventName, payload) {
      controllerEvents.push({ eventName, payload });
    },
  };

  state.connectedClients = new Map([
    ['socket-stale', {
      type: 'output1',
      purpose: 'output1',
      presenceOutputId: 'output1',
      isPreview: false,
      socket: staleSocket,
    }],
    ['socket-fresh', {
      type: 'output2',
      purpose: 'output2',
      presenceOutputId: 'output2',
      isPreview: false,
      socket: freshSocket,
    }],
    ['socket-controller', {
      type: 'desktop',
      purpose: 'control',
      socket: controllerSocket,
    }],
  ]);
  state.outputInstances = new Map([
    ['output1', new Map([['socket-stale', {
      socketId: 'socket-stale',
      lastUpdate: now - OUTPUT_PRESENCE_STALE_MS - 1,
      connectionScope: 'remote',
    }]])],
    ['output2', new Map([['socket-fresh', {
      socketId: 'socket-fresh',
      lastUpdate: now - 5000,
      connectionScope: 'local',
    }]])],
  ]);
  state.registeredOutputs = new Set(['output1', 'output2']);

  try {
    const changed = pruneStaleOutputPresence({ emit() {} }, { now });

    assert.deepEqual(changed, ['output1']);
    assert.equal(state.outputInstances.has('output1'), false);
    assert.equal(state.outputInstances.get('output2').size, 1);
    assert.deepEqual(controllerEvents.find((event) => (
      event.eventName === 'outputMetrics' && event.payload.output === 'output1'
    )), {
      eventName: 'outputMetrics',
      payload: {
        output: 'output1',
        metrics: {},
        allInstances: [],
        instanceCount: 0,
        remoteInstanceCount: 0,
        hasRemoteInstances: false,
      },
    });
  } finally {
    state.connectedClients = previousConnectedClients;
    state.outputInstances = previousOutputInstances;
    state.registeredOutputs = previousRegisteredOutputs;
  }
});

test('rapid output metrics are relayed to controllers at a bounded rate with the latest values', () => {
  const previousConnectedClients = state.connectedClients;
  const previousOutputInstances = state.outputInstances;
  const controllerEvents = [];
  const outputSocket = { id: 'socket-output2', connected: true, emit() {} };
  const warn = mock.method(console, 'warn', () => {});

  state.connectedClients = new Map([
    ['socket-output2', {
      type: 'output2',
      purpose: 'output2',
      presenceOutputId: 'output2',
      isPreview: false,
      socket: outputSocket,
    }],
    ['socket-controller', {
      type: 'desktop',
      purpose: 'control',
      socket: {
        connected: true,
        emit(eventName, payload) {
          controllerEvents.push({ eventName, payload });
        },
      },
    }],
  ]);
  state.outputInstances = new Map([['output2', new Map()]]);
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });

  try {
    const relays = () => controllerEvents.filter((event) => event.eventName === 'outputMetrics');

    // An output stuck re-reporting its autosize result every frame.
    for (let frame = 0; frame < 60; frame += 1) {
      refreshOutputPresenceInstance({
        io: { emit() {} },
        output: 'output2',
        socket: outputSocket,
        metrics: { adjustedFontSize: 40 + (frame % 2), viewportWidth: 1920, viewportHeight: 1080 },
        now: Date.now(),
      });
      mock.timers.tick(16);
    }

    const relaysDuringBurst = relays().length;
    assert.ok(relaysDuringBurst <= 2, `expected bounded relays, received ${relaysDuringBurst}`);

    mock.timers.tick(OUTPUT_METRICS_RELAY_INTERVAL_MS);
    const latest = relays().at(-1).payload;
    assert.equal(latest.metrics.adjustedFontSize, 41);
    assert.ok(relays().length <= relaysDuringBurst + 1);
    assert.ok(warn.mock.calls.some((call) => String(call.arguments[0]).includes('output2')),
      'a flooding output is named in the log');

    // An ordinary heartbeat after a quiet period is relayed immediately.
    mock.timers.tick(5000);
    const beforeHeartbeat = relays().length;
    refreshOutputPresenceInstance({
      io: { emit() {} },
      output: 'output2',
      socket: outputSocket,
      metrics: { adjustedFontSize: 41, viewportWidth: 1920, viewportHeight: 1080 },
      now: Date.now(),
    });
    assert.equal(relays().length, beforeHeartbeat + 1);
  } finally {
    cancelPendingOutputPresenceRelays();
    mock.timers.reset();
    warn.mock.restore();
    state.connectedClients = previousConnectedClients;
    state.outputInstances = previousOutputInstances;
  }
});

test('output connection scope recognizes loopback, remote, and missing peers', () => {
  assert.equal(getSocketConnectionScope({ handshake: { address: '127.0.0.1' } }), 'local');
  assert.equal(getSocketConnectionScope({ handshake: { address: '::ffff:127.0.0.1' } }), 'local');
  assert.equal(getSocketConnectionScope({ handshake: { address: '203.0.113.25' } }), 'remote');
  assert.equal(getSocketConnectionScope({}), 'unknown');
});

test('preview output connection does not broadcast production readiness presence', () => {
  const previousConnectedClients = state.connectedClients;
  const previousOutputInstances = state.outputInstances;
  const previousRegisteredOutputs = state.registeredOutputs;
  const previousOutputSettings = state.outputSettings;
  const previousOutputEnabled = state.outputEnabled;

  state.connectedClients = new Map();
  state.outputInstances = new Map([['output1', new Map()]]);
  state.registeredOutputs = new Set(['output1', 'output2']);
  state.outputSettings = new Map([['output1', {}]]);
  state.outputEnabled = new Map([['output1', true]]);

  try {
    const handlers = new Map();
    const ioEvents = [];
    const socketEvents = [];
    const socket = {
      id: 'socket-preview-output',
      connected: true,
      userData: {
        permissions: ['lyrics:read'],
        connectedAt: Date.now(),
      },
      broadcast: {
        emit(eventName, payload) {
          socketEvents.push({ eventName, payload });
        },
      },
      on(eventName, handler) {
        if (!handlers.has(eventName)) handlers.set(eventName, []);
        handlers.get(eventName).push(handler);
      },
      emit(eventName, payload) {
        socketEvents.push({ eventName, payload });
      },
      disconnect() {},
    };
    const io = {
      emit(eventName, payload) {
        ioEvents.push({ eventName, payload });
      },
    };

    const connected = registerConnectionHandlers({
      io,
      socket,
      clientType: 'output1',
      deviceId: 'preview-device',
      sessionId: 'preview-session',
      isPreview: true,
    });

    assert.equal(connected, true);
    assert.equal(ioEvents.some((event) => event.eventName === 'outputMetrics'), false);
    assert.equal(state.outputInstances.get('output1').size, 0);

    handlers.get('disconnect')?.forEach((handler) => handler('test cleanup'));
    assert.equal(ioEvents.some((event) => event.eventName === 'outputMetrics'), false);
  } finally {
    state.connectedClients = previousConnectedClients;
    state.outputInstances = previousOutputInstances;
    state.registeredOutputs = previousRegisteredOutputs;
    state.outputSettings = previousOutputSettings;
    state.outputEnabled = previousOutputEnabled;
  }
});

test('generic stage clientConnect does not downgrade authenticated time-display purpose', () => {
  const previousConnectedClients = state.connectedClients;
  const previousRawLyricsContent = state.currentRawLyricsContent;
  const previousSetlistFiles = state.setlistFiles;
  const previousStageTimerState = state.currentStageTimerState;

  state.connectedClients = new Map();
  state.currentRawLyricsContent = 'raw lyrics should not be sent to time display';
  state.setlistFiles = [{ id: 'song-1', displayName: 'Song One' }];
  state.currentStageTimerState = { running: true, remaining: '29:59' };

  try {
    const handlers = new Map();
    const socketEvents = [];
    const socket = {
      id: 'socket-time-display',
      connected: true,
      userData: {
        permissions: ['lyrics:read'],
        connectedAt: Date.now(),
      },
      broadcast: {
        emit() {},
      },
      on(eventName, handler) {
        if (!handlers.has(eventName)) handlers.set(eventName, []);
        handlers.get(eventName).push(handler);
      },
      emit(eventName, payload) {
        socketEvents.push({ eventName, payload });
      },
      disconnect() {},
    };
    const io = {
      emit() {},
    };

    const connected = registerConnectionHandlers({
      io,
      socket,
      clientType: 'stage',
      deviceId: 'time-display-device',
      sessionId: 'time-display-session',
      clientPurpose: 'time-display',
    });

    assert.equal(connected, true);
    assert.equal(state.connectedClients.get('socket-time-display').purpose, 'time-display');

    handlers.get('clientConnect')?.[0]?.({ type: 'stage', purpose: 'stage' });

    assert.equal(state.connectedClients.get('socket-time-display').purpose, 'time-display');
    const currentStateEvents = socketEvents.filter((event) => event.eventName === 'currentState');
    const latestState = currentStateEvents[currentStateEvents.length - 1].payload;
    assert.deepEqual(
      Object.fromEntries(Object.entries(latestState.stageTimerState).filter(([key]) => !['serverNow', 'clockBasis'].includes(key))),
      Object.fromEntries(Object.entries(state.currentStageTimerState).filter(([key]) => key !== 'clockBasis'))
    );
    assert.equal(Number.isFinite(latestState.stageTimerState.serverNow), true);
    assert.equal(latestState.stageTimerState.clockBasis, 'server');
    assert.equal('rawLyricsContent' in latestState, false);
    assert.equal('setlistFiles' in latestState, false);

    handlers.get('disconnect')?.forEach((handler) => handler('test cleanup'));
  } finally {
    state.connectedClients = previousConnectedClients;
    state.currentRawLyricsContent = previousRawLyricsContent;
    state.setlistFiles = previousSetlistFiles;
    state.currentStageTimerState = previousStageTimerState;
  }
});

test('stage output toggle fanout reaches controllers and stage display only', () => {
  const previousConnectedClients = state.connectedClients;
  const previousStageEnabled = state.currentStageEnabled;

  state.connectedClients = new Map();
  state.currentStageEnabled = true;
  const desktop = createTrackedClient('socket-desktop', { type: 'desktop', purpose: 'control', permissions: ['admin:full'] });
  const stage = createTrackedClient('socket-stage', { type: 'stage', purpose: 'stage-display' });
  const output = createTrackedClient('socket-output', { type: 'output1', purpose: 'output1' });
  const timerControl = createTrackedClient('socket-timer', { type: 'desktop', purpose: 'timer-control' });

  try {
    const { handlers, ioEvents, socket } = createSocketHarness();
    registerOutputHandlers({
      io: { emit(eventName, payload) { ioEvents.push({ eventName, payload }); } },
      socket,
      hasPermission: (_socket, permission) => permission === 'output:control',
      clientType: 'desktop',
      deviceId: 'device-test',
      sessionId: 'session-test',
    });

    handlers.get('individualOutputToggle')?.({ output: 'stage', enabled: false });

    assert.equal(state.currentStageEnabled, false);
    assert.equal(ioEvents.some((event) => event.eventName === 'individualOutputToggle'), false);
    assert.deepEqual(desktop.events.find((event) => event.eventName === 'individualOutputToggle')?.payload, {
      output: 'stage',
      enabled: false,
    });
    assert.deepEqual(stage.events.find((event) => event.eventName === 'individualOutputToggle')?.payload, {
      output: 'stage',
      enabled: false,
    });
    assert.equal(output.events.some((event) => event.eventName === 'individualOutputToggle'), false);
    assert.equal(timerControl.events.some((event) => event.eventName === 'individualOutputToggle'), false);
  } finally {
    state.connectedClients = previousConnectedClients;
    state.currentStageEnabled = previousStageEnabled;
  }
});

test('Preview layout settings reach browser Preview clients and hydrate reconnect snapshots', () => {
  const previousConnectedClients = state.connectedClients;
  const previousPreviewSettings = state.currentPreviewSettings;
  const previousLiveSafety = state.liveSafety;

  state.connectedClients = new Map();
  state.currentPreviewSettings = {
    order: ['output1', 'output2', 'stage', 'time'],
    gridStyle: 'featured',
    gap: 'comfortable',
    previewResolution: '720p',
    showHeader: true,
    showLabels: true,
    showRoutePaths: false,
  };
  state.liveSafety = { enabled: true, updatedAt: Date.now(), updatedBy: 'test' };

  const preview = createTrackedClient('socket-preview', {
    type: 'output-discovery',
    purpose: 'preview',
  });
  const otherDiscovery = createTrackedClient('socket-discovery', {
    type: 'output-discovery',
    purpose: 'output-discovery',
  });
  const output = createTrackedClient('socket-output', {
    type: 'output1',
    purpose: 'output1',
  });
  const controller = createTrackedClient('socket-controller', {
    type: 'web',
    purpose: 'control',
  });

  try {
    const { handlers, io, socket } = createSocketHarness();
    registerOutputHandlers({
      io,
      socket,
      hasPermission: (_socket, permission) => permission === 'settings:write',
      clientType: 'desktop',
      deviceId: 'desktop-device',
      sessionId: 'desktop-session',
    });

    const nextSettings = {
      order: ['time', 'stage', 'output2', 'output1'],
      gridStyle: 'responsive',
      gap: 'compact',
      previewResolution: '1080p',
      showHeader: false,
      showLabels: true,
      showRoutePaths: true,
    };
    handlers.get('styleUpdate')?.({ output: 'preview', settings: nextSettings });

    assert.deepEqual(state.currentPreviewSettings, nextSettings);
    assert.deepEqual(preview.events.at(-1), {
      eventName: 'styleUpdate',
      payload: { output: 'preview', settings: nextSettings },
    });
    assert.equal(otherDiscovery.events.length, 0);
    assert.equal(output.events.length, 0);
    assert.equal(controller.events.length, 0);

    const reconnectState = buildCurrentState({
      type: 'output-discovery',
      purpose: 'preview',
      permissions: ['lyrics:read', 'settings:read'],
    });
    assert.deepEqual(reconnectState.previewSettings, nextSettings);

    const periodicState = buildPeriodicState({
      type: 'output-discovery',
      purpose: 'preview',
      permissions: ['lyrics:read', 'settings:read'],
    });
    assert.deepEqual(periodicState.previewSettings, nextSettings);
  } finally {
    state.connectedClients = previousConnectedClients;
    state.currentPreviewSettings = previousPreviewSettings;
    state.liveSafety = previousLiveSafety;
  }
});

test('preview output metrics are ignored by production readiness tracking', () => {
  const previousOutputInstances = state.outputInstances;
  const previousOutputSettings = state.outputSettings;
  const previousOutputEnabled = state.outputEnabled;

  state.outputInstances = new Map([['output1', new Map()]]);
  state.outputSettings = new Map([['output1', {}]]);
  state.outputEnabled = new Map([['output1', true]]);

  try {
    const handlers = new Map();
    const ioEvents = [];
    const socketEvents = [];
    const socket = {
      id: 'socket-preview-output',
      on(eventName, handler) {
        handlers.set(eventName, handler);
      },
      emit(eventName, payload) {
        socketEvents.push({ eventName, payload });
      },
    };
    const io = {
      emit(eventName, payload) {
        ioEvents.push({ eventName, payload });
      },
    };

    registerOutputHandlers({
      io,
      socket,
      hasPermission: () => true,
      clientType: 'output1',
      deviceId: 'preview-device',
      sessionId: 'preview-session',
      isPreview: true,
    });

    handlers.get('outputMetrics')?.({
      output: 'output1',
      metrics: {
        autosizerActive: false,
        viewportWidth: 800,
        viewportHeight: 450,
      },
    });

    assert.equal(ioEvents.length, 0);
    assert.equal(socketEvents.length, 0);
    assert.equal(state.outputInstances.get('output1').size, 0);
  } finally {
    state.outputInstances = previousOutputInstances;
    state.outputSettings = previousOutputSettings;
    state.outputEnabled = previousOutputEnabled;
  }
});

test('output metrics cannot target a different authenticated output', () => {
  const previousOutputInstances = state.outputInstances;
  const previousOutputSettings = state.outputSettings;
  const previousOutputEnabled = state.outputEnabled;

  state.outputInstances = new Map([
    ['output1', new Map()],
    ['output2', new Map()],
  ]);
  state.outputSettings = new Map([
    ['output1', {}],
    ['output2', {}],
  ]);
  state.outputEnabled = new Map([
    ['output1', true],
    ['output2', true],
  ]);

  try {
    const handlers = new Map();
    const socketEvents = [];
    const ioEvents = [];
    const socket = {
      id: 'socket-output1',
      on(eventName, handler) {
        handlers.set(eventName, handler);
      },
      emit(eventName, payload) {
        socketEvents.push({ eventName, payload });
      },
    };

    registerOutputHandlers({
      io: { emit: (eventName, payload) => ioEvents.push({ eventName, payload }) },
      socket,
      hasPermission: () => true,
      clientType: 'output1',
      deviceId: 'output-device',
      sessionId: 'output-session',
    });

    handlers.get('outputMetrics')?.({
      output: 'output2',
      metrics: {
        viewportWidth: 1920,
        viewportHeight: 1080,
      },
    });

    assert.deepEqual(socketEvents.at(-1), {
      eventName: 'permissionError',
      payload: 'Output metrics target does not match authenticated output',
    });
    assert.equal(state.outputInstances.get('output1').size, 0);
    assert.equal(state.outputInstances.get('output2').size, 0);
    assert.equal(ioEvents.some((event) => event.eventName === 'outputMetrics'), false);
  } finally {
    state.outputInstances = previousOutputInstances;
    state.outputSettings = previousOutputSettings;
    state.outputEnabled = previousOutputEnabled;
  }
});

test('current state is trimmed for timer, time display, and output clients', () => {
  const previousLyrics = state.currentLyrics;
  const previousTimestamps = state.currentLyricsTimestamps;
  const previousFileName = state.currentLyricsFileName;
  const previousRawLyricsContent = state.currentRawLyricsContent;
  const previousLyricsSource = state.currentLyricsSource;
  const previousSongMetadata = state.currentSongMetadata;
  const previousSections = state.currentLyricsSections;
  const previousLineToSection = state.currentLineToSection;
  const previousSelectedLine = state.currentSelectedLine;
  const previousOutputSettings = state.outputSettings;
  const previousOutputEnabled = state.outputEnabled;
  const previousIsOutputOn = state.currentIsOutputOn;
  const previousStageSettings = state.currentStageSettings;
  const previousStageEnabled = state.currentStageEnabled;
  const previousSetlist = state.setlistFiles;
  const previousStageTimerState = state.currentStageTimerState;
  const previousStageMessages = state.currentStageMessages;

  state.currentLyrics = ['Line one', 'Line two'];
  state.currentLyricsTimestamps = [1000, 2000];
  state.currentLyricsFileName = 'Service Song';
  state.currentRawLyricsContent = 'raw source that should stay off passive display clients';
  state.currentLyricsSource = { content: state.currentRawLyricsContent, fileType: 'txt', fileName: 'Service Song.txt', setlistItemId: 'next-song' };
  state.currentSongMetadata = { title: 'Service Song', artists: ['Artist'], filePath: 'C:/private/Service Song.txt' };
  state.currentLyricsSections = [{ id: 'verse-1', label: 'Verse 1', startIndex: 0 }];
  state.currentLineToSection = { 0: 'verse-1' };
  state.currentSelectedLine = 1;
  state.outputSettings = new Map([
    ['output1', { fontSize: 72 }],
    ['output2', { fontSize: 96 }],
  ]);
  state.outputEnabled = new Map([
    ['output1', true],
    ['output2', false],
  ]);
  state.currentIsOutputOn = true;
  state.currentStageSettings = { showTime: true };
  state.currentStageEnabled = true;
  state.setlistFiles = [{
    id: 'next-song',
    displayName: 'Next Song',
    originalName: 'Next Song.txt',
    content: 'Full source should stay off stage displays',
    metadata: { source: 'test' },
  }];
  state.currentStageTimerState = { running: true, remaining: '1:00', display: { label: 'Time Left' } };
  state.currentStageMessages = [{ text: 'Welcome' }];

  try {
    const timerState = buildCurrentState({ type: 'desktop', purpose: 'timer-control', permissions: ['admin:full'] });
    assert.equal(timerState.stageTimerState.remaining, '1:00');
    assert.equal(Object.hasOwn(timerState, 'lyrics'), false);
    assert.equal(Object.hasOwn(timerState, 'rawLyricsContent'), false);
    assert.equal(Object.hasOwn(timerState, 'output1Settings'), false);

    const timeDisplayState = buildCurrentState({ type: 'stage', purpose: 'time-display', permissions: ['lyrics:read'] });
    assert.equal(timeDisplayState.stageTimerState.remaining, '1:00');
    assert.equal(Object.hasOwn(timeDisplayState, 'lyrics'), false);
    assert.equal(Object.hasOwn(timeDisplayState, 'stageMessages'), false);

    const outputState = buildCurrentState({ type: 'output1', purpose: 'output1', permissions: ['lyrics:read'] });
    assert.deepEqual(outputState.lyrics, ['Line one', 'Line two']);
    assert.deepEqual(outputState.output1Settings, { fontSize: 72 });
    assert.equal(outputState.output1Enabled, true);
    assert.equal(outputState.isOutputOn, true);
    assert.equal(Object.hasOwn(outputState, 'output2Settings'), false);
    assert.equal(Object.hasOwn(outputState, 'lyricsTimestamps'), false);
    assert.equal(Object.hasOwn(outputState, 'lyricsSections'), false);
    assert.equal(Object.hasOwn(outputState, 'lineToSection'), false);
    assert.equal(Object.hasOwn(outputState, 'rawLyricsContent'), false);
    assert.equal(Object.hasOwn(outputState, 'lyricsSource'), false);
    assert.equal(Object.hasOwn(outputState, 'songMetadata'), false);
    assert.equal(Object.hasOwn(outputState, 'setlistFiles'), false);
    assert.deepEqual(outputState.songCredits, {
      title: 'Service Song',
      artists: ['Artist'],
      copyright: '',
      administrator: '',
      ccliSongNumber: '',
      ccliLicenseNumber: '',
    });

    const stageState = buildCurrentState({ type: 'stage', purpose: 'stage-display', permissions: ['lyrics:read'] });
    assert.deepEqual(stageState.lyrics, ['Line one', 'Line two']);
    assert.deepEqual(stageState.setlistFiles, [{
      id: 'next-song',
      displayName: 'Next Song',
      originalName: 'Next Song.txt',
    }]);
    assert.deepEqual(stageState.stageMessages, [{ text: 'Welcome' }]);
    assert.equal(Object.hasOwn(stageState, 'lyricsTimestamps'), false);
    assert.equal(Object.hasOwn(stageState, 'lyricsSections'), false);
    assert.equal(Object.hasOwn(stageState, 'lineToSection'), false);
    assert.equal(Object.hasOwn(stageState, 'rawLyricsContent'), false);
    assert.equal(Object.hasOwn(stageState, 'lyricsSource'), false);
    assert.equal(stageState.setlistItemId, 'next-song');
    assert.equal(stageState.songCredits.title, 'Service Song');
    assert.equal(JSON.stringify(stageState).includes('private'), false);

    const periodicOutputState = buildPeriodicState({ type: 'output1', purpose: 'output1', permissions: ['lyrics:read'] });
    assert.deepEqual(periodicOutputState.output1Settings, { fontSize: 72 });
    assert.equal(periodicOutputState.selectedLine, 1);
    assert.equal(periodicOutputState.isOutputOn, true);
    assert.equal(Object.hasOwn(periodicOutputState, 'lyrics'), false);
    assert.equal(Object.hasOwn(periodicOutputState, 'lyricsFileName'), false);
    assert.equal(Object.hasOwn(periodicOutputState, 'stageTimerState'), false);

    const periodicStageState = buildPeriodicState({ type: 'stage', purpose: 'stage-display', permissions: ['lyrics:read'] });
    assert.equal(periodicStageState.stageTimerState.remaining, '1:00');
    assert.equal(periodicStageState.isOutputOn, true);
    assert.equal(periodicStageState.stageEnabled, true);
    assert.equal(Object.hasOwn(periodicStageState, 'lyrics'), false);
    assert.equal(Object.hasOwn(periodicStageState, 'stageSettings'), false);
    assert.equal(Object.hasOwn(periodicStageState, 'stageMessages'), false);

    const periodicTimeDisplayState = buildPeriodicState({ type: 'stage', purpose: 'time-display', permissions: ['lyrics:read'] });
    assert.equal(periodicTimeDisplayState.stageTimerState.remaining, '1:00');
    assert.equal(Object.hasOwn(periodicTimeDisplayState, 'lyrics'), false);
  } finally {
    state.currentLyrics = previousLyrics;
    state.currentLyricsTimestamps = previousTimestamps;
    state.currentLyricsFileName = previousFileName;
    state.currentRawLyricsContent = previousRawLyricsContent;
    state.currentLyricsSource = previousLyricsSource;
    state.currentSongMetadata = previousSongMetadata;
    state.currentLyricsSections = previousSections;
    state.currentLineToSection = previousLineToSection;
    state.currentSelectedLine = previousSelectedLine;
    state.outputSettings = previousOutputSettings;
    state.outputEnabled = previousOutputEnabled;
    state.currentIsOutputOn = previousIsOutputOn;
    state.currentStageSettings = previousStageSettings;
    state.currentStageEnabled = previousStageEnabled;
    state.setlistFiles = previousSetlist;
    state.currentStageTimerState = previousStageTimerState;
    state.currentStageMessages = previousStageMessages;
  }
});

test('persisted active stage timer runtime is reset for a new app session', () => {
  const sanitized = sanitizePersistedStageTimerState({
    status: 'running',
    running: true,
    paused: false,
    durationMs: 60_000,
    startTime: 1_000_000,
    endTime: 1_060_000,
    remaining: null,
    display: {
      label: 'Service Timer',
    },
  });

  assert.equal(sanitized.status, 'idle');
  assert.equal(sanitized.running, false);
  assert.equal(sanitized.paused, false);
  assert.equal(sanitized.finished, false);
  assert.equal(sanitized.durationMs, 0);
  assert.equal(sanitized.startTime, null);
  assert.equal(sanitized.endTime, null);
  assert.equal(sanitized.remaining, null);
  assert.deepEqual(sanitized.display, { label: 'Service Timer' });
});

test('setlist navigation follows the loaded item even when a song appears twice', () => {
  const files = [
    { id: 'item-1', displayName: 'Opening Song' },
    { id: 'item-2', displayName: 'Middle Song' },
    { id: 'item-3', displayName: 'Opening Song' },
    { id: 'item-4', displayName: 'Closing Song' },
  ];

  assert.equal(findActiveSetlistIndex(files, { setlistItemId: 'item-3', lyricsFileName: 'Opening Song' }), 2);
  assert.equal(getAdjacentSetlistItem(files, { setlistItemId: 'item-3' }, 1).item.id, 'item-4');
  assert.equal(getAdjacentSetlistItem(files, { setlistItemId: 'item-3' }, -1).item.id, 'item-2');

  assert.equal(findActiveSetlistIndex(files, { setlistItemId: 'removed-item', lyricsFileName: 'Middle Song' }), 1);
  assert.equal(findActiveSetlistIndex(files, { lyricsFileName: 'Opening Song' }), 0);
  assert.equal(findActiveSetlistIndex(files, { lyricsFileName: 'Unknown' }), -1);
  assert.equal(findActiveSetlistIndex([], { setlistItemId: 'item-1' }), -1);
});

test('setlist navigation stops at the ends instead of wrapping around', () => {
  const files = [
    { id: 'item-1', displayName: 'First' },
    { id: 'item-2', displayName: 'Last' },
  ];

  assert.deepEqual(getAdjacentSetlistItem(files, { setlistItemId: 'item-2' }, 1), {
    currentIndex: 1,
    index: -1,
    item: null,
    atBoundary: true,
  });
  assert.equal(getAdjacentSetlistItem(files, { setlistItemId: 'item-1' }, -1).atBoundary, true);
  assert.deepEqual(getAdjacentSetlistItem(files, { lyricsFileName: 'Missing' }, 1), {
    currentIndex: -1,
    index: -1,
    item: null,
    atBoundary: false,
  });
});

test('setlist adds allow the same song more than once', () => {
  const previousSetlistFiles = state.setlistFiles;
  const previousLiveSafety = state.liveSafety;
  state.setlistFiles = [];
  state.liveSafety = { enabled: false };

  try {
    const { handlers, io, socket, socketEvents } = createSocketHarness();
    registerSetlistHandlers({
      io,
      socket,
      hasPermission: () => true,
      clientType: 'desktop',
      deviceId: 'device-test',
      sessionId: 'session-test',
    });

    const song = { name: 'Reprise.txt', content: 'Line one', lastModified: 1 };
    handlers.get('setlistAdd')?.([song]);
    handlers.get('setlistAdd')?.([song]);

    assert.equal(state.setlistFiles.length, 2);
    assert.notEqual(state.setlistFiles[0].id, state.setlistFiles[1].id);
    assert.equal(socketEvents.some((event) => event.eventName === 'setlistError'), false);
  } finally {
    state.setlistFiles = previousSetlistFiles;
    state.liveSafety = previousLiveSafety;
  }
});

test('the CCLI licence number reaches displays with song credits and updates live', () => {
  const previousConnectedClients = state.connectedClients;
  const previousLicence = state.ccliLicenseNumber;
  const previousMetadata = state.currentSongMetadata;
  state.connectedClients = new Map();
  state.currentSongMetadata = { title: 'Licensed Song', artists: ['Writer'], ccliSongNumber: '111' };

  try {
    const desktop = createTrackedClient('socket-desktop', { type: 'desktop', purpose: 'control', permissions: ['admin:full'] });
    const output = createTrackedClient('socket-output', { type: 'output1', purpose: 'output1' });
    const stage = createTrackedClient('socket-stage', { type: 'stage', purpose: 'stage-display' });

    setCcliLicenseNumber({ emit() {} }, 'License #7654321');

    assert.equal(state.ccliLicenseNumber, '7654321');
    const outputUpdate = output.events.find((event) => event.eventName === 'songCreditsUpdate')?.payload;
    assert.equal(outputUpdate.ccliLicenseNumber, '7654321');
    assert.equal(outputUpdate.title, 'Licensed Song');
    assert.equal(stage.events.some((event) => event.eventName === 'songCreditsUpdate'), true);
    assert.equal(desktop.events.some((event) => event.eventName === 'songCreditsUpdate'), false);

    const outputState = buildCurrentState({ type: 'output1', purpose: 'output1', permissions: ['lyrics:read'] });
    assert.equal(outputState.songCredits.ccliLicenseNumber, '7654321');
  } finally {
    state.connectedClients = previousConnectedClients;
    state.ccliLicenseNumber = previousLicence;
    state.currentSongMetadata = previousMetadata;
  }
});

test('setlist loads of .ldsong songs use the strict song format and its credits', () => {
  const previous = {
    connectedClients: state.connectedClients,
    setlistFiles: state.setlistFiles,
    currentLyrics: state.currentLyrics,
    currentLyricsSource: state.currentLyricsSource,
    currentRawLyricsContent: state.currentRawLyricsContent,
    currentLyricsTimestamps: state.currentLyricsTimestamps,
    currentLyricsEnhancedTimestamps: state.currentLyricsEnhancedTimestamps,
    currentLyricsFileName: state.currentLyricsFileName,
    currentSongMetadata: state.currentSongMetadata,
    currentSelectedLine: state.currentSelectedLine,
    currentLyricsSections: state.currentLyricsSections,
    currentLineToSection: state.currentLineToSection,
    liveSafety: state.liveSafety,
  };
  state.connectedClients = new Map();
  state.liveSafety = { enabled: false };
  state.setlistFiles = [
    {
      id: 'structured-song',
      displayName: 'Structured Song',
      originalName: 'Structured Song.ldsong',
      fileType: 'ldsong',
      content: '#LDSONG 1\n# Title: Structured Song\n# CCLI Song Number: 98765\n# Arrangement: Chorus, Chorus\n\n[Chorus]\nShort line one\nShort line two',
      metadata: null,
    },
    {
      id: 'headerless-song',
      displayName: 'Headerless',
      originalName: 'Headerless.ldsong',
      fileType: 'ldsong',
      content: 'A very long line that the text parser would happily split into two separate slides for you',
      metadata: null,
    },
  ];

  try {
    const { handlers, io, socket } = createSocketHarness();
    registerSetlistHandlers({
      io,
      socket,
      hasPermission: () => true,
      clientType: 'desktop',
      deviceId: 'device-test',
      sessionId: 'session-test',
    });

    handlers.get('setlistLoad')?.('structured-song');
    assert.deepEqual(state.currentLyrics.map((line) => (typeof line === 'string' ? line : line.lines)), [
      '[Chorus]',
      ['Short line one', 'Short line two'],
      '[Chorus]',
      ['Short line one', 'Short line two'],
    ]);
    assert.equal(state.currentSongMetadata.ccliSongNumber, '98765');
    assert.equal(state.currentLyricsSource.fileType, 'ldsong');
    assert.equal(state.currentLyricsSections.length, 2);

    handlers.get('setlistLoad')?.('headerless-song');
    assert.equal(state.currentLyrics.length, 1);
  } finally {
    Object.assign(state, previous);
  }
});

test('the preview grid receives display state for every feed it draws, and nothing controller-only', () => {
  const saved = {
    connectedClients: state.connectedClients,
    lyrics: state.currentLyrics,
    selectedLine: state.currentSelectedLine,
    rawLyricsContent: state.currentRawLyricsContent,
    lyricsSource: state.currentLyricsSource,
    outputSettings: state.outputSettings,
    outputEnabled: state.outputEnabled,
    stageSettings: state.currentStageSettings,
    stageMessages: state.currentStageMessages,
    setlistFiles: state.setlistFiles,
  };
  state.connectedClients = new Map();
  state.currentLyrics = ['Line one', 'Line two'];
  state.currentSelectedLine = 1;
  state.currentRawLyricsContent = 'private raw text';
  state.currentLyricsSource = { filePath: 'C:/private/song.txt' };
  state.outputSettings = new Map([['output1', { fontSize: 72 }], ['output3', { fontSize: 40 }]]);
  state.outputEnabled = new Map([['output1', true], ['output3', false]]);
  state.currentStageSettings = { liveFontSize: 120 };
  state.currentStageMessages = [{ text: 'Welcome' }];
  state.setlistFiles = [{ id: 'next', displayName: 'Next', originalName: 'Next.txt', content: 'private' }];

  try {
    const previewInfo = { type: 'output-discovery', purpose: 'preview', permissions: ['lyrics:read'] };
    const current = buildCurrentState(previewInfo);
    assert.deepEqual(current.lyrics, ['Line one', 'Line two']);
    assert.equal(current.selectedLine, 1);
    assert.deepEqual(current.output1Settings, { fontSize: 72 });
    assert.deepEqual(current.output3Settings, { fontSize: 40 });
    assert.equal(current.output3Enabled, false);
    assert.deepEqual(current.stageSettings, { liveFontSize: 120 });
    assert.deepEqual(current.stageMessages, [{ text: 'Welcome' }]);
    assert.ok(current.stageTimerState);
    assert.ok(current.previewSettings);
    assert.equal(Object.hasOwn(current, 'rawLyricsContent'), false);
    assert.equal(Object.hasOwn(current, 'lyricsSource'), false);
    assert.equal(Object.hasOwn(current, 'lyricsSections'), false);
    assert.equal(JSON.stringify(current).includes('private'), false);

    const periodic = buildPeriodicState(previewInfo);
    assert.equal(periodic.selectedLine, 1);
    assert.deepEqual(periodic.output3Settings, { fontSize: 40 });
    assert.ok(periodic.stageTimerState);
    assert.ok(periodic.previewSettings);
    assert.equal(Object.hasOwn(periodic, 'lyrics'), false);

    const preview = createTrackedClient('socket-preview-grid', { type: 'output-discovery', purpose: 'preview' });
    const discovery = createTrackedClient('socket-plain-discovery', { type: 'output-discovery', purpose: 'output-discovery' });

    emitLyricsLoad(null, { lyrics: ['A'], fileName: 'Song', rawLyricsContent: 'private raw text' });
    emitIndividualOutputEvent(null, 'styleUpdate', { output: 'output2', settings: { fontSize: 60 } });
    emitIndividualOutputEvent(null, 'styleUpdate', { output: 'stage', settings: { liveFontSize: 90 } });
    emitStageTimerUpdate(null, { running: false });
    emitStageMessagesUpdate(null, [{ text: 'Hello' }]);
    emitSetlistUpdate(null, state.setlistFiles);

    const received = preview.events.map((event) => event.eventName);
    assert.deepEqual(received, ['lyricsLoad', 'styleUpdate', 'styleUpdate', 'stageTimerUpdate', 'stageMessagesUpdate', 'setlistUpdate']);
    assert.equal(JSON.stringify(preview.events).includes('private'), false);
    assert.equal(discovery.events.length, 0);
  } finally {
    state.connectedClients = saved.connectedClients;
    state.currentLyrics = saved.lyrics;
    state.currentSelectedLine = saved.selectedLine;
    state.currentRawLyricsContent = saved.rawLyricsContent;
    state.currentLyricsSource = saved.lyricsSource;
    state.outputSettings = saved.outputSettings;
    state.outputEnabled = saved.outputEnabled;
    state.currentStageSettings = saved.stageSettings;
    state.currentStageMessages = saved.stageMessages;
    state.setlistFiles = saved.setlistFiles;
  }
});
