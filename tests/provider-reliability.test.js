import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after, afterEach } from 'node:test';
import { fetchWithTimeout } from '../main/lyricsProviders/fetchWithTimeout.js';
import {
  createTimedAbortController,
  getCircuitState,
  getProviderSearchTimeout,
  normalizeSearchMode,
  recordProviderHealth,
} from '../main/lyricsProviders/providerReliability.js';
import { classifyError } from '../src/utils/errorClassification.js';

// Provider health is saved to disk, so point it at a folder of its own before the module loads.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyricdisplay-providers-'));
process.env.LYRICDISPLAY_DATA_DIR = dataDir;
const { fetchLyricsByProvider, searchAllProviders } = await import('../main/lyricsProviders/index.js');

const realFetch = globalThis.fetch;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const providerMeta = (response, id) => response.meta.providers.find((provider) => provider.id === id);
const lrclibTrack = (id, trackName, artistName = 'Sinach') => ({
  id, trackName, artistName, albumName: '', duration: 300, plainLyrics: 'You are here', syncedLyrics: null,
});

// Serves LRCLIB and Lyrics.ovh from the test and records the requests they receive.
const stubProviders = ({ lrclib = () => Response.json([]), lyricsOvh = () => Response.json({ data: [] }) } = {}) => {
  const requests = [];
  globalThis.fetch = async (url, options = {}) => {
    const request = { url: String(url), aborted: false };
    requests.push(request);
    options.signal?.addEventListener('abort', () => { request.aborted = true; });
    return String(url).includes('lrclib.net') ? lrclib(options, request) : lyricsOvh(options, request);
  };
  return { countFor: (host) => requests.filter(({ url }) => url.includes(host)).length, requests };
};
const untilAborted = ({ signal }) => new Promise((_resolve, reject) => {
  signal.addEventListener('abort', () => reject(signal.reason), { once: true });
});

afterEach(() => { globalThis.fetch = realFetch; });
after(async () => {
  await wait(1100);
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('provider reliability opens circuit after repeated failures and resets after success', () => {
  const now = 1_000_000;
  let health = null;

  health = recordProviderHealth(health, { errors: ['timeout'], now });
  assert.equal(getCircuitState(health, now).open, false);

  health = recordProviderHealth(health, { errors: ['502'], now: now + 1 });
  assert.equal(getCircuitState(health, now + 1).open, false);

  health = recordProviderHealth(health, { errors: ['timeout'], now: now + 2 });
  const circuit = getCircuitState(health, now + 2);
  assert.equal(circuit.open, true);
  assert.ok(circuit.openUntil > now + 2);

  health = recordProviderHealth(health, { duration: 250, errors: [], now: now + 3 });
  assert.equal(health.consecutiveFailures, 0);
  assert.equal(getCircuitState(health, now + 3).open, false);
});

test('provider reliability chooses mode and timeout budgets', () => {
  assert.equal(normalizeSearchMode({ limit: 10 }), 'suggestions');
  assert.equal(normalizeSearchMode({ limit: 25 }), 'full');
  assert.equal(normalizeSearchMode({ mode: 'full', limit: 10 }), 'full');
  assert.equal(getProviderSearchTimeout('lyricsOvh', 'suggestions'), 6000);
  assert.equal(getProviderSearchTimeout('lrclib', 'suggestions'), 15000);
  assert.equal(getProviderSearchTimeout('lrclib', 'full'), 15000);
});

test('timed abort controller aborts with timeout reason', async () => {
  const timed = createTimedAbortController(null, 5);
  await new Promise((resolve) => setTimeout(resolve, 15));

  assert.equal(timed.signal.aborted, true);
  assert.equal(timed.signal.reason.name, 'TimeoutError');
  timed.cancel();
});

test('timed abort controller follows parent cancellation', () => {
  const parent = new AbortController();
  const timed = createTimedAbortController(parent.signal, 1000);
  const reason = Object.assign(new Error('cancelled by caller'), { name: 'AbortError' });

  parent.abort(reason);

  assert.equal(timed.signal.aborted, true);
  assert.equal(timed.signal.reason, reason);
  timed.cancel();
});

test('fetchWithTimeout times out when the body stalls after the headers arrive', async () => {
  globalThis.fetch = async (_url, { signal }) => new Response(new ReadableStream({
    start(controller) {
      signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
    },
  }));

  await assert.rejects(fetchWithTimeout('https://lrclib.net/api/search', {}, 20), /timeout after 20ms/);
});

test('a search cancelled while typing is not recorded as a provider success or failure', async () => {
  stubProviders({ lrclib: untilAborted });
  const controller = new AbortController();
  const partials = [];
  const search = searchAllProviders('cancelled query', {
    signal: controller.signal,
    onPartialResults: (partial) => partials.push(partial),
  });
  await wait(20);
  const partialsBeforeCancel = partials.length;
  controller.abort(Object.assign(new Error('cancelled'), { name: 'AbortError' }));

  await assert.rejects(search, { name: 'AbortError' });
  await wait(500);
  assert.equal(partials.length, partialsBeforeCancel);

  stubProviders();
  const next = await searchAllProviders('query after cancelling');
  assert.equal(providerMeta(next, 'lrclib').health.requests, 1);
});

test('a full search joins the suggestion request already running for the same words', async () => {
  let respond;
  const { countFor } = stubProviders({ lrclib: () => new Promise((resolve) => { respond = resolve; }) });
  const suggestions = new AbortController();
  const typing = searchAllProviders('Way Maker Joined', { mode: 'suggestions', signal: suggestions.signal });
  await wait(10);
  const full = searchAllProviders('way maker  joined', { mode: 'full', limit: 25 });
  suggestions.abort(Object.assign(new Error('cancelled'), { name: 'AbortError' }));
  await assert.rejects(typing, { name: 'AbortError' });
  respond(Response.json([lrclibTrack(1, 'Way Maker')]));

  assert.equal((await full).results[0].id, 'lrclib:1');
  assert.equal(countFor('lrclib.net'), 1);

  // Searching the same words again needs no request at all.
  await searchAllProviders('way maker joined', { mode: 'full', limit: 25 });
  assert.equal(countFor('lrclib.net'), 1);
});

test('failed providers are reported straight away and tried again on the next search', async () => {
  let lrclibResponse = () => new Response('', { status: 500 });
  let releaseLyricsOvh;
  const { countFor } = stubProviders({
    lrclib: () => lrclibResponse(),
    lyricsOvh: () => new Promise((resolve) => { releaseLyricsOvh = () => resolve(Response.json({ data: [] })); }),
  });
  const partials = [];
  const search = searchAllProviders('retry me', { onPartialResults: (partial) => partials.push(partial) });
  await wait(20);
  assert.match(providerMeta(partials.at(-1), 'lrclib').errors[0], /500/);
  releaseLyricsOvh();
  await search;

  lrclibResponse = () => Response.json([lrclibTrack(5, 'Retry Me')]);
  const retried = await searchAllProviders('retry me');
  assert.equal(retried.results[0].id, 'lrclib:5');
  assert.equal(countFor('lyrics.ovh'), 1);
});

test('a paused provider is skipped while typing but tried when the user searches', async () => {
  const { countFor } = stubProviders({ lrclib: () => new Response('', { status: 503 }) });
  for (const query of ['down one', 'down two', 'down three']) await searchAllProviders(query);
  assert.equal(countFor('lrclib.net'), 3);

  const typed = await searchAllProviders('down four', { mode: 'suggestions' });
  assert.equal(providerMeta(typed, 'lrclib').skipped, true);
  assert.equal(countFor('lrclib.net'), 3);

  stubProviders({ lrclib: () => Response.json([lrclibTrack(9, 'Down Four')]) });
  const searched = await searchAllProviders('down four', { mode: 'full', limit: 25 });
  assert.equal(searched.results[0].id, 'lrclib:9');
  assert.equal(providerMeta(searched, 'lrclib').health.consecutiveFailures, 0);
});

test('offline searches use the bundled hymnal and leave the online providers alone', async () => {
  const { requests } = stubProviders();
  const response = await searchAllProviders('Blessed Assurance', { mode: 'full', limit: 25, offline: true });

  assert.equal(response.results[0].title, 'Blessed Assurance');
  assert.equal(requests.length, 0);
  assert.equal(providerMeta(response, 'lrclib').offline, true);
  assert.deepEqual(providerMeta(response, 'lrclib').errors, []);
});

test('songs a provider has no lyrics for do not count as provider failures', async () => {
  stubProviders({ lyricsOvh: () => Response.json({ error: 'No lyrics found' }, { status: 404 }) });
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await assert.rejects(fetchLyricsByProvider('lyricsOvh', { artist: 'Sinach', title: 'Way Maker' }), { code: 'LYRICS_NOT_FOUND' });
  }

  stubProviders();
  const response = await searchAllProviders('after missing lyrics');
  assert.equal(providerMeta(response, 'lyricsOvh').skipped, false);
  assert.equal(providerMeta(response, 'lyricsOvh').health.consecutiveFailures, 0);
});

test('provider errors are explained by what went wrong', () => {
  const typeOf = (message) => classifyError(new Error(message)).type;

  assert.equal(typeOf('Lyrics.ovh does not have lyrics for this song.'), 'not_found');
  assert.equal(typeOf('LRCLIB could not find lyrics for this song.'), 'not_found');
  assert.equal(typeOf('Could not connect to lrclib.net'), 'network');
  assert.equal(typeOf('Request timeout after 10000ms'), 'timeout');
  assert.equal(typeOf('lyrics.ovh lyrics request failed: 502'), 'service_unavailable');
  assert.equal(typeOf('LRCLIB lyrics request failed: 500'), 'server_error');
});
