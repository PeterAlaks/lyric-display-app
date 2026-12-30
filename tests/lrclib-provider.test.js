import assert from 'node:assert/strict';
import test from 'node:test';
import { getLyrics, search } from '../main/lyricsProviders/providers/lrclib.js';

const jsonResponse = (body, { ok = true, status = 200 } = {}) => ({
  ok,
  status,
  json: async () => body,
  text: async () => typeof body === 'string' ? body : JSON.stringify(body),
});

test('LRCLIB getLyrics fetches by result id when lrcId is available', async () => {
  const urls = [];
  const lyric = await getLyrics({
    payload: {
      lrcId: 2589376,
      artist: 'Sinach',
      title: 'Way Maker',
    },
  }, {
    fetchImpl: async (url) => {
      urls.push(url);
      return jsonResponse({
        trackName: 'Way Maker',
        artistName: 'Sinach',
        plainLyrics: 'You are here',
        syncedLyrics: '',
        duration: 272,
        instrumental: false,
      });
    },
  });

  assert.equal(urls.length, 1);
  assert.equal(urls[0], 'https://lrclib.net/api/get/2589376');
  assert.equal(lyric.title, 'Way Maker');
  assert.equal(lyric.artist, 'Sinach');
  assert.equal(lyric.content, 'You are here');
});

test('LRCLIB getLyrics falls back to artist and title when id lookup fails', async () => {
  const urls = [];
  const lyric = await getLyrics({
    payload: {
      lrcId: 111,
      artist: 'Sinach',
      title: 'Way Maker',
      album: 'Way Maker - Single',
      duration: 272,
    },
  }, {
    fetchImpl: async (url) => {
      urls.push(url);
      if (url.endsWith('/get/111')) {
        return jsonResponse('not found', { ok: false, status: 404 });
      }
      return jsonResponse({
        trackName: 'Way Maker',
        artistName: 'Sinach',
        plainLyrics: 'I worship You',
        syncedLyrics: '',
        duration: 272,
        instrumental: false,
      });
    },
  });

  assert.equal(urls.length, 2);
  assert.equal(urls[0], 'https://lrclib.net/api/get/111');
  assert.ok(urls[1].startsWith('https://lrclib.net/api/get?'));
  assert.ok(urls[1].includes('track_name=Way+Maker'));
  assert.ok(urls[1].includes('artist_name=Sinach'));
  assert.equal(lyric.content, 'I worship You');
});

const track = (overrides = {}) => ({
  id: 1,
  trackName: 'Way Maker',
  artistName: 'Sinach',
  albumName: 'Way Maker',
  duration: 306,
  instrumental: false,
  plainLyrics: 'You are here\nMoving in our midst\n\nI worship You',
  syncedLyrics: '[00:01.00] You are here\n[00:04.00] Moving in our midst',
  ...overrides,
});

test('LRCLIB search reports which lyrics each result has and previews them', async () => {
  const response = await search('Way Maker', {
    fetchImpl: async () => jsonResponse([
      track(),
      track({ id: 2, syncedLyrics: null }),
      track({ id: 3, plainLyrics: null }),
    ]),
  });

  assert.deepEqual(response.results.map((item) => item.metadata.hasSyncedLyrics), [true, false, true]);
  assert.deepEqual(response.results.map((item) => item.metadata.hasPlainLyrics), [true, true, false]);
  assert.deepEqual(response.results.map((item) => item.snippet), Array(3).fill('You are here / Moving in our midst'));
});

test('LRCLIB search leaves out entries that have no lyrics to import', async () => {
  const response = await search('Way Maker', {
    limit: 1,
    fetchImpl: async () => jsonResponse([
      track({ id: 1, instrumental: true, plainLyrics: null, syncedLyrics: null }),
      track({ id: 2 }),
    ]),
  });

  assert.deepEqual(response.results.map((item) => item.id), ['lrclib:2']);
});

test('LRCLIB search retries without connecting words when they hide the song', async () => {
  const queries = [];
  const response = await search('way maker by sinach', {
    fetchImpl: async (url) => {
      const query = new URL(url).searchParams.get('q');
      queries.push(query);
      return jsonResponse(query === 'way maker sinach' ? [track({ id: 7 })] : []);
    },
  });

  assert.deepEqual(queries, ['way maker by sinach', 'way maker sinach']);
  assert.deepEqual(response.results.map((item) => item.id), ['lrclib:7']);
  assert.deepEqual(response.errors, []);
});

test('LRCLIB search writes large numbers the way titles do', async () => {
  const queries = [];
  await search('10000 reasons', {
    fetchImpl: async (url) => {
      queries.push(new URL(url).searchParams.get('q'));
      return jsonResponse([track({ id: 1 }), track({ id: 2 }), track({ id: 3 })]);
    },
  });

  assert.deepEqual(queries, ['10,000 reasons']);
});

test('LRCLIB getLyrics reuses the lyrics that came with the search result', async () => {
  const { results: [result] } = await search('Way Maker', {
    fetchImpl: async () => jsonResponse([track({ id: 900 })]),
  });
  const lyric = await getLyrics({ payload: result.payload }, {
    fetchImpl: async () => assert.fail('the lyrics were already downloaded'),
  });

  assert.match(lyric.content, /^\[00:01\.00\] You are here/);
  assert.equal(lyric.album, 'Way Maker');
});

test('LRCLIB getLyrics marks missing lyrics apart from provider failures', async () => {
  const getWithStatus = (status) => getLyrics({ payload: { lrcId: 901 } }, {
    fetchImpl: async () => jsonResponse('<html>error</html>', { ok: false, status }),
  });

  await assert.rejects(getWithStatus(404), { code: 'LYRICS_NOT_FOUND' });
  await assert.rejects(getWithStatus(500), (error) => error.code === undefined && !error.message.includes('<html>'));
});
