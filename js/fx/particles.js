/**
 * Sparkles, confetti and shockwave rings, drawn on one transparent canvas laid over the
 * whole page. Three kinds of particle share one pool and one draw loop:
 *
 *   spark     a glowing four-point star that drifts, twinkles and fades
 *   confetti  a tumbling paper rectangle that falls under gravity
 *   ring      an expanding circle of light
 *
 * Stars are pre-rendered once per hue into small sprites, so drawing hundreds of them is
 * a handful of cheap drawImage calls instead of hundreds of gradients.
 */
import { TAU, clamp, neonLightness } from '../core/util.js';

const MAX_PARTICLES = 460;
const SPRITE = 64;

export function createParticles(canvas, palette) {
    const ctx = canvas.getContext('2d');
    const particles = [];
    const sprites = new Map();
    let dpr = 1;
    let dirty = false;
    let level = 1;

    function resize() {
        dpr = Math.min(window.devicePixelRatio || 1, 1.5);
        canvas.width = Math.round(window.innerWidth * dpr);
        canvas.height = Math.round(window.innerHeight * dpr);
    }
    addEventListener('resize', resize);
    resize();

    /** A soft glow with a sharp four-point flare, tinted to `hue` (rounded to 12° steps). */
    function sprite(hue) {
        const key = (Math.round(hue / 12) * 12) % 360;
        let image = sprites.get(key);
        if (image) return image;

        image = document.createElement('canvas');
        image.width = image.height = SPRITE;
        const g = image.getContext('2d');
        const c = SPRITE / 2;
        const light = Math.round(neonLightness(key) * 100);

        const glow = g.createRadialGradient(c, c, 0, c, c, c);
        glow.addColorStop(0, `hsl(${key} 100% 92% / 1)`);
        glow.addColorStop(0.16, `hsl(${key} 100% ${light + 8}% / 0.85)`);
        glow.addColorStop(0.45, `hsl(${key} 100% ${light}% / 0.22)`);
        glow.addColorStop(1, `hsl(${key} 100% ${light}% / 0)`);
        g.fillStyle = glow;
        g.fillRect(0, 0, SPRITE, SPRITE);

        // The flare: two thin diamonds crossing at the centre.
        g.fillStyle = `hsl(${key} 100% 96% / 0.95)`;
        for (const [rx, ry] of [[c, 2.2], [2.2, c]]) {
            g.beginPath();
            g.moveTo(c - rx, c);
            g.lineTo(c, c - ry);
            g.lineTo(c + rx, c);
            g.lineTo(c, c + ry);
            g.closePath();
            g.fill();
        }
        sprites.set(key, image);
        return image;
    }

    function add(particle) {
        if (particles.length >= MAX_PARTICLES) particles.shift();
        particles.push(particle);
    }

    const randomHue = () => palette.shown[Math.floor(Math.random() * 3)];

    const api = {
        setLevel(value) {
            level = value;
        },

        /** Emit `count` stars from a point. `spread` is the launch speed in px/s. */
        sparkle(x, y, count = 1, { spread = 60, size = 14, life = 0.7, gravity = 30, hue } = {}) {
            for (let i = 0; i < count; i++) {
                const angle = Math.random() * TAU;
                const speed = spread * (0.25 + Math.random() * 0.75);
                add({
                    kind: 'spark',
                    x,
                    y,
                    vx: Math.cos(angle) * speed,
                    vy: Math.sin(angle) * speed,
                    gravity,
                    size: size * (0.5 + Math.random() * 0.8),
                    spin: Math.random() * TAU,
                    age: 0,
                    life: life * (0.6 + Math.random() * 0.7),
                    hue: hue ?? randomHue(),
                    twinkle: 8 + Math.random() * 14,
                });
            }
        },

        /** A burst of paper confetti, thrown upwards from a point. */
        confetti(x, y, count = 36) {
            for (let i = 0; i < count; i++) {
                const angle = -Math.PI / 2 + (Math.random() - 0.5) * 2.2;
                const speed = 220 + Math.random() * 380;
                add({
                    kind: 'confetti',
                    x,
                    y,
                    vx: Math.cos(angle) * speed,
                    vy: Math.sin(angle) * speed,
                    gravity: 900,
                    size: 5 + Math.random() * 6,
                    spin: Math.random() * TAU,
                    spinSpeed: (Math.random() - 0.5) * 18,
                    age: 0,
                    life: 1.1 + Math.random() * 0.9,
                    hue: randomHue() + (Math.random() - 0.5) * 30,
                });
            }
        },

        /** An expanding ring of light. */
        ring(x, y, { radius = 380, life = 0.7, hue } = {}) {
            add({ kind: 'ring', x, y, radius, age: 0, life, hue: hue ?? palette.shown[0] });
        },

        /** Stars scattered along the edges of a rectangle (the stage frame, on the beat). */
        outline(rect, count) {
            for (let i = 0; i < count; i++) {
                const along = Math.random();
                const edge = Math.floor(Math.random() * 4);
                const x = edge === 0 ? rect.left : edge === 1 ? rect.right : rect.left + along * rect.width;
                const y = edge === 2 ? rect.top : edge === 3 ? rect.bottom : rect.top + along * rect.height;
                api.sparkle(x, y, 1, { spread: 50, size: 16, life: 0.8, gravity: 10 });
            }
        },

        frame(clock) {
            if (!particles.length) {
                if (dirty) {
                    ctx.setTransform(1, 0, 0, 1, 0, 0);
                    ctx.clearRect(0, 0, canvas.width, canvas.height);
                    dirty = false;
                }
                return;
            }
            const dt = clock.dt;
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.globalCompositeOperation = 'lighter';
            dirty = true;

            for (let i = particles.length - 1; i >= 0; i--) {
                const p = particles[i];
                p.age += dt;
                if (p.age >= p.life) {
                    particles.splice(i, 1);
                    continue;
                }
                const k = p.age / p.life; // 0 at birth, 1 at death

                if (p.kind === 'ring') {
                    const eased = 1 - (1 - k) ** 3;
                    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
                    ctx.globalAlpha = (1 - k) * 0.7;
                    ctx.lineWidth = 2 + 10 * (1 - k);
                    ctx.strokeStyle = `hsl(${p.hue} 100% 70%)`;
                    ctx.beginPath();
                    ctx.arc(p.x, p.y, Math.max(1, p.radius * eased), 0, TAU);
                    ctx.stroke();
                    continue;
                }

                p.vy += p.gravity * dt;
                p.x += p.vx * dt;
                p.y += p.vy * dt;

                if (p.kind === 'spark') {
                    p.vx *= 1 - 1.8 * dt;
                    p.vy *= 1 - 1.8 * dt;
                    const flicker = 0.65 + 0.35 * Math.sin(p.age * p.twinkle + p.spin);
                    const scale = (p.size * (1 - k * 0.6)) / SPRITE;
                    ctx.globalAlpha = clamp((1 - k) * 1.4, 0, 1) * flicker;
                    ctx.setTransform(dpr * scale * 2, 0, 0, dpr * scale * 2, p.x * dpr, p.y * dpr);
                    ctx.drawImage(sprite(p.hue), -SPRITE / 2, -SPRITE / 2);
                } else {
                    // Confetti: rotate, and squash one axis with a cosine so it appears to tumble.
                    p.vx *= 1 - 1.2 * dt;
                    p.spin += p.spinSpeed * dt;
                    const tumble = Math.cos(p.spin * 1.3);
                    const cosA = Math.cos(p.spin);
                    const sinA = Math.sin(p.spin);
                    ctx.globalAlpha = clamp((1 - k) * 3, 0, 1);
                    ctx.setTransform(dpr * cosA, dpr * sinA, -dpr * sinA * tumble, dpr * cosA * tumble, p.x * dpr, p.y * dpr);
                    ctx.fillStyle = `hsl(${p.hue} 100% ${tumble > 0 ? 62 : 46}%)`;
                    ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.66);
                }
            }
            ctx.globalAlpha = 1;
            ctx.globalCompositeOperation = 'source-over';
        },
    };

    /* ---------- pointer magic ---------- */

    let lastX = 0;
    let lastY = 0;
    addEventListener(
        'pointermove',
        (event) => {
            if (level === 0 || event.pointerType === 'touch') return;
            const distance = Math.hypot(event.clientX - lastX, event.clientY - lastY);
            if (distance < (level === 2 ? 14 : 26)) return;
            lastX = event.clientX;
            lastY = event.clientY;
            api.sparkle(event.clientX, event.clientY, 1, { spread: 36, size: level === 2 ? 15 : 11, life: 0.55, gravity: 50 });
        },
        { passive: true },
    );
    addEventListener(
        'pointerdown',
        (event) => {
            if (level === 0) return;
            api.sparkle(event.clientX, event.clientY, level === 2 ? 14 : 8, { spread: 190, size: 18, life: 0.6, gravity: 160 });
        },
        { passive: true },
    );

    return api;
}
