/**
 * Client for https://picsum.photos, the only network dependency of the app.
 *
 * Picking a random photo works in two layers:
 *   1. Preferred: download a page of the photo catalogue and deal from it like a shuffled
 *      deck. This gives the author and source link for free and avoids repeats.
 *   2. Fallback: ask Picsum's "random" endpoint and read which photo it redirected to.
 * Every request has a timeout, transient failures are retried with backoff, and every
 * failure is turned into a FetchError with a "kind" the UI can explain in plain words.
 */
import { shuffle, sleep } from '../core/util.js';

const ORIGIN = 'https://picsum.photos';
const PAGE_SIZE = 100;
const CACHE_PREFIX = 'rif:catalogue:';

export class FetchError extends Error {
    /** @param {'offline'|'timeout'|'http'|'network'|'image'|'aborted'|'empty'} kind */
    constructor(kind, message = kind, status = 0) {
        super(message);
        this.name = 'FetchError';
        this.kind = kind;
        this.status = status;
    }
}

const MESSAGES = {
    offline: 'You are offline. The party resumes when the connection does.',
    timeout: 'Picsum took too long to answer. Give it another go.',
    http: 'Picsum turned us away at the door. Try again in a moment.',
    network: 'Could not reach Picsum. Check your connection and try again.',
    image: 'That image refused to load. Try another one.',
    empty: 'Picsum returned no photos. Try again in a moment.',
};

/** A sentence a person can act on, for any error this module throws. */
export function describeError(error) {
    return MESSAGES[error?.kind] ?? 'Something went wrong while fetching the image.';
}

/* ---------- URLs ---------- */

/** Stable address of a shot. Picsum redirects this to its CDN; the id never changes. */
export function shotUrl(shot, w = shot.w, h = shot.h, blur = shot.blur) {
    const query = [];
    if (shot.gray) query.push('grayscale');
    if (blur) query.push(`blur=${blur}`);
    return `${ORIGIN}/id/${shot.id}/${w}/${h}.webp${query.length ? `?${query.join('&')}` : ''}`;
}

/** A smaller rendition with the same crop, for thumbnails and grid tiles. */
export function thumbUrl(shot, width = 320) {
    const w = Math.min(width, shot.w);
    const h = Math.max(1, Math.min(w * 3, Math.round((w * shot.h) / shot.w)));
    // Blur is measured in pixels of the served image, so scale it down with the thumbnail.
    const blur = shot.blur ? Math.max(1, Math.round((shot.blur * w) / shot.w)) : 0;
    return shotUrl(shot, w, h, blur);
}

/* ---------- requests ---------- */

async function request(url, { timeout = 9000, retries = 2, signal } = {}) {
    let failure;
    for (let attempt = 0; attempt <= retries; attempt++) {
        if (signal?.aborted) throw new FetchError('aborted');
        if (navigator.onLine === false) throw new FetchError('offline');

        const controller = new AbortController();
        let timedOut = false;
        const timer = setTimeout(() => {
            timedOut = true;
            controller.abort();
        }, timeout);
        const relay = () => controller.abort();
        signal?.addEventListener('abort', relay, { once: true });

        try {
            const response = await fetch(url, {
                signal: controller.signal,
                credentials: 'omit',
                referrerPolicy: 'no-referrer',
            });
            if (response.ok) return response;
            failure = new FetchError('http', `HTTP ${response.status}`, response.status);
            // A 4xx will not improve on a second try (429 "slow down" is the exception).
            if (response.status < 500 && response.status !== 429) throw failure;
        } catch (error) {
            if (error instanceof FetchError) failure = error;
            else if (signal?.aborted) failure = new FetchError('aborted');
            else if (timedOut) failure = new FetchError('timeout');
            else failure = new FetchError(navigator.onLine === false ? 'offline' : 'network', error?.message);
            if (failure.kind === 'aborted' || failure.kind === 'offline') throw failure;
            if (failure.kind === 'http' && failure.status < 500 && failure.status !== 429) throw failure;
        } finally {
            clearTimeout(timer);
            signal?.removeEventListener('abort', relay);
        }

        if (attempt < retries) {
            try {
                await sleep(350 * 2 ** attempt + Math.random() * 250, signal);
            } catch {
                throw new FetchError('aborted');
            }
        }
    }
    throw failure;
}

async function getJson(url, options) {
    const response = await request(url, options);
    try {
        return await response.json();
    } catch {
        throw new FetchError('http', 'Response was not JSON');
    }
}

/* ---------- the catalogue deck ---------- */

function cleanPhoto(raw) {
    const id = Number(raw?.id);
    if (!Number.isInteger(id) || id < 0) return null;
    return {
        id,
        author: typeof raw.author === 'string' ? raw.author.slice(0, 80) : '',
        src: typeof raw.url === 'string' ? raw.url : '',
    };
}

function cacheGet(page) {
    try {
        const list = JSON.parse(sessionStorage.getItem(CACHE_PREFIX + page));
        return Array.isArray(list) && list.length ? list : null;
    } catch {
        return null;
    }
}

function cacheSet(page, photos) {
    try {
        sessionStorage.setItem(CACHE_PREFIX + page, JSON.stringify(photos));
    } catch {
        /* a full or blocked sessionStorage only costs us the cache */
    }
}

const deck = {
    cards: [],
    dealtPages: new Set(),
    lastPage: 10, // the catalogue has about 1,000 photos; corrected below if a page comes back empty
    loading: null,

    /** Take the next photo that is not in `avoid`, fetching more catalogue pages as needed. */
    async draw({ avoid, signal } = {}) {
        for (let round = 0; round < 4; round++) {
            while (this.cards.length) {
                const photo = this.cards.pop();
                if (avoid?.has(photo.id)) continue;
                if (this.cards.length < 6) this.refill().catch(() => {}); // top up in the background
                return photo;
            }
            await this.refill(signal);
        }
        throw new FetchError('empty');
    },

    refill(signal) {
        this.loading ??= this.loadPage(signal).finally(() => {
            this.loading = null;
        });
        return this.loading;
    },

    async loadPage(signal) {
        for (let tries = 0; tries < 3; tries++) {
            let fresh = [];
            for (let page = 1; page <= this.lastPage; page++) if (!this.dealtPages.has(page)) fresh.push(page);
            if (!fresh.length) {
                this.dealtPages.clear(); // been through the whole catalogue: start over
                fresh = Array.from({ length: this.lastPage }, (_, i) => i + 1);
            }
            const page = fresh[Math.floor(Math.random() * fresh.length)];

            let photos = cacheGet(page);
            if (!photos) {
                const data = await getJson(`${ORIGIN}/v2/list?page=${page}&limit=${PAGE_SIZE}`, { signal });
                if (!Array.isArray(data)) throw new FetchError('http', 'Unexpected catalogue response');
                photos = data.map(cleanPhoto).filter(Boolean);
                if (photos.length) cacheSet(page, photos);
            }

            if (!photos.length) {
                this.lastPage = Math.max(1, page - 1); // ran off the end of the catalogue
                continue;
            }
            this.dealtPages.add(page);
            this.cards.push(...shuffle([...photos]));
            return;
        }
        throw new FetchError('empty');
    },
};

/** Fallback: let Picsum choose, then read the chosen photo id from the redirect. */
async function probeRandom(w, h, signal) {
    const response = await request(`${ORIGIN}/${w}/${h}.webp?random=${Date.now()}`, { signal, retries: 1 });
    const id = Number(response.headers.get('Picsum-Id') ?? /\/id\/(\d+)\//.exec(response.url)?.[1]);
    response.body?.cancel().catch(() => {});
    if (!Number.isInteger(id)) throw new FetchError('http', 'Could not identify the photo');

    const info = await getJson(`${ORIGIN}/id/${id}/info`, { signal, retries: 0, timeout: 4000 }).catch(() => null);
    return cleanPhoto({ id, author: info?.author, url: info?.url });
}

/**
 * Choose a random photo.
 * @returns {Promise<{id: number, author: string, src: string}>}
 */
export async function randomPhoto({ w, h, avoid, signal } = {}) {
    try {
        return await deck.draw({ avoid, signal });
    } catch (error) {
        if (error.kind === 'aborted' || error.kind === 'offline') throw error;
        return probeRandom(w, h, signal);
    }
}

/* ---------- images ---------- */

/**
 * Download and fully decode an image before anything is shown, so the reveal never
 * stutters. CORS mode is requested so the pixels can be sampled for the colour palette.
 */
export function loadImage(url, { timeout = 25_000, signal } = {}) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(new FetchError('aborted'));
        if (navigator.onLine === false) return reject(new FetchError('offline'));

        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.decoding = 'async';
        let settled = false;

        const settle = (action, value) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
            action(value);
        };
        const cancel = (kind) => {
            settle(reject, new FetchError(kind));
            img.src = ''; // stop the download
        };
        const onAbort = () => cancel('aborted');
        const timer = setTimeout(() => cancel('timeout'), timeout);
        signal?.addEventListener('abort', onAbort, { once: true });

        img.onload = () => {
            const ready = typeof img.decode === 'function' ? img.decode().catch(() => {}) : Promise.resolve();
            ready.then(() => settle(resolve, img));
        };
        img.onerror = () => settle(reject, new FetchError(navigator.onLine === false ? 'offline' : 'image'));
        img.src = url;
    });
}

/** Fetch the bytes of a shot, for the download button. */
export async function fetchBlob(url, signal) {
    const response = await request(url, { signal, timeout: 30_000, retries: 1 });
    return response.blob();
}
