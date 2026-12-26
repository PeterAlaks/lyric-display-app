import { TTLCache } from '../cache.js';
import { describeFailedResponse, fetchWithTimeout } from '../fetchWithTimeout.js';
import { createLyricsNotFoundError } from '../providerReliability.js';
import { LYRICS_PROVIDER_USER_AGENT } from '../userAgent.js';

const BASE_URL = 'https://lrclib.net/api';
const SNIPPET_MAX_LENGTH = 140;

// LRCLIB only returns songs that contain every word, and these are often typed around the title
// and artist without being part of either.
const CONNECTING_WORDS = /(^|\s)(?:by|and|feat|featuring|ft|lyrics?)(?=\s|$)/gi;
// Fewer results than this, and the wording of the query may be hiding the song.
const SPARSE_RESULT_COUNT = 3;

// Search already returns complete lyrics. Keeping them makes choosing a result immediate, where
// asking LRCLIB again can take several seconds.
const lyricsById = new TTLCache({ max: 300, ttlMs: 30 * 60_000 });

export const definition = {
    id: 'lrclib',
    displayName: 'LRCLIB',
    description: 'Free synced lyrics database with nearly 3 million lyrics. No API key required.',
    requiresKey: false,
    homepage: 'https://lrclib.net',
    supportedFeatures: {
        suggestions: true,
        search: true,
        lyrics: true,
        syncedLyrics: true,
    },
};

const hasText = (value) => typeof value === 'string' && value.trim().length > 0;

const hasImportableLyrics = (item) => {
    const includesLyrics = item?.plainLyrics !== undefined || item?.syncedLyrics !== undefined;
    if (!includesLyrics) return !item?.instrumental;
    return hasText(item.plainLyrics) || hasText(item.syncedLyrics);
};

const buildSnippet = (item) => {
    const text = hasText(item?.plainLyrics) ? item.plainLyrics : (item?.syncedLyrics || '');
    const opening = text
        .split('\n')
        .map((line) => line.replace(/^(?:\s*\[[^\]]*\])+/, '').trim())
        .filter(Boolean)
        .slice(0, 2)
        .join(' / ');
    return opening.length > SNIPPET_MAX_LENGTH ? `${opening.slice(0, SNIPPET_MAX_LENGTH).trimEnd()}...` : opening;
};

const normalizeTrack = (item) => {
    const artist = item?.artistName || 'Unknown Artist';
    const title = item?.trackName || 'Untitled';
    const album = item?.albumName || '';

    return {
        id: `${definition.id}:${item?.id ?? `${artist}:${title}`}`,
        provider: definition.id,
        title,
        artist,
        album,
        snippet: buildSnippet(item),
        payload: {
            artist,
            title,
            album,
            duration: item?.duration || null,
            lrcId: item?.id || null,
        },
        metadata: {
            instrumental: item?.instrumental ?? false,
            duration: item?.duration ?? null,
            hasSyncedLyrics: hasText(item?.syncedLyrics),
            hasPlainLyrics: hasText(item?.plainLyrics),
        },
    };
};

const rememberLyrics = (item) => {
    if (!item?.id || !(hasText(item.plainLyrics) || hasText(item.syncedLyrics))) return;
    const { trackName, artistName, albumName, duration, instrumental, plainLyrics, syncedLyrics } = item;
    lyricsById.set(String(item.id), { trackName, artistName, albumName, duration, instrumental, plainLyrics, syncedLyrics });
};

// The ways to word a query, best first. LRCLIB reads the usual spelling "10,000 Reasons" as two
// numbers, which "10000" does not match.
const buildQueryVariants = (query) => {
    const grouped = query.replace(/\b\d{5,6}\b/g, (digits) => Number(digits).toLocaleString('en-US'));
    const simplified = grouped.replace(CONNECTING_WORDS, ' ').replace(/\s+/g, ' ').trim();
    return [...new Set([grouped, simplified, query])].filter(Boolean);
};

export async function search(query, { limit = 10, signal, timeoutMs = 15000, fetchImpl = fetch } = {}) {
    if (!query || !query.trim()) {
        return { results: [], errors: [] };
    }

    const fetchFn = fetchImpl === fetch
        ? (requestUrl, options) => fetchWithTimeout(requestUrl, options, timeoutMs + 1000)
        : fetchImpl;
    const fetchTracks = async (words) => {
        const resp = await fetchFn(`${BASE_URL}/search?q=${encodeURIComponent(words)}`, {
            signal,
            headers: {
                'User-Agent': LYRICS_PROVIDER_USER_AGENT,
            },
        });
        if (!resp.ok) {
            throw new Error(`LRCLIB search failed (${resp.status})`);
        }
        const data = await resp.json();
        return Array.isArray(data) ? data.filter(hasImportableLyrics) : [];
    };

    let tracks = [];

    try {
        for (const words of buildQueryVariants(query.trim())) {
            const found = new Set(tracks.map((item) => item.id));
            const more = await fetchTracks(words);
            tracks = [...tracks, ...more.filter((item) => !found.has(item.id))];
            if (tracks.length >= SPARSE_RESULT_COUNT) break;
        }
    } catch (error) {
        if (error.name === 'AbortError') {
            return { results: [], errors: [] };
        }
        if (tracks.length === 0) {
            return { results: [], errors: [error.message || 'LRCLIB search failed'] };
        }
    }

    const items = tracks.slice(0, limit);
    items.forEach(rememberLyrics);
    return { results: items.map(normalizeTrack), errors: [] };
}

export async function getLyrics({ payload }, { signal, fetchImpl = fetch } = {}) {
    if (!payload?.lrcId && (!payload?.artist || !payload?.title)) {
        throw new Error('LRCLIB requires a lyrics id or artist and title');
    }

    const fetchFn = fetchImpl === fetch ? fetchWithTimeout : fetchImpl;

    const fetchJson = async (url) => {
        const resp = await fetchFn(url, {
            signal,
            headers: {
                'User-Agent': LYRICS_PROVIDER_USER_AGENT,
            },
        });

        if (resp.status === 404) {
            throw createLyricsNotFoundError('LRCLIB could not find lyrics for this song.');
        }
        if (!resp.ok) {
            throw new Error(`LRCLIB lyrics request failed: ${await describeFailedResponse(resp)}`);
        }

        return resp.json();
    };

    let json = payload.lrcId ? lyricsById.get(String(payload.lrcId)) : null;

    if (!json && payload.lrcId) {
        try {
            json = await fetchJson(`${BASE_URL}/get/${encodeURIComponent(payload.lrcId)}`);
        } catch (error) {
            if (!payload?.artist || !payload?.title) {
                throw error;
            }
            console.warn('[LRCLIB] id lookup failed, falling back to artist/title lookup:', error?.message || error);
        }
    }

    if (!json) {
        const params = new URLSearchParams({
            track_name: payload.title,
            artist_name: payload.artist,
        });

        if (payload.album) {
            params.set('album_name', payload.album);
        }
        if (payload.duration) {
            params.set('duration', Math.round(payload.duration));
        }

        json = await fetchJson(`${BASE_URL}/get?${params.toString()}`);
    }

    const syncedLyrics = json?.syncedLyrics?.trim();
    const plainLyrics = json?.plainLyrics?.trim();

    if (!syncedLyrics && !plainLyrics) {
        throw createLyricsNotFoundError('LRCLIB could not find lyrics for this song.');
    }

    const content = syncedLyrics || plainLyrics;
    const resultTitle = json?.trackName || payload.title || 'Untitled';
    const resultArtist = json?.artistName || payload.artist || 'Unknown Artist';

    return {
        provider: definition.id,
        title: resultTitle,
        artist: resultArtist,
        album: json?.albumName || payload.album || null,
        content,
        sourceUrl: `https://lrclib.net/search?track_name=${encodeURIComponent(resultTitle)}&artist_name=${encodeURIComponent(resultArtist)}`,
        credits: json?.instrumental ? 'Instrumental' : null,
        metadata: {
            hasSyncedLyrics: Boolean(syncedLyrics),
            duration: json?.duration || null,
            instrumental: json?.instrumental ?? false,
        },
    };
}
