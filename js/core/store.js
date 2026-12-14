/**
 * Single source of truth for everything the user can change, persisted to localStorage.
 * There is no backend: this file is the database.
 *
 * Nothing read from storage or from an imported file is trusted. Every value goes through
 * clean() first, so a corrupt or hand-edited entry can never crash the app or inject markup.
 */
import { bus } from './bus.js';
import { clamp, debounce, prefersReducedMotion } from './util.js';

const KEY = 'rif:state';
const VERSION = 2;

export const LIMITS = Object.freeze({
    minSize: 16,
    maxSize: 5000, // Picsum rejects anything larger
    maxBlur: 10,
    history: 60,
    perCollection: 400,
    collections: 40,
    emailLength: 128,
});

/* ---------- validation ---------- */

const EMAIL =
    /^[a-z0-9.!#$%&*+/=?^_{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,}$/;

/** Returns the trimmed, lower-cased address, or null if it is not a plausible email. */
export function normaliseEmail(raw) {
    const email = String(raw ?? '').trim().toLowerCase();
    if (!email || email.length > LIMITS.emailLength || !EMAIL.test(email)) return null;
    const local = email.slice(0, email.indexOf('@'));
    if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return null;
    return email;
}

function int(value, lo, hi, fallback) {
    const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
    return Number.isInteger(n) && n >= lo && n <= hi ? n : fallback;
}

export const isValidSize = (value) => int(value, LIMITS.minSize, LIMITS.maxSize, null) !== null;

function cleanSource(raw) {
    if (typeof raw !== 'string') return '';
    try {
        const url = new URL(raw);
        return url.protocol === 'https:' && url.hostname === 'unsplash.com' ? url.href.slice(0, 200) : '';
    } catch {
        return '';
    }
}

/** A "shot" is one fetched image: which photo, at what size, with which effects. */
export function cleanShot(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const id = int(raw.id, 0, 99_999, null);
    const w = int(raw.w, 1, LIMITS.maxSize, null);
    const h = int(raw.h, 1, LIMITS.maxSize, null);
    if (id === null || w === null || h === null) return null;
    return {
        id,
        w,
        h,
        gray: raw.gray === true,
        blur: int(raw.blur, 0, LIMITS.maxBlur, 0),
        author: typeof raw.author === 'string' ? raw.author.slice(0, 80) : '',
        src: cleanSource(raw.src),
        t: Number.isFinite(raw.t) ? raw.t : Date.now(),
    };
}

/** Two shots are "the same image" when photo, size and effects all match. */
export const shotKey = (shot) => `${shot.id}-${shot.w}x${shot.h}-${shot.gray ? 1 : 0}-${shot.blur}`;

function cleanCollections(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const [rawEmail, list] of Object.entries(raw)) {
        const email = normaliseEmail(rawEmail);
        if (!email || !Array.isArray(list)) continue;
        if (!Object.hasOwn(out, email)) {
            if (Object.keys(out).length >= LIMITS.collections) continue;
            out[email] = [];
        }
        const shots = out[email];
        const seen = new Set(shots.map(shotKey));
        for (const item of list) {
            if (shots.length >= LIMITS.perCollection) break;
            const shot = cleanShot(item);
            if (!shot || seen.has(shotKey(shot))) continue;
            seen.add(shotKey(shot));
            shots.push(shot);
        }
    }
    return out;
}

function defaults() {
    return {
        v: VERSION,
        settings: {
            width: 1280,
            height: 720,
            grayscale: false,
            blur: 0,
            level: prefersReducedMotion() ? 0 : 1, // 0 chill, 1 party, 2 rave
            volume: 0.7,
        },
        history: [],
        cursor: -1,
        collections: {},
        active: null,
    };
}

function clean(raw) {
    const state = defaults();
    if (!raw || typeof raw !== 'object') return state;

    const s = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
    state.settings = {
        width: int(s.width, LIMITS.minSize, LIMITS.maxSize, state.settings.width),
        height: int(s.height, LIMITS.minSize, LIMITS.maxSize, state.settings.height),
        grayscale: s.grayscale === true,
        blur: int(s.blur, 0, LIMITS.maxBlur, 0),
        level: int(s.level, 0, 2, state.settings.level),
        volume: Number.isFinite(s.volume) ? clamp(s.volume, 0, 1) : state.settings.volume,
    };

    if (Array.isArray(raw.history)) {
        state.history = raw.history.map(cleanShot).filter(Boolean).slice(-LIMITS.history);
    }
    const last = state.history.length - 1;
    state.cursor = last < 0 ? -1 : int(raw.cursor, 0, last, last);

    state.collections = cleanCollections(raw.collections);
    const active = normaliseEmail(raw.active);
    state.active = active && Object.hasOwn(state.collections, active) ? active : Object.keys(state.collections)[0] ?? null;
    return state;
}

/* ---------- persistence ---------- */

function read() {
    try {
        const text = localStorage.getItem(KEY);
        return text ? JSON.parse(text) : null;
    } catch {
        return null; // storage blocked, or the entry is not JSON: start fresh
    }
}

let state = clean(read());
let storageHealthy = true;

function writeNow() {
    try {
        localStorage.setItem(KEY, JSON.stringify(state));
        storageHealthy = true;
    } catch (error) {
        // Private mode, a full quota or a locked-down browser. The app keeps working
        // in memory; the user is told once that nothing will survive a reload.
        if (storageHealthy) bus.emit('storage:failed', error);
        storageHealthy = false;
    }
}

const write = debounce(writeNow, 200);

function commit(topic) {
    write();
    bus.emit(topic, state);
}

// Never lose the last change to a closing tab.
addEventListener('pagehide', () => write.flush());
document.addEventListener('visibilitychange', () => {
    if (document.hidden) write.flush();
});

// Another tab saved: adopt its collections so the two never overwrite each other's work.
// History and settings stay per-tab so two tabs do not fight over the stage.
addEventListener('storage', (event) => {
    if (event.key !== KEY || !event.newValue) return;
    try {
        const other = clean(JSON.parse(event.newValue));
        state.collections = other.collections;
        if (!state.active || !Object.hasOwn(state.collections, state.active)) state.active = other.active;
        bus.emit('collections', state);
    } catch {
        /* ignore a half-written or foreign value */
    }
});

/* ---------- public API ---------- */

export const store = {
    get state() {
        return state;
    },

    /** The shot currently on stage, or null before the first fetch. */
    current() {
        return state.history[state.cursor] ?? null;
    },

    isSaved(shot, email = state.active) {
        if (!shot || !email || !Object.hasOwn(state.collections, email)) return false;
        const key = shotKey(shot);
        return state.collections[email].some((item) => shotKey(item) === key);
    },

    setSettings(patch) {
        Object.assign(state.settings, patch);
        commit('settings');
    },

    pushShot(shot) {
        state.history.push({ ...shot, t: Date.now() });
        if (state.history.length > LIMITS.history) state.history.splice(0, state.history.length - LIMITS.history);
        state.cursor = state.history.length - 1;
        commit('history');
    },

    setCursor(index) {
        if (index < 0 || index >= state.history.length || index === state.cursor) return false;
        state.cursor = index;
        commit('history');
        return true;
    },

    /** Forget everything except the image currently on stage. */
    clearHistory() {
        const keep = this.current();
        state.history = keep ? [keep] : [];
        state.cursor = keep ? 0 : -1;
        commit('history');
    },

    addCollection(rawEmail) {
        const email = normaliseEmail(rawEmail);
        if (!email) return { ok: false, reason: 'invalid' };
        if (Object.hasOwn(state.collections, email)) return { ok: false, reason: 'exists', email };
        if (Object.keys(state.collections).length >= LIMITS.collections) return { ok: false, reason: 'full' };
        state.collections[email] = [];
        state.active = email;
        commit('collections');
        return { ok: true, email };
    },

    removeCollection(email) {
        if (!Object.hasOwn(state.collections, email)) return false;
        delete state.collections[email];
        if (state.active === email) state.active = Object.keys(state.collections)[0] ?? null;
        commit('collections');
        return true;
    },

    setActive(email) {
        if (!Object.hasOwn(state.collections, email) || state.active === email) return;
        state.active = email;
        commit('collections');
    },

    saveShot(email, shot) {
        if (!email || !Object.hasOwn(state.collections, email)) return { ok: false, reason: 'missing' };
        const entry = cleanShot(shot);
        if (!entry) return { ok: false, reason: 'invalid' };
        const list = state.collections[email];
        if (list.some((item) => shotKey(item) === shotKey(entry))) return { ok: false, reason: 'duplicate' };
        if (list.length >= LIMITS.perCollection) return { ok: false, reason: 'full' };
        list.push({ ...entry, t: Date.now() });
        commit('collections');
        return { ok: true };
    },

    removeShot(email, key) {
        if (!Object.hasOwn(state.collections, email)) return false;
        const list = state.collections[email];
        const index = list.findIndex((item) => shotKey(item) === key);
        if (index === -1) return false;
        list.splice(index, 1);
        commit('collections');
        return true;
    },

    exportCollections() {
        return {
            app: 'random-image-fetcher',
            version: VERSION,
            exported: new Date().toISOString(),
            collections: state.collections,
        };
    },

    /** Merge collections from an exported file. Returns how much was actually new. */
    importCollections(raw) {
        const source = raw && typeof raw === 'object' && raw.collections ? raw.collections : raw;
        const incoming = cleanCollections(source);
        let collections = 0;
        let images = 0;
        for (const [email, shots] of Object.entries(incoming)) {
            if (!Object.hasOwn(state.collections, email)) {
                if (Object.keys(state.collections).length >= LIMITS.collections) continue;
                state.collections[email] = [];
                collections++;
            }
            const list = state.collections[email];
            const seen = new Set(list.map(shotKey));
            for (const shot of shots) {
                if (list.length >= LIMITS.perCollection) break;
                if (seen.has(shotKey(shot))) continue;
                seen.add(shotKey(shot));
                list.push(shot);
                images++;
            }
        }
        if (!state.active) state.active = Object.keys(state.collections)[0] ?? null;
        if (collections || images) commit('collections');
        return { collections, images, found: Object.keys(incoming).length };
    },
};
