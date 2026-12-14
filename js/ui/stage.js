/**
 * Centre stage: the framed image, its caption and the transitions between images.
 *
 * Two reveal effects are drawn on a canvas laid over the image:
 *   slam    (a fresh drop) the new image arrives as vertical strips slamming in from
 *           alternating sides, with its red, green and blue plates out of register
 *           until they snap together.
 *   glitch  (history navigation) a quick chromatic tear from the old image to the new.
 * In Chill mode, and for the very first image, a plain cross-fade is used instead.
 *
 * The frame also tilts in 3D towards the pointer and carries a holographic glare.
 */
import { $, clamp, damp } from '../core/util.js';

const RGB_TINTS = ['#ff0000', '#00ff00', '#0000ff'];

/** Draw `img` so it covers a W×H box, like CSS object-fit: cover. */
function drawCover(ctx, img, W, H) {
    const scale = Math.max(W / img.naturalWidth, H / img.naturalHeight);
    const w = img.naturalWidth * scale;
    const h = img.naturalHeight * scale;
    ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
}

export function createStage({ clock }) {
    const stage = $('#stage');
    const frame = $('.stage__frame', stage);
    const screen = $('.stage__screen', stage);
    const media = $('#stage-media');
    const fx = $('#stage-fx');
    const message = $('#stage-message');
    const retry = $('#stage-retry');

    let run = 0; // increments with every image shown; stale animations check it and bow out
    let hasImage = false;
    let onRetry = null;

    retry.addEventListener('click', () => onRetry?.());

    function setState(state, text) {
        stage.dataset.state = state;
        if (text !== undefined) message.textContent = text;
        retry.hidden = state !== 'error';
    }

    /* ---------- transitions ---------- */

    function transition(img, mode, id, swap) {
        const scale = Math.min(window.devicePixelRatio || 1, 1.5);
        const W = Math.max(2, Math.round(screen.clientWidth * scale));
        const H = Math.max(2, Math.round(screen.clientHeight * scale));

        let plates;
        let g;
        try {
            // Split the image into its red, green and blue plates. Drawn back on top of each
            // other with additive blending they rebuild the photo; drawn offset, they fringe.
            plates = RGB_TINTS.map((tint) => {
                const plate = document.createElement('canvas');
                plate.width = W;
                plate.height = H;
                const p = plate.getContext('2d');
                drawCover(p, img, W, H);
                p.globalCompositeOperation = 'multiply';
                p.fillStyle = tint;
                p.fillRect(0, 0, W, H);
                return plate;
            });
            fx.width = W;
            fx.height = H;
            g = fx.getContext('2d');
        } catch {
            swap(); // no canvas, no drama: just show the image
            return;
        }
        fx.hidden = false;

        const slam = mode === 'slam';
        const duration = slam ? 780 : 400;
        const strips = 14;
        const tears = Array.from({ length: 7 }, () => ({
            y: Math.random(),
            height: 0.03 + Math.random() * 0.12,
            shift: (Math.random() - 0.5) * 0.22,
        }));
        const started = performance.now();
        let swapped = false;

        function step(now) {
            if (id !== run) return; // a newer image has taken over the canvas
            const p = clamp((now - started) / duration, 0, 1);
            const split = (1 - p) ** 2 * (slam ? 30 : 18) * scale;

            g.globalCompositeOperation = 'source-over';
            g.globalAlpha = 1;
            g.clearRect(0, 0, W, H);
            g.globalCompositeOperation = 'lighter';

            if (slam) {
                for (let i = 0; i < strips; i++) {
                    const local = clamp((p - (i / strips) * 0.4) / 0.6, 0, 1);
                    if (local <= 0) continue;
                    const eased = 1 - 2 ** (-10 * local); // arrives fast, settles gently
                    const y = (1 - eased) * H * (i % 2 ? 1 : -1);
                    const x = Math.round((i * W) / strips);
                    const w = Math.round(((i + 1) * W) / strips) - x;
                    plates.forEach((plate, channel) => g.drawImage(plate, x, 0, w, H, x + (channel - 1) * split, y, w, H));
                }
            } else {
                g.globalAlpha = clamp(p * 2.4, 0, 1);
                plates.forEach((plate, channel) => g.drawImage(plate, (channel - 1) * split, 0));
                for (const tear of tears) {
                    const y = Math.round(tear.y * H);
                    const h = Math.max(1, Math.round(tear.height * H));
                    const dx = tear.shift * W * (1 - p) ** 2;
                    g.clearRect(0, y, W, h);
                    plates.forEach((plate, channel) => g.drawImage(plate, 0, y, W, h, dx + (channel - 1) * split, y, W, h));
                }
            }

            // Once the canvas fully covers the old image, quietly change the real one underneath.
            if (!swapped && p >= (slam ? 0.84 : 0.6)) {
                swapped = true;
                swap();
            }
            if (p < 1) {
                requestAnimationFrame(step);
            } else {
                fx.hidden = true;
                g.clearRect(0, 0, W, H);
            }
        }
        requestAnimationFrame(step);
    }

    /**
     * Put an already-loaded image on stage.
     * @param {'fade'|'glitch'|'slam'} mode
     */
    function show(shot, img, mode = 'fade') {
        const id = ++run;
        img.className = 'stage__img';
        img.alt = `Photo ${shot.id}${shot.author ? ` by ${shot.author}` : ''}`;
        img.draggable = false;

        frame.style.setProperty('--ratio', (shot.w / shot.h).toFixed(4));
        frame.style.setProperty('--w', String(shot.w));
        fx.hidden = true;
        setState('ready', '');

        const swap = () => {
            if (id !== run) return;
            media.replaceChildren(img);
            hasImage = true;
        };

        if (mode === 'fade' || clock.level === 0 || !hasImage) {
            // Cross-fade: the new image fades in on top, then the old one is cleared away.
            const previous = [...media.children];
            img.classList.add('is-entering');
            media.append(img);
            hasImage = true;
            setTimeout(() => previous.forEach((node) => node.remove()), 650);
            return;
        }
        transition(img, mode, id, swap);
        if (mode === 'slam') {
            frame.classList.remove('is-slamming');
            void frame.offsetWidth; // restart the CSS animation
            frame.classList.add('is-slamming');
        }
    }

    /* ---------- tilt and glare ---------- */

    const tilt = { x: 0, y: 0, targetX: 0, targetY: 0, glareX: 50, glareY: 50, hover: false, written: '' };

    stage.addEventListener(
        'pointermove',
        (event) => {
            if (event.pointerType === 'touch') return;
            const rect = stage.getBoundingClientRect();
            const nx = clamp((event.clientX - rect.left) / rect.width, 0, 1) - 0.5;
            const ny = clamp((event.clientY - rect.top) / rect.height, 0, 1) - 0.5;
            tilt.targetX = -ny * 9;
            tilt.targetY = nx * 11;
            tilt.glareX = (nx + 0.5) * 100;
            tilt.glareY = (ny + 0.5) * 100;
            tilt.hover = true;
        },
        { passive: true },
    );
    stage.addEventListener('pointerleave', () => {
        tilt.hover = false;
    });

    function frameTick(c) {
        if (c.level === 0) {
            tilt.targetX = tilt.targetY = 0;
        } else if (!tilt.hover) {
            // Nobody is steering: sway gently so the hologram never sits still.
            tilt.targetX = Math.sin(c.time * 0.55) * 1.6;
            tilt.targetY = Math.cos(c.time * 0.4) * 2.4;
            tilt.glareX = 50 + Math.cos(c.time * 0.4) * 30;
            tilt.glareY = 40 + Math.sin(c.time * 0.55) * 20;
        }
        const k = damp(tilt.hover ? 9 : 2.5, c.dt);
        tilt.x += (tilt.targetX - tilt.x) * k;
        tilt.y += (tilt.targetY - tilt.y) * k;

        const signature = `${tilt.x.toFixed(2)}|${tilt.y.toFixed(2)}|${tilt.glareX.toFixed(0)}|${tilt.glareY.toFixed(0)}`;
        if (signature === tilt.written) return;
        tilt.written = signature;
        frame.style.setProperty('--rx', `${tilt.x.toFixed(2)}deg`);
        frame.style.setProperty('--ry', `${tilt.y.toFixed(2)}deg`);
        frame.style.setProperty('--gx', `${tilt.glareX.toFixed(0)}%`);
        frame.style.setProperty('--gy', `${tilt.glareY.toFixed(0)}%`);
    }

    return {
        show,
        frame: frameTick,

        /** Show the working overlay. The current image stays visible underneath. */
        loading(text = 'Building up') {
            setState('loading', text);
        },

        /** Back to showing the image with no overlay. */
        settle() {
            if (stage.dataset.state === 'loading') setState(hasImage ? 'ready' : 'empty', '');
        },

        error(text, handler) {
            onRetry = handler;
            setState('error', text);
        },

        /** Where the frame currently is on screen, for aiming sparkles at it. */
        rect() {
            return frame.getBoundingClientRect();
        },

        get hasImage() {
            return hasImage;
        },
    };
}
