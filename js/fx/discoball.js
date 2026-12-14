/**
 * A mirror ball, drawn tile by tile on a 2D canvas.
 *
 * The ball is a sphere of small flat mirrors arranged in rings of latitude. Every frame
 * each visible tile is projected to the screen and shaded by three coloured lamps that
 * circle the ball. A tile only lights up when it faces a lamp almost exactly, which is
 * what makes a real mirror ball glitter rather than glow.
 */
import { TAU, hslToRgb, neonLightness } from '../core/util.js';

const ROWS = 12;
const TILES_AT_EQUATOR = 26;
const GAP = 0.012; // radians of dark grout between tiles

/** Stable pseudo-random value per tile, so each mirror has its own slight tilt. */
const tileNoise = (row, col) => ((((row + 1) * 73856093) ^ ((col + 1) * 19349663)) >>> 0) % 1000 / 1000;

export function createDiscoBall(canvas, palette) {
    const ctx = canvas.getContext('2d');
    let size = 0;
    let dpr = 1;
    let rotation = 0;
    const glints = [];

    function resize() {
        size = canvas.clientWidth || 120;
        dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = canvas.height = Math.round(size * dpr);
    }
    addEventListener('resize', resize);
    resize();

    function frame(clock) {
        if (!size) return;
        rotation += clock.dt * (0.22 + 0.6 * clock.drive);
        const cx = size / 2;
        const cy = size / 2;
        const R = size / 2 - 6;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, size, size);

        // Three lamps orbiting the ball, biased towards the viewer so highlights stay visible.
        const boost = 0.85 + 0.55 * clock.pulse * clock.drive;
        const lamps = palette.shown.map((hue, i) => {
            const a = clock.time * (0.45 + i * 0.21) + i * 2.1;
            const x = Math.cos(a);
            const y = 0.3 + 0.35 * Math.sin(clock.time * 0.31 + i * 1.9);
            const z = 0.95 + 0.55 * Math.sin(a);
            const length = Math.hypot(x, y, z);
            const [r, g, b] = hslToRgb(hue, 1, neonLightness(hue));
            return { x: x / length, y: y / length, z: z / length, r: r * boost, g: g * boost, b: b * boost };
        });

        const body = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.35, R * 0.1, cx, cy, R);
        body.addColorStop(0, '#2c2540');
        body.addColorStop(1, '#05030b');
        ctx.fillStyle = body;
        ctx.beginPath();
        ctx.arc(cx, cy, R, 0, TAU);
        ctx.fill();

        glints.length = 0;
        const latStep = Math.PI / ROWS;
        for (let row = 0; row < ROWS; row++) {
            const lat0 = -Math.PI / 2 + row * latStep + GAP;
            const lat1 = lat0 + latStep - GAP * 2;
            const lat = (lat0 + lat1) / 2;
            const cosLat = Math.cos(lat);
            const count = Math.max(6, Math.round(TILES_AT_EQUATOR * cosLat));
            const lonStep = TAU / count;
            const y0 = cy - R * Math.sin(lat0);
            const y1 = cy - R * Math.sin(lat1);
            const r0 = R * Math.cos(lat0);
            const r1 = R * Math.cos(lat1);
            const ny = Math.sin(lat);

            for (let col = 0; col < count; col++) {
                const lon = rotation + (col + 0.5) * lonStep;
                const nz = cosLat * Math.cos(lon);
                if (nz < 0.05) continue; // facing away from the viewer
                const nx = cosLat * Math.sin(lon);
                const a = lon - lonStep / 2 + GAP;
                const b = lon + lonStep / 2 - GAP;

                // Ambient: cool grey, brighter towards the viewer, each tile slightly different.
                const noise = tileNoise(row, col);
                const ambient = (0.13 + 0.26 * nz) * (0.7 + 0.6 * noise);
                let red = ambient * 0.85;
                let green = ambient * 0.8;
                let blue = ambient * 1.05;
                let peak = 0;
                // A fixed white key light from the upper left keeps the ball glossy between passes.
                const key = Math.max(0, -0.45 * nx + 0.55 * ny + 0.7 * nz) ** 7 * 0.55;
                red += key;
                green += key;
                blue += key;
                for (const lamp of lamps) {
                    const facing = nx * lamp.x + ny * lamp.y + nz * lamp.z;
                    if (facing <= 0) continue;
                    const shine = facing ** 11; // a tight highlight: a mirror, not a matte ball
                    red += lamp.r * shine;
                    green += lamp.g * shine;
                    blue += lamp.b * shine;
                    if (shine > peak) peak = shine;
                }

                ctx.fillStyle = `rgb(${Math.min(255, red * 255) | 0} ${Math.min(255, green * 255) | 0} ${Math.min(255, blue * 255) | 0})`;
                ctx.beginPath();
                ctx.moveTo(cx + r0 * Math.sin(a), y0);
                ctx.lineTo(cx + r0 * Math.sin(b), y0);
                ctx.lineTo(cx + r1 * Math.sin(b), y1);
                ctx.lineTo(cx + r1 * Math.sin(a), y1);
                ctx.closePath();
                ctx.fill();

                if (peak > 0.86) glints.push(cx + R * nx, cy - R * ny, peak);
            }
        }

        // Lens flares on the tiles catching a lamp head-on.
        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = 'rgb(255 255 255 / 0.85)';
        ctx.lineWidth = 1;
        const reach = 5 + 9 * clock.drive + 6 * clock.pulse * clock.drive;
        for (let i = 0; i < glints.length; i += 3) {
            const length = reach * glints[i + 2];
            ctx.beginPath();
            ctx.moveTo(glints[i] - length, glints[i + 1]);
            ctx.lineTo(glints[i] + length, glints[i + 1]);
            ctx.moveTo(glints[i], glints[i + 1] - length);
            ctx.lineTo(glints[i], glints[i + 1] + length);
            ctx.stroke();
        }
        ctx.globalCompositeOperation = 'source-over';

        // Darken the rim so it reads as a sphere, not a disc.
        const rim = ctx.createRadialGradient(cx, cy, R * 0.55, cx, cy, R);
        rim.addColorStop(0, 'rgb(0 0 0 / 0)');
        rim.addColorStop(1, 'rgb(0 0 0 / 0.6)');
        ctx.fillStyle = rim;
        ctx.beginPath();
        ctx.arc(cx, cy, R, 0, TAU);
        ctx.fill();
    }

    return { frame };
}
