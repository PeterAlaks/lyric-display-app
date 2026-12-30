import { TTLCache } from './cache.js';
import * as lyricsOvh from './providers/lyricsOvh.js';
import * as openHymnal from './providers/openHymnal.js';
import * as lrclib from './providers/lrclib.js';
import { deleteProviderKey, getProviderKey, listProviderKeys, setProviderKey } from '../providerCredentials.js';
import { mergeResults } from './searchAlgorithm.js';
import fs from 'fs';
import path from 'path';
import electron from 'electron';
import '../appIdentity.js';
import {
  computePenaltyFromHealth,
  createAbortError,
  createTimedAbortController,
  getCircuitState,
  getProviderSearchTimeout,
  isLyricsNotFoundError,
  normalizeSearchMode,
  recordProviderHealth,
} from './providerReliability.js';

const { app } = electron || {};

const providers = [
  openHymnal,
  lrclib,
  lyricsOvh,
];

const providerById = new Map(providers.map((mod) => [mod.definition.id, mod]));

// Each provider ranks far better with a full page of candidates to choose from than with only
// the few that will be shown, so every search asks for a page and mergeResults applies the limit.
const PROVIDER_RESULT_LIMIT = 20;
// How long an unwanted request stays open. Switching from suggestions to a full search drops the
// old search just before the new one starts, and the new one should pick up the same request.
const ABANDONED_REQUEST_GRACE_MS = 400;

const providerResponses = new TTLCache({ max: 200, ttlMs: 10 * 60_000 });
const activeProviderRequests = new Map();
const providerHealth = new Map();
let healthStorePath = null;
let pendingHealthSave = null;

function resolveHealthStorePath() {
  if (healthStorePath) return healthStorePath;
  const baseDir =
    process.env.LYRICDISPLAY_DATA_DIR ||
    (() => {
      try { return app?.getPath?.('userData'); } catch { return null; }
    })() ||
    process.cwd();
  healthStorePath = path.join(baseDir, 'providerHealth.json');
  return healthStorePath;
}

function loadProviderHealthFromDisk() {
  const filePath = resolveHealthStorePath();
  try {
    if (!fs.existsSync(filePath)) return;
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (parsed && typeof parsed === 'object') {
      Object.entries(parsed).forEach(([providerId, stats]) => {
        if (stats && typeof stats === 'object') {
          providerHealth.set(providerId, {
            avgDuration: typeof stats.avgDuration === 'number' ? stats.avgDuration : null,
            requests: typeof stats.requests === 'number' ? stats.requests : 0,
            failures: typeof stats.failures === 'number' ? stats.failures : 0,
            consecutiveFailures: typeof stats.consecutiveFailures === 'number' ? stats.consecutiveFailures : 0,
            circuitOpenUntil: typeof stats.circuitOpenUntil === 'number' ? stats.circuitOpenUntil : null,
            lastFailureAt: typeof stats.lastFailureAt === 'number' ? stats.lastFailureAt : null,
          });
        }
      });
    }
  } catch (err) {
    console.warn('[LyricsProvider] Failed to load provider health cache:', err?.message || err);
  }
}

function saveProviderHealthToDisk() {
  const filePath = resolveHealthStorePath();
  try {
    const data = {};
    providerHealth.forEach((stats, providerId) => {
      data[providerId] = stats;
    });
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
  } catch (err) {
    console.warn('[LyricsProvider] Failed to persist provider health cache:', err?.message || err);
  }
}

function scheduleHealthSave() {
  if (pendingHealthSave) return;
  pendingHealthSave = setTimeout(() => {
    pendingHealthSave = null;
    saveProviderHealthToDisk();
  }, 1000);
}

loadProviderHealthFromDisk();

function updateProviderHealth(providerId, { duration = null, errors = [] } = {}) {
  const updated = recordProviderHealth(providerHealth.get(providerId), { duration, errors });
  providerHealth.set(providerId, updated);
  scheduleHealthSave();
  return updated;
}

function getProviderPenaltyMap() {
  const map = new Map();
  const now = Date.now();
  providerHealth.forEach((stats, providerId) => {
    map.set(providerId, computePenaltyFromHealth(stats, now));
  });
  return map;
}

function isOffline() {
  try {
    return electron?.net?.isOnline?.() === false;
  } catch {
    return false;
  }
}

function buildProviderMeta(chunk, providerPenalties) {
  const health = providerHealth.get(chunk.provider.id) || null;
  const circuit = getCircuitState(health);
  return {
    id: chunk.provider.id,
    displayName: chunk.provider.displayName,
    count: chunk.results.length,
    errors: chunk.errors,
    duration: chunk.duration,
    isSlow: chunk.duration > 3000,
    hadErrors: chunk.errors.length > 0,
    penalty: providerPenalties.get(chunk.provider.id) || 0,
    health,
    skipped: Boolean(chunk.skipped),
    offline: Boolean(chunk.offline),
    circuitOpenUntil: circuit.openUntil,
  };
}

function startProviderRequest(mod, query, key, timeoutMs) {
  const { id, displayName } = mod.definition;
  const timed = createTimedAbortController(null, timeoutMs);
  const startedAt = Date.now();
  const request = { timed, waiters: 0, abandonTimer: null, settled: false, promise: null };

  const aborted = new Promise((_resolve, reject) => {
    timed.signal.addEventListener('abort', () => reject(timed.signal.reason), { once: true });
  });

  request.promise = Promise.race([
    mod.search(query, { limit: PROVIDER_RESULT_LIMIT, signal: timed.signal }),
    aborted,
  ]).then(
    (response) => ({
      results: Array.isArray(response?.results) ? response.results : [],
      errors: Array.isArray(response?.errors) ? response.errors : [],
    }),
    (error) => ({ results: [], errors: [error?.message || 'Unknown provider error'] }),
  ).then(({ results, errors }) => {
    // Nobody is waiting any more. An unfinished request says nothing about the provider's health.
    if (timed.signal.reason?.name === 'AbortError') throw timed.signal.reason;

    const duration = Date.now() - startedAt;
    if (errors.length > 0) {
      console.warn(`[LyricsProvider] ${displayName} search failed after ${duration}ms:`, errors[0]);
    } else {
      if (duration > 3000) console.warn(`[LyricsProvider] ${displayName} search took ${duration}ms (SLOW)`);
      providerResponses.set(key, { results, errors });
    }
    updateProviderHealth(id, { duration, errors });
    return { results, errors, duration };
  }).finally(() => {
    request.settled = true;
    timed.cancel();
    clearTimeout(request.abandonTimer);
    if (activeProviderRequests.get(key) === request) activeProviderRequests.delete(key);
  });
  request.promise.catch(() => { /* Every waiter may already have left. */ });

  return request;
}

/**
 * Ask one provider for a query. Searches for the same words share one request and its answer,
 * which only stops early when every search waiting on it has been cancelled.
 */
function requestFromProvider(mod, query, { timeoutMs, signal, skipCache }) {
  const key = `${mod.definition.id}::${query.toLowerCase().replace(/\s+/g, ' ')}`;
  const cached = skipCache ? null : providerResponses.get(key);
  if (cached) return Promise.resolve({ ...cached, duration: 0 });

  let request = activeProviderRequests.get(key);
  if (request) {
    request.timed.extend(timeoutMs);
  } else {
    request = startProviderRequest(mod, query, key, timeoutMs);
    activeProviderRequests.set(key, request);
  }
  request.waiters += 1;
  clearTimeout(request.abandonTimer);

  return new Promise((resolve, reject) => {
    const leave = () => {
      signal?.removeEventListener('abort', handleAbort);
      request.waiters -= 1;
      if (request.waiters > 0 || request.settled) return;
      request.abandonTimer = setTimeout(() => request.timed.abort(), ABANDONED_REQUEST_GRACE_MS);
    };
    const handleAbort = () => {
      leave();
      reject(signal.reason || createAbortError());
    };
    signal?.addEventListener('abort', handleAbort, { once: true });
    request.promise.then((response) => {
      if (signal?.aborted) return;
      leave();
      resolve(response);
    }, (error) => {
      if (signal?.aborted) return;
      leave();
      reject(error);
    });
  });
}

async function searchProvider(mod, query, { mode, offline, signal, skipCache }) {
  const { id, displayName, supportedFeatures } = mod.definition;
  const skippedChunk = { provider: mod.definition, results: [], errors: [], duration: null, skipped: true };

  if (offline && !supportedFeatures?.offline) {
    return { ...skippedChunk, offline: true };
  }

  // Typing should not keep waiting on a provider that is down. A search the user asked for tries
  // it again, so a provider that has recovered is not held back by earlier failures.
  if (mode === 'suggestions' && getCircuitState(providerHealth.get(id)).open) {
    return { ...skippedChunk, errors: [`${displayName} is paused after repeated failures.`] };
  }

  const response = await requestFromProvider(mod, query, {
    timeoutMs: getProviderSearchTimeout(id, mode),
    signal,
    skipCache,
  });
  return {
    provider: mod.definition,
    ...response,
    results: response.results.map((result) => ({ ...result, searchQuery: query })),
  };
}

export const getProviderDefinitions = async () => {
  const keys = await listProviderKeys();
  return providers.map((mod) => {
    const definition = mod.definition;
    return {
      ...definition,
      configured: definition.requiresKey ? Boolean(keys?.[definition.id]) : true,
      metadata: {
        ...(definition.metadata || {}),
      },
    };
  });
};

/**
 * Search every provider and merge what they return.
 * @param {string} query
 * @param {object} options
 * @param {'suggestions' | 'full'} options.mode - Suggestions skip providers that keep failing
 * @param {boolean} options.skipCache - Ask the providers again even if they answered recently
 * @param {boolean} options.offline - Only use providers that work without a connection
 * @param {Function} options.onPartialResults - Called with the merged results so far as each provider finishes
 */
export const searchAllProviders = async (query, {
  limit = 10,
  skipCache = false,
  signal,
  onPartialResults,
  mode,
  offline = isOffline(),
} = {}) => {
  const trimmed = (query || '').trim();
  const searchMode = normalizeSearchMode({ mode, limit });
  if (!trimmed) {
    return {
      results: [],
      meta: {
        providers: providers.map((mod) => ({
          id: mod.definition.id,
          displayName: mod.definition.displayName,
          count: 0,
          errors: [],
          isSlow: false,
          hadErrors: false,
          penalty: 0,
        })),
        search: {
          fallbackApplied: false,
          thresholdApplied: null,
          knownArtistsLoaded: false,
          knownArtistsCount: 0,
          providerPenaltiesApplied: false,
          lowQualityResults: [],
        },
      },
    };
  }

  if (signal?.aborted) {
    throw signal.reason || createAbortError();
  }

  const finishedChunks = new Map();
  const buildPayload = () => {
    // Provider order, not finishing order, so equally ranked results do not swap places at the end.
    const chunks = providers.map((mod) => finishedChunks.get(mod.definition.id)).filter(Boolean);
    const providerPenalties = getProviderPenaltyMap();
    let mergeMeta = null;
    const results = mergeResults(chunks, {
      limit,
      query: trimmed,
      providerPenalties,
      includeDedupDropped: true,
      onMergeMeta: (meta) => { mergeMeta = meta; },
    });
    return {
      results,
      meta: {
        providers: chunks.map((chunk) => buildProviderMeta(chunk, providerPenalties)),
        search: mergeMeta || undefined,
      },
      isComplete: finishedChunks.size === providers.length,
    };
  };

  await Promise.all(providers.map(async (mod) => {
    const chunk = await searchProvider(mod, trimmed, { mode: searchMode, offline, signal, skipCache });
    if (signal?.aborted) return;

    finishedChunks.set(mod.definition.id, chunk);
    if (onPartialResults && finishedChunks.size < providers.length) {
      onPartialResults(buildPayload());
    }
  }));

  if (signal?.aborted) {
    throw signal.reason || createAbortError();
  }
  return buildPayload();
};

export const fetchLyricsByProvider = async (providerId, payload, options = {}) => {
  if (!providerById.has(providerId)) {
    throw new Error(`Unknown lyrics provider: ${providerId}`);
  }

  const mod = providerById.get(providerId);
  if (mod.definition.requiresKey) {
    const key = await getProviderKey(providerId);
    if (!key) {
      throw new Error(`${mod.definition.displayName} API key is missing.`);
    }
  }

  try {
    const start = Date.now();
    const result = await mod.getLyrics({ payload }, options);
    updateProviderHealth(providerId, { duration: Date.now() - start, errors: [] });
    return result;
  } catch (error) {
    // A provider that answers "no lyrics for this song" is working, so only real failures count.
    if (isLyricsNotFoundError(error)) {
      updateProviderHealth(providerId, { duration: null, errors: [] });
    } else if (!isOffline()) {
      updateProviderHealth(providerId, { duration: null, errors: [error?.message || 'lyrics fetch failed'] });
    }
    throw error;
  }
};

export const saveProviderKey = async (providerId, key) => {
  if (!providerById.has(providerId)) {
    throw new Error(`Unknown provider: ${providerId}`);
  }
  await setProviderKey(providerId, key);
};

export const removeProviderKey = async (providerId) => {
  if (!providerById.has(providerId)) return;
  await deleteProviderKey(providerId);
};

export const getProviderKeyState = async (providerId) => {
  if (!providerById.has(providerId)) return null;
  const key = await getProviderKey(providerId);
  return key || null;
};
