import fs from 'fs/promises';
import path from 'path';
import { isStorageCapacityError, toStorageWriteFailure } from '../../shared/storageErrors.js';
import { state, registerOutputs } from './state.js';
import { validatePersistedSetlistFiles } from './setlistValidation.js';

const SESSION_FILE_NAME = 'realtime-session-state.json';
const SAVE_DEBOUNCE_MS = 250;
export const CURRENT_SESSION_SCHEMA_VERSION = 1;

let sessionFilePath = null;
let saveTimer = null;
let saveInFlight = null;
let saveQueued = false;
let lastStorageFailureNoticeAt = 0;

const notifyStorageFailure = (error) => {
  if (!isStorageCapacityError(error) || typeof process.send !== 'function') return;
  const now = Date.now();
  if (now - lastStorageFailureNoticeAt < 60_000) return;
  lastStorageFailureNoticeAt = now;
  const failure = toStorageWriteFailure(error, { subject: 'session changes' });
  try {
    process.send({
      type: 'storage-write-failed',
      operation: 'session-persistence',
      ...failure,
    });
  } catch {
  }
};
let sessionAppId = null;

const mapToObject = (map) => Object.fromEntries(map instanceof Map ? map.entries() : []);

const objectToMap = (value, fallback = []) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return new Map(fallback);
  }
  return new Map(Object.entries(value));
};

export const sanitizePersistedStageTimerState = (timerState) => {
  if (!timerState || typeof timerState !== 'object' || Array.isArray(timerState)) {
    return timerState;
  }

  const status = typeof timerState.status === 'string' ? timerState.status : '';
  const isActiveRuntime = Boolean(timerState.running)
    || Boolean(timerState.paused)
    || status === 'running'
    || status === 'paused';

  if (!isActiveRuntime) return timerState;

  return {
    ...timerState,
    status: 'idle',
    running: false,
    paused: false,
    finished: false,
    phase: 'timer',
    durationMs: 0,
    startTime: null,
    endTime: null,
    targetTime: null,
    elapsedBeforePauseMs: 0,
    pausedRemainingMs: null,
    remaining: null,
    overrunStartedAt: null,
    sets: [],
    activeSetIndex: 0,
    scheduleRunId: '',
    scheduleEventStartTime: '',
    scheduleEventDate: '',
    scheduleScheduledStartAt: null,
    scheduleStartedAt: null,
    scheduleJoinedAt: null,
    scheduleReconciled: false,
    scheduleReconciliationHold: false,
    schedulePausedOverrunMs: 0,
    scheduleAssumedCompletedIds: [],
    updatedAt: Date.now(),
  };
};

export const createSessionSnapshot = ({ appSessionId = sessionAppId } = {}) => ({
  version: CURRENT_SESSION_SCHEMA_VERSION,
  savedAt: Date.now(),
  appSessionId: appSessionId || null,
  currentLyrics: Array.isArray(state.currentLyrics) ? state.currentLyrics : [],
  currentLyricsTimestamps: Array.isArray(state.currentLyricsTimestamps) ? state.currentLyricsTimestamps : [],
  currentLyricsEnhancedTimestamps: Array.isArray(state.currentLyricsEnhancedTimestamps) ? state.currentLyricsEnhancedTimestamps : [],
  currentLyricsFileName: state.currentLyricsFileName || '',
  currentRawLyricsContent: state.currentRawLyricsContent || '',
  currentLyricsSource: state.currentLyricsSource || null,
  currentSongMetadata: state.currentSongMetadata || null,
  currentSelectedLine: Number.isInteger(state.currentSelectedLine) ? state.currentSelectedLine : null,
  currentLyricsSections: Array.isArray(state.currentLyricsSections) ? state.currentLyricsSections : [],
  currentLineToSection: state.currentLineToSection || {},
  outputSettings: mapToObject(state.outputSettings),
  outputEnabled: mapToObject(state.outputEnabled),
  currentStageSettings: state.currentStageSettings || {},
  currentIsOutputOn: Boolean(state.currentIsOutputOn),
  currentStageEnabled: state.currentStageEnabled !== false,
  // A running timer is wall-clock anchored, so it can resume after a backend restart in
  // the same app session; a snapshot without a session can only be restored as idle.
  currentStageTimerState: appSessionId
    ? state.currentStageTimerState || null
    : sanitizePersistedStageTimerState(state.currentStageTimerState || null),
  currentStageMessages: Array.isArray(state.currentStageMessages) ? state.currentStageMessages : [],
  setlistFiles: appSessionId && Array.isArray(state.setlistFiles) ? state.setlistFiles : [],
  registeredOutputs: Array.from(state.registeredOutputs || []),
  liveSafety: state.liveSafety || null,
});

export const migrateSessionSnapshot = (snapshot) => {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    return { valid: false, error: 'Invalid realtime session snapshot' };
  }

  const sourceVersion = snapshot.version == null ? 0 : Number(snapshot.version);
  if (!Number.isInteger(sourceVersion) || sourceVersion < 0) {
    return { valid: false, error: 'Invalid realtime session schema version' };
  }
  if (sourceVersion > CURRENT_SESSION_SCHEMA_VERSION) {
    return {
      valid: false,
      futureVersion: true,
      error: `Realtime session schema ${sourceVersion} requires a newer LyricDisplay version`,
    };
  }

  return {
    valid: true,
    migrated: sourceVersion !== CURRENT_SESSION_SCHEMA_VERSION,
    sourceVersion,
    snapshot: sourceVersion === CURRENT_SESSION_SCHEMA_VERSION
      ? snapshot
      : { ...snapshot, version: CURRENT_SESSION_SCHEMA_VERSION },
  };
};

export const applySessionSnapshot = (snapshot, { appSessionId = sessionAppId } = {}) => {
  const migration = migrateSessionSnapshot(snapshot);
  if (!migration.valid) {
    console.warn(`[SessionPersistence] ${migration.error}; snapshot was not applied`);
    return false;
  }
  snapshot = migration.snapshot;

  state.currentLyrics = Array.isArray(snapshot.currentLyrics) ? snapshot.currentLyrics : [];
  state.currentLyricsTimestamps = Array.isArray(snapshot.currentLyricsTimestamps) ? snapshot.currentLyricsTimestamps : [];
  state.currentLyricsEnhancedTimestamps = Array.isArray(snapshot.currentLyricsEnhancedTimestamps) ? snapshot.currentLyricsEnhancedTimestamps : [];
  state.currentLyricsFileName = typeof snapshot.currentLyricsFileName === 'string' ? snapshot.currentLyricsFileName : '';
  state.currentRawLyricsContent = typeof snapshot.currentRawLyricsContent === 'string' ? snapshot.currentRawLyricsContent : '';
  state.currentLyricsSource = snapshot.currentLyricsSource && typeof snapshot.currentLyricsSource === 'object'
    ? snapshot.currentLyricsSource
    : {
      content: state.currentRawLyricsContent || '',
      fileType: 'txt',
      filePath: null,
      fileName: state.currentLyricsFileName || '',
    };
  state.currentSongMetadata = snapshot.currentSongMetadata && typeof snapshot.currentSongMetadata === 'object'
    ? snapshot.currentSongMetadata
    : state.currentSongMetadata;
  state.currentSelectedLine = Number.isInteger(snapshot.currentSelectedLine) ? snapshot.currentSelectedLine : null;
  state.currentLyricsSections = Array.isArray(snapshot.currentLyricsSections) ? snapshot.currentLyricsSections : [];
  state.currentLineToSection = snapshot.currentLineToSection && typeof snapshot.currentLineToSection === 'object'
    ? snapshot.currentLineToSection
    : {};
  state.outputSettings = objectToMap(snapshot.outputSettings, [['output1', {}], ['output2', {}]]);
  state.outputEnabled = objectToMap(snapshot.outputEnabled, [['output1', true], ['output2', true]]);
  state.currentStageSettings = snapshot.currentStageSettings && typeof snapshot.currentStageSettings === 'object'
    ? snapshot.currentStageSettings
    : {};
  state.currentIsOutputOn = typeof snapshot.currentIsOutputOn === 'boolean' ? snapshot.currentIsOutputOn : false;
  state.currentStageEnabled = typeof snapshot.currentStageEnabled === 'boolean' ? snapshot.currentStageEnabled : true;
  const isSameAppSession = Boolean(snapshot.appSessionId && appSessionId && snapshot.appSessionId === appSessionId);
  state.currentStageTimerState = snapshot.currentStageTimerState && typeof snapshot.currentStageTimerState === 'object'
    ? (isSameAppSession ? snapshot.currentStageTimerState : sanitizePersistedStageTimerState(snapshot.currentStageTimerState))
    : state.currentStageTimerState;
  state.currentStageMessages = Array.isArray(snapshot.currentStageMessages) ? snapshot.currentStageMessages : [];
  const persistedSetlist = isSameAppSession
    ? validatePersistedSetlistFiles(snapshot.setlistFiles)
    : { valid: true, files: [] };
  state.setlistFiles = persistedSetlist.valid ? persistedSetlist.files : [];
  if (Array.isArray(snapshot.registeredOutputs)) {
    registerOutputs(snapshot.registeredOutputs);
    for (const [outputId, settings] of objectToMap(snapshot.outputSettings)) {
      if (state.registeredOutputs.has(outputId)) {
        state.outputSettings.set(outputId, settings || {});
      }
    }
    for (const [outputId, enabled] of objectToMap(snapshot.outputEnabled)) {
      if (state.registeredOutputs.has(outputId)) {
        state.outputEnabled.set(outputId, enabled !== false);
      }
    }
  }
  for (const outputId of Array.from(state.outputSettings.keys())) {
    if (!state.registeredOutputs.has(outputId)) state.outputSettings.delete(outputId);
  }
  for (const outputId of Array.from(state.outputEnabled.keys())) {
    if (!state.registeredOutputs.has(outputId)) state.outputEnabled.delete(outputId);
  }
  if (snapshot.liveSafety && typeof snapshot.liveSafety === 'object') {
    state.liveSafety = {
      enabled: Boolean(snapshot.liveSafety.enabled),
      updatedAt: snapshot.liveSafety.updatedAt || null,
      updatedBy: snapshot.liveSafety.updatedBy || null,
    };
  }

  state.sessionAuthority = {
    snapshotLoaded: true,
    initialized: true,
  };

  return true;
};

export async function loadPersistedSessionState({ dataRoot, appSessionId = process.env.LYRICDISPLAY_APP_SESSION_ID || null } = {}) {
  if (!dataRoot) return false;

  sessionAppId = appSessionId;
  sessionFilePath = path.join(dataRoot, SESSION_FILE_NAME);

  try {
    const raw = await fs.readFile(sessionFilePath, 'utf8');
    const snapshot = JSON.parse(raw);
    const applied = applySessionSnapshot(snapshot, { appSessionId });
    if (applied) {
      console.log(`Loaded persisted realtime session state from ${sessionFilePath}`);
    }
    return applied;
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      console.warn('Failed to load persisted realtime session state:', error);
    }
    return false;
  }
}

async function writeSnapshot() {
  if (!sessionFilePath) return;
  if (saveInFlight) {
    saveQueued = true;
    return;
  }

  saveInFlight = (async () => {
    const snapshot = createSessionSnapshot();
    await fs.mkdir(path.dirname(sessionFilePath), { recursive: true });
    const tmpPath = `${sessionFilePath}.${process.pid}.tmp`;
    try {
      await fs.writeFile(tmpPath, JSON.stringify(snapshot), 'utf8');
      await fs.rename(tmpPath, sessionFilePath);
    } finally {
      await fs.rm(tmpPath, { force: true }).catch(() => {});
    }
  })();

  try {
    await saveInFlight;
  } catch (error) {
    console.warn('Failed to persist realtime session state:', error);
    notifyStorageFailure(error);
  } finally {
    saveInFlight = null;
    if (saveQueued) {
      saveQueued = false;
      schedulePersistSessionState();
    }
  }
}

export function schedulePersistSessionState() {
  state.sessionAuthority = {
    snapshotLoaded: Boolean(state.sessionAuthority?.snapshotLoaded),
    initialized: true,
  };
  if (!sessionFilePath) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    writeSnapshot();
  }, SAVE_DEBOUNCE_MS);
  saveTimer.unref?.();
}

/** Write any change still waiting on the save debounce, for use just before the backend exits. */
export async function flushPersistedSessionState() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (saveInFlight) await saveInFlight.catch(() => {});
    await writeSnapshot();
  } else if (saveInFlight) {
    await saveInFlight.catch(() => {});
  }
}
