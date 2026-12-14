/** Small, dependency-free helpers shared across the app. */

export const TAU = Math.PI * 2;

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;

/** Frame-rate independent smoothing: how far to move towards a target this frame. */
export const damp = (rate, dt) => 1 - Math.exp(-rate * dt);

/** Interpolate between two hue angles the short way round the colour wheel. */
export function lerpHue(a, b, t) {
    const delta = ((b - a + 540) % 360) - 180;
    return (a + delta * t + 360) % 360;
}

/** Smallest distance between two hue angles, in degrees. */
export const hueDistance = (a, b) => Math.abs(((b - a + 540) % 360) - 180);

/** h in degrees, s and l in 0..1. Returns [r, g, b] in 0..1. */
export function hslToRgb(h, s, l) {
    const k = (n) => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
    return [f(0), f(8), f(4)];
}

/** r, g, b in 0..1. Returns [h (degrees), s, l]. */
export function rgbToHsl(r, g, b) {
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    const d = max - min;
    if (d === 0) return [0, 0, l];
    const s = d / (1 - Math.abs(2 * l - 1));
    let h;
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    return [(h * 60 + 360) % 360, s, l];
}

/**
 * Pure HSL blues look dim and yellows look blinding at the same lightness.
 * Nudge lightness by hue so every neon reads as equally bright.
 */
export function neonLightness(h) {
    const blue = Math.max(0, 1 - hueDistance(h, 245) / 55);
    const yellow = Math.max(0, 1 - hueDistance(h, 65) / 50);
    return 0.6 + 0.1 * blue - 0.07 * yellow;
}

/** Deterministic pseudo-random generator, so an image id always produces the same melody. */
export function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

export function shuffle(list) {
    for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
}

export function debounce(fn, ms) {
    let timer = 0;
    let pending = null;
    const run = () => {
        timer = 0;
        const args = pending;
        pending = null;
        fn(...args);
    };
    const debounced = (...args) => {
        pending = args;
        clearTimeout(timer);
        timer = setTimeout(run, ms);
    };
    /** Run immediately if a call is waiting. */
    debounced.flush = () => {
        if (!pending) return;
        clearTimeout(timer);
        run();
    };
    return debounced;
}

/** Promise-based timeout that rejects early if the signal aborts. */
export function sleep(ms, signal) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(signal.reason);
        const timer = setTimeout(done, ms);
        function done() {
            signal?.removeEventListener('abort', abort);
            resolve();
        }
        function abort() {
            clearTimeout(timer);
            reject(signal.reason);
        }
        signal?.addEventListener('abort', abort, { once: true });
    });
}

export const prefersReducedMotion = () =>
    typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- DOM ---------- */

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Reference an icon from the inline sprite in index.html. */
export function icon(name) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    const use = document.createElementNS(SVG_NS, 'use');
    use.setAttribute('href', `#i-${name}`);
    svg.append(use);
    return svg;
}

/**
 * Build an element. Text only ever goes in through textContent or text nodes,
 * so nothing a user types (an email, an imported file) can become markup.
 */
export function h(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
        if (value == null || value === false) continue;
        if (key === 'class') node.className = value;
        else if (key === 'text') node.textContent = value;
        else if (key === 'dataset') Object.assign(node.dataset, value);
        else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
        else if (key.includes('-') || key === 'role' || key === 'for') node.setAttribute(key, value === true ? '' : value);
        else node[key] = value;
    }
    for (const child of children.flat()) {
        if (child != null && child !== false) node.append(child);
    }
    return node;
}

/**
 * Keyed list rendering: reuse nodes whose key survives, create the new ones, drop the rest.
 * Keeps <img> elements alive between renders so thumbnails never flicker.
 */
export function reconcile(parent, items, keyOf, create, update) {
    const existing = new Map();
    for (const node of [...parent.children]) {
        if (existing.has(node.dataset.key)) node.remove();
        else existing.set(node.dataset.key, node);
    }

    const next = items.map((item, index) => {
        const key = String(keyOf(item, index));
        let node = existing.get(key);
        if (node) {
            existing.delete(key);
        } else {
            node = create(item, index);
            node.dataset.key = key;
        }
        update?.(node, item, index);
        return node;
    });

    for (const stale of existing.values()) stale.remove();
    next.forEach((node, index) => {
        if (parent.children[index] !== node) parent.insertBefore(node, parent.children[index] ?? null);
    });
}

/** Copy text, falling back to the old execCommand route where the async API is unavailable. */
export async function copyText(text) {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch {
        const area = h('textarea', { value: text, class: 'sr-only', readOnly: true });
        document.body.append(area);
        area.select();
        let ok = false;
        try {
            ok = document.execCommand('copy');
        } catch {
            ok = false;
        }
        area.remove();
        return ok;
    }
}

/** Offer a Blob to the user as a file download. */
export function saveBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = h('a', { href: url, download: filename, class: 'sr-only' });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
