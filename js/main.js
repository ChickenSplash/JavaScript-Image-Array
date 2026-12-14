/**
 * Random Image Fetcher: the after-party edition.
 *
 * This file is the promoter: it books every act and tells them when to go on.
 *
 *   core/   state, storage and the event bus
 *   api/    the Picsum client
 *   audio/  the synthesised soundtrack
 *   fx/     clock, WebGL backdrop, particles, mirror ball, palette extraction
 *   ui/     everything you can click
 *
 * The one piece of real choreography lives here, in drop(): start the build-up, fetch a
 * photo, wait for the next beat, then land image, sound and light together.
 */
import { bus } from './core/bus.js';
import { store, shotKey, isValidSize, LIMITS } from './core/store.js';
import { $, $$, debounce, saveBlob, sleep } from './core/util.js';
import { randomPhoto, loadImage, fetchBlob, shotUrl, describeError, FetchError } from './api/picsum.js';
import { Engine } from './audio/engine.js';
import { clock, onFrame, startClock, flash } from './fx/clock.js';
import { createBackdrop } from './fx/shader.js';
import { createParticles } from './fx/particles.js';
import { createDiscoBall } from './fx/discoball.js';
import { createPalette } from './fx/palette.js';
import { createStage } from './ui/stage.js';
import { createControls } from './ui/controls.js';
import { createHistory } from './ui/history.js';
import { createCollections } from './ui/collections.js';
import { createCaption } from './ui/caption.js';
import { createLightbox } from './ui/lightbox.js';
import { createShortcuts } from './ui/shortcuts.js';
import { toast } from './ui/toast.js';

const root = document.documentElement;

/* ---------- the acts ---------- */

const engine = new Engine();
const palette = createPalette();
const backdrop = createBackdrop($('#backdrop'), palette);
const particles = createParticles($('#sparkles'), palette);
const ball = createDiscoBall($('#discoball'), palette);
const stage = createStage({ clock });
const lightbox = createLightbox({ onDownload: download });
const controls = createControls({ onDrop: () => drop(), onSoundToggle: toggleSound });
const caption = createCaption({ onSave: toggleSave, onDownload: download, onZoom: zoom });
const collections = createCollections({ onOpen: (list, index) => lightbox.open(list, index) });
createHistory({ onGo: (index) => goTo(index) });
createShortcuts({
    drop: () => drop(),
    previous: () => goTo(store.state.cursor - 1),
    next: () => goTo(store.state.cursor + 1),
    save: toggleSave,
    download: () => download(store.current()),
    zoom,
    sound: toggleSound,
    level: (level) => store.setSettings({ level }),
});

clock.engine = engine;

/* ---------- showing images ---------- */

const show = {
    busy: false, // a drop is in flight
    token: 0, // bumps whenever the stage is given a new image, so slow loads can tell they lost
    prefetch: null, // the next image, quietly warmed up in the background
};

const signature = (s) => `${s.width}x${s.height}:${s.grayscale ? 1 : 0}:${s.blur}`;

/** Pick a photo and download it at the given settings. Tries another photo if one fails to load. */
async function fetchShot(settings, signal) {
    const avoid = new Set(store.state.history.slice(-40).map((shot) => shot.id));
    let failure;
    for (let attempt = 0; attempt < 3; attempt++) {
        const photo = await randomPhoto({ w: settings.width, h: settings.height, avoid, signal });
        const shot = {
            id: photo.id,
            author: photo.author,
            src: photo.src,
            w: settings.width,
            h: settings.height,
            gray: settings.grayscale,
            blur: settings.blur,
        };
        try {
            return { shot, img: await loadImage(shotUrl(shot), { signal }) };
        } catch (error) {
            failure = error;
            if (error.kind !== 'image') throw error; // only a broken photo is worth swapping for another
            avoid.add(photo.id);
        }
    }
    // Three different photos in a row would not load: that is the connection, not the photos.
    throw new FetchError('network', failure?.message);
}

function cancelPrefetch() {
    show.prefetch?.controller.abort();
    show.prefetch = null;
}

/** Warm up the next image so the following drop is instant. Skipped on metered or huge requests. */
function prefetch() {
    cancelPrefetch();
    const settings = { ...store.state.settings };
    if (navigator.connection?.saveData || navigator.onLine === false) return;
    if (settings.width * settings.height > 2560 * 1440) return;
    const controller = new AbortController();
    const promise = fetchShot(settings, controller.signal);
    promise.catch(() => {}); // a failed warm-up is nobody's problem
    show.prefetch = { signature: signature(settings), promise, controller };
}

async function acquire(settings) {
    const ready = show.prefetch;
    show.prefetch = null;
    if (ready?.signature === signature(settings)) {
        try {
            return await ready.promise;
        } catch (error) {
            if (error.kind === 'offline') throw error;
            // The warm-up failed for some other reason: fall through and try properly.
        }
    } else {
        ready?.controller.abort();
    }
    return fetchShot(settings);
}

/** Hand a loaded image to the stage and retune lights and melody to it. */
function present(shot, img, mode) {
    const token = ++show.token;
    stage.show(shot, img, mode);
    engine.setSeed(shot.id);
    // Sampling the image's colours is the one heavy step: let the reveal start first.
    setTimeout(() => {
        if (token === show.token) palette.fromImage(img, shot.id);
    }, 50);
}

/** With music: resolve exactly on the next beat. Without: just long enough for the build-up to read. */
function holdForTheBeat(startedAt) {
    if (engine.running) return engine.untilNextBeat(0.28);
    const remaining = 420 - (performance.now() - startedAt);
    return remaining > 0 ? sleep(remaining) : Promise.resolve();
}

function celebrateDrop() {
    flash();
    const rect = stage.rect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const reach = Math.max(rect.width, rect.height);
    particles.ring(cx, cy, { radius: reach * 0.75 });
    if (clock.level === 2) particles.ring(cx, cy, { radius: reach * 1.15, life: 1, hue: palette.hues[1] });
    particles.outline(rect, clock.level === 2 ? 48 : 26);
    for (const [x, y] of [[rect.left, rect.top], [rect.right, rect.top], [rect.left, rect.bottom], [rect.right, rect.bottom]]) {
        particles.sparkle(x, y, 7, { spread: 260, size: 22, life: 0.9, gravity: 120 });
    }
}

/**
 * Fetch a new random image and put it on stage.
 * @param {{quiet?: boolean}} options quiet skips the build-up (used for the first image and retries)
 */
async function drop({ quiet = false } = {}) {
    if (show.busy) {
        bus.emit('drop:busy');
        return;
    }
    const settings = { ...store.state.settings };
    if (!isValidSize(settings.width) || !isValidSize(settings.height)) {
        bus.emit('settings:invalid');
        return;
    }

    show.busy = true;
    bus.emit('drop:start');
    const dramatic = !quiet && clock.level > 0;
    stage.loading(!stage.hasImage ? 'Warming up the lights' : dramatic ? 'Building up' : 'Fetching');
    if (dramatic) engine.buildup();
    const startedAt = performance.now();

    try {
        const { shot, img } = await acquire(settings);
        if (dramatic) await holdForTheBeat(startedAt);
        store.pushShot(shot);
        present(store.current(), img, dramatic ? 'slam' : 'fade');
        if (dramatic) {
            engine.drop();
            celebrateDrop();
        }
        prefetch();
        suggestSound();
    } catch (error) {
        engine.cancelBuildup();
        if (error?.kind === 'aborted') {
            stage.settle();
        } else {
            if (!error?.kind) console.error('[drop] unexpected failure', error);
            const text = describeError(error);
            if (stage.hasImage) {
                stage.settle();
                toast(text, 'error');
            } else {
                stage.error(text, () => drop({ quiet: true }));
            }
        }
    } finally {
        show.busy = false;
        bus.emit('drop:end');
    }
}

/**
 * Jump to an image already in the history.
 * @param {boolean} force reload even if that image is already the current one (first load, retries)
 */
async function goTo(index, mode = 'glitch', force = false) {
    const shot = store.state.history[index];
    if (!shot) return;
    if (!force && index === store.state.cursor && stage.hasImage) return;
    const token = ++show.token;
    store.setCursor(index);
    // Only mention loading if it is slow enough to notice.
    const slow = setTimeout(() => {
        if (token === show.token) stage.loading('Loading');
    }, 200);
    try {
        const img = await loadImage(shotUrl(shot));
        if (token !== show.token) return; // the user has already moved on
        present(shot, img, mode);
        if (show.busy) stage.loading('Building up');
    } catch (error) {
        if (token !== show.token) return;
        stage.error(describeError(error), () => goTo(store.state.history.indexOf(shot), mode, true));
    } finally {
        clearTimeout(slow);
    }
}

/* ---------- actions ---------- */

function toggleSave() {
    const shot = store.current();
    if (!shot) return;
    const email = store.state.active;
    if (!email) {
        toast('Add an email first to start a collection.', 'error');
        collections.focusEmail();
        return;
    }
    if (store.isSaved(shot)) {
        store.removeShot(email, shotKey(shot));
        toast('Removed from the collection', 'info');
        return;
    }
    const result = store.saveShot(email, shot);
    if (result.ok) {
        toast(`Saved to ${email}`, 'success');
        engine.chime();
        if (clock.level > 0) {
            const rect = caption.saveButton.getBoundingClientRect();
            particles.confetti(rect.left + rect.width / 2, rect.top, clock.level === 2 ? 60 : 34);
        }
    } else if (result.reason === 'full') {
        toast(`That collection is full (${LIMITS.perCollection} photos).`, 'error');
    }
}

const downloading = new Set();
async function download(shot) {
    if (!shot) return;
    const key = shotKey(shot);
    if (downloading.has(key)) return;
    downloading.add(key);
    try {
        const blob = await fetchBlob(shotUrl(shot));
        saveBlob(blob, `picsum-${shot.id}-${shot.w}x${shot.h}.webp`);
        toast('Download started', 'success');
    } catch (error) {
        // Could not fetch the bytes ourselves: hand the link to the browser instead.
        if (error?.kind === 'offline') toast(describeError(error), 'error');
        else window.open(shotUrl(shot), '_blank', 'noopener');
    } finally {
        downloading.delete(key);
    }
}

function zoom() {
    const shot = store.current();
    if (shot) lightbox.open([shot], 0);
}

async function toggleSound() {
    if (!Engine.supported) {
        toast('This browser cannot play the soundtrack.', 'error');
        return;
    }
    if (engine.running) {
        engine.stop();
        controls.setSound(false);
        return;
    }
    try {
        const { volume, level } = store.state.settings;
        engine.setVolume(volume);
        engine.level = level;
        const shot = store.current();
        if (shot) engine.setSeed(shot.id);
        await engine.start();
        engine.setLevel(level);
        controls.setSound(true);
        rememberHint();
    } catch (error) {
        console.warn('[sound] could not start audio', error);
        toast('The browser blocked the audio. Press Sound again.', 'error');
    }
}

/* ---------- one-time nudge towards the soundtrack ---------- */

const HINT_KEY = 'rif:sound-hint';
function rememberHint() {
    try {
        localStorage.setItem(HINT_KEY, '1');
    } catch {
        /* nothing lost if this cannot be remembered */
    }
}
let hinted = false;
function suggestSound() {
    if (hinted || engine.running || !Engine.supported || store.state.history.length < 2) return;
    hinted = true;
    try {
        if (localStorage.getItem(HINT_KEY)) return;
    } catch {
        return;
    }
    rememberHint();
    toast('Tip: press Sound for the full show. Every photo gets its own melody.', 'info');
}

/* ---------- settings → the rest of the app ---------- */

let lastSignature = signature(store.state.settings);
const prefetchSoon = debounce(prefetch, 700);

function applySettings() {
    const settings = store.state.settings;
    root.dataset.level = String(settings.level);
    clock.level = settings.level;
    particles.setLevel(settings.level);
    engine.setVolume(settings.volume);
    if (engine.ctx) engine.setLevel(settings.level);
    else engine.level = settings.level;

    // Size or effects changed: the warmed-up image no longer matches.
    const next = signature(settings);
    if (next !== lastSignature) {
        lastSignature = next;
        cancelPrefetch();
        if (stage.hasImage) prefetchSoon();
    }
}
bus.on('settings', applySettings);
applySettings();

/* ---------- per-frame work ---------- */

const beatTargets = $$('[data-beat]').map((node) => ({ node, written: -1 }));
const eq = $('#eq');
const eqCtx = eq.getContext('2d');
const EQ_BARS = 12;
const eqLevels = new Float32Array(EQ_BARS);

function drawEqualiser(c) {
    const { width, height } = eq;
    const gap = 3;
    const barWidth = (width - gap * (EQ_BARS - 1)) / EQ_BARS;
    const spectrum = engine.running ? engine.readSpectrum() : null;
    eqCtx.clearRect(0, 0, width, height);
    for (let i = 0; i < EQ_BARS; i++) {
        let target;
        if (spectrum) {
            // Logarithmic spread: low bars cover a few bins, high bars cover many.
            const from = Math.floor(2 ** (i * 0.55));
            const to = Math.max(from + 1, Math.floor(2 ** ((i + 1) * 0.55)));
            let sum = 0;
            for (let bin = from; bin < to; bin++) sum += spectrum[bin];
            target = sum / ((to - from) * 255);
        } else {
            target = c.level === 0 ? 0.08 : 0.12 + c.pulse * (0.75 - i * 0.04) * (0.55 + 0.45 * Math.sin(i * 1.9 + c.time * 2.3));
        }
        eqLevels[i] += (Math.max(0.04, target) - eqLevels[i]) * 0.35;
        const h = Math.max(2, eqLevels[i] * height);
        eqCtx.fillStyle = `hsl(${palette.shown[i % 3]} 100% ${64 + eqLevels[i] * 20}%)`;
        eqCtx.fillRect(i * (barWidth + gap), height - h, barWidth, h);
    }
}

function writeBeat(c) {
    const value = c.level === 0 ? 0 : c.pulse * (0.45 + 0.55 * c.drive);
    for (const target of beatTargets) {
        if (Math.abs(value - target.written) < 0.02) continue;
        target.written = value;
        target.node.style.setProperty('--beat', value.toFixed(2));
    }
}

onFrame((c) => palette.update(c));
onFrame((c) => backdrop.render(c));
onFrame((c) => ball.frame(c));
onFrame((c) => stage.frame(c));
onFrame((c) => particles.frame(c));
onFrame(writeBeat);
onFrame(drawEqualiser);

// On the beat: a little glitter around the frame and off the mirror ball.
bus.on('beat', (beat) => {
    if (clock.level === 0 || document.hidden) return;
    const ballRect = $('#discoball').getBoundingClientRect();
    if (ballRect.bottom > 0) {
        particles.sparkle(ballRect.left + Math.random() * ballRect.width, ballRect.top + Math.random() * ballRect.height, clock.level, { spread: 30, size: 14, life: 0.7, gravity: 60, hue: palette.shown[beat % 3] });
    }
    if (clock.level === 2 && stage.hasImage) {
        const rect = stage.rect();
        if (rect.bottom > 0 && rect.top < window.innerHeight) particles.outline(rect, beat % 4 === 0 ? 8 : 3);
    }
});

/* ---------- the outside world ---------- */

document.addEventListener('visibilitychange', () => engine.hold(document.hidden));
addEventListener('offline', () => toast('You are offline. Saved collections still work.', 'error'));
addEventListener('online', () => toast('Back online.', 'success'));
bus.on('storage:failed', () => toast('This browser is blocking storage, so collections will not survive a reload.', 'error'));

/* ---------- doors open ---------- */

startClock();
if (store.current()) {
    // Returning visitor: put the image they were last looking at back on stage.
    goTo(store.state.cursor, 'fade', true).then(() => {
        if (stage.hasImage) prefetch();
    });
} else {
    drop({ quiet: true });
}

root.dataset.ready = '';
window.__rifBooted = true;
