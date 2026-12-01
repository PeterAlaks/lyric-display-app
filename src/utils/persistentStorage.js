import { isPassiveDisplayPath } from '../../shared/outputRegistry.js';
import { recordPersistQueued, recordPersistSkipped, recordPersistWrite } from './runtimeDiagnostics.js';

export const getPersistentStorage = () => {
  if (typeof window === 'undefined') return undefined;

  const nativeStorage = window.electronAPI?.persistentStorage;
  if (
    nativeStorage
    && typeof nativeStorage.getItem === 'function'
    && typeof nativeStorage.setItem === 'function'
    && typeof nativeStorage.removeItem === 'function'
  ) {
    return nativeStorage;
  }

  try {
    return window.localStorage || undefined;
  } catch {
    return undefined;
  }
};

export const readPersistentStorageItem = (key) => {
  try {
    return getPersistentStorage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
};

export const writePersistentStorageItem = (key, value) => {
  try {
    const storage = getPersistentStorage();
    if (!storage) return false;
    storage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
};

export const removePersistentStorageItem = (key) => {
  try {
    const storage = getPersistentStorage();
    if (!storage) return false;
    storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
};

const getWindowRoutePath = (location) => {
  const hash = String(location?.hash || '');
  if (hash.startsWith('#/')) return hash.slice(1).split('?')[0];
  return String(location?.pathname || '/');
};

/**
 * Display windows inside the desktop app share the control window's storage, so their own
 * (often stale) store copy must never be written over it. Browser sources on other machines
 * have separate storage and keep persisting their copy as a first-paint cache.
 */
export const isLocalPassiveDisplayWindow = (win = typeof window === 'undefined' ? undefined : window) => {
  if (!win) return false;
  const path = getWindowRoutePath(win.location);
  if (!isPassiveDisplayPath(path)) return false;
  // The video export frame has no preload, but it only ever runs inside the app.
  return Boolean(win.electronAPI) || path.replace(/\/+$/, '') === '/lyric-video-export-frame';
};

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const parseStoredValue = (raw) => {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

const stringifyValue = (value) => {
  try {
    return JSON.stringify(value) ?? 'undefined';
  } catch {
    return null;
  }
};

/**
 * zustand persist storage that writes at most once per burst and only the keys this window
 * changed, merged into whatever other windows stored meanwhile.
 *
 * zustand calls setItem after every set(), even when nothing changed. Writing the whole store
 * each time serialized the lyrics, sections and every output's settings on every update and
 * handed the full value to every same-origin window as a storage event, which held it in native
 * memory until the next garbage collection.
 */
export const createCoalescedPersistStorage = ({
  getStorage = getPersistentStorage,
  canWrite = () => true,
  flushDelayMs = 400,
  maxWaitMs = 2000,
  now = () => Date.now(),
  setTimeoutFn = (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
  clearTimeoutFn = (handle) => globalThis.clearTimeout(handle),
  flushOnPageHide = true,
} = {}) => {
  const pendingByName = new Map();
  const persistedByName = new Map();
  let flushTimer = null;

  const getPersisted = (name) => {
    if (!persistedByName.has(name)) {
      persistedByName.set(name, { refs: new Map(), json: new Map() });
    }
    return persistedByName.get(name);
  };

  const resolveStorage = () => {
    try {
      return getStorage() || null;
    } catch {
      return null;
    }
  };

  const rememberStoredState = (name, state) => {
    const persisted = getPersisted(name);
    persisted.refs.clear();
    persisted.json.clear();
    if (!isPlainObject(state)) return;
    for (const [key, value] of Object.entries(state)) {
      persisted.json.set(key, stringifyValue(value));
    }
  };

  const flushName = (name) => {
    const pending = pendingByName.get(name);
    pendingByName.delete(name);
    if (!pending || !canWrite()) return false;
    const nextState = pending.value?.state;
    const storage = resolveStorage();
    if (!storage || !isPlainObject(nextState)) return false;

    const persisted = getPersisted(name);
    const changed = new Map();
    for (const [key, value] of Object.entries(nextState)) {
      // Store updates are immutable, so an untouched slice keeps its reference.
      if (persisted.refs.has(key) && persisted.refs.get(key) === value) continue;
      persisted.refs.set(key, value);
      const json = stringifyValue(value);
      if (json !== null && persisted.json.get(key) === json) continue;
      changed.set(key, { value, json });
    }
    const removed = [...persisted.json.keys()].filter((key) => !Object.hasOwn(nextState, key));

    if (changed.size === 0 && removed.length === 0) {
      recordPersistSkipped();
      return false;
    }

    try {
      const stored = parseStoredValue(storage.getItem(name));
      const mergedState = isPlainObject(stored?.state) ? { ...stored.state } : {};
      changed.forEach(({ value }, key) => { mergedState[key] = value; });
      removed.forEach((key) => { delete mergedState[key]; });

      const serialized = JSON.stringify({
        state: mergedState,
        version: pending.value?.version ?? stored?.version ?? 0,
      });
      storage.setItem(name, serialized);
      recordPersistWrite(serialized.length);
    } catch (error) {
      console.warn(`[PersistentStorage] Failed to persist ${name}: ${error?.message || error}`);
      persisted.refs.clear();
      return false;
    }

    changed.forEach(({ json }, key) => { persisted.json.set(key, json); });
    removed.forEach((key) => {
      persisted.json.delete(key);
      persisted.refs.delete(key);
    });
    return true;
  };

  const flush = () => {
    if (flushTimer !== null) {
      clearTimeoutFn(flushTimer);
      flushTimer = null;
    }
    for (const name of [...pendingByName.keys()]) flushName(name);
  };

  const scheduleFlush = () => {
    let deadline = Infinity;
    pendingByName.forEach((pending) => {
      deadline = Math.min(deadline, pending.firstQueuedAt + maxWaitMs);
    });
    const delayMs = Math.max(0, Math.min(flushDelayMs, deadline - now()));
    if (flushTimer !== null) clearTimeoutFn(flushTimer);
    flushTimer = setTimeoutFn(() => {
      flushTimer = null;
      flush();
    }, delayMs);
  };

  if (flushOnPageHide && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
    document.addEventListener?.('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flush();
    });
  }

  return {
    getItem: (name) => {
      const storage = resolveStorage();
      let raw = null;
      try {
        raw = storage?.getItem(name) ?? null;
      } catch {
        raw = null;
      }
      const parsed = parseStoredValue(raw);
      rememberStoredState(name, parsed?.state);
      return parsed;
    },
    setItem: (name, value) => {
      recordPersistQueued();
      const existing = pendingByName.get(name);
      pendingByName.set(name, { value, firstQueuedAt: existing?.firstQueuedAt ?? now() });
      scheduleFlush();
    },
    removeItem: (name) => {
      pendingByName.delete(name);
      persistedByName.delete(name);
      try {
        resolveStorage()?.removeItem(name);
      } catch {
        // Storage can be unavailable in locked-down browser sources.
      }
    },
    flush,
  };
};
