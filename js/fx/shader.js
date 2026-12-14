/**
 * The venue: a full-screen WebGL fragment shader behind the page. One draw call paints
 * drifting smoke, two fans of lasers, mirror-ball light spots, twinkling dust, a beat ring
 * and an LED strip along the floor, all tinted by the current palette and moved by the beat.
 *
 * The scene is soft glow, so it is rendered below native resolution and scaled up; if the
 * frame rate still struggles the resolution steps down further and, as a last resort, the
 * page drops its backdrop blur (the "lowfx" class).
 */
import { hslToRgb, lerpHue, damp, neonLightness } from '../core/util.js';

const VERTEX = `
attribute vec2 aPosition;
void main() {
    gl_Position = vec4(aPosition, 0.0, 1.0);
}`;

const FRAGMENT = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform vec2 uRes;
uniform float uTime;
uniform float uBeat;
uniform float uPulse;
uniform float uBass;
uniform float uHigh;
uniform float uDrive;   // 0 chill .. 1 rave
uniform float uFlash;
uniform vec3 uC1;
uniform vec3 uC2;
uniform vec3 uC3;

float hash21(vec2 p) {
    p = fract(p * vec2(234.34, 435.345));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
}

float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
    float value = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 4; i++) {
        value += amp * vnoise(p);
        p = p * 2.03 + 17.1;
        amp *= 0.5;
    }
    return value;
}

// Cycle smoothly through the three palette colours.
vec3 pal(float t) {
    t = fract(t) * 3.0;
    if (t < 1.0) return mix(uC1, uC2, t);
    if (t < 2.0) return mix(uC2, uC3, t - 1.0);
    return mix(uC3, uC1, t - 2.0);
}

// A beam leaving "origin" at "angle" (0 = straight down). Thin core, wide halo,
// widening and fading with distance like light through haze.
float beam(vec2 p, vec2 origin, float angle, float width) {
    vec2 d = p - origin;
    vec2 dir = vec2(sin(angle), -cos(angle));
    float along = dot(d, dir);
    float across = abs(d.x * dir.y - d.y * dir.x);
    float w = width * (1.0 + along * 3.0);
    float core = w / (across + w);
    core = core * core * core;
    float halo = (w * 9.0) / (across + w * 9.0);
    halo = halo * halo * 0.16;
    float reach = smoothstep(0.0, 0.06, along) * exp(-along * 0.85);
    return (core + halo) * reach;
}

void main() {
    vec2 uv = gl_FragCoord.xy / uRes;
    float aspect = uRes.x / uRes.y;
    vec2 p = vec2((uv.x - 0.5) * aspect, uv.y - 0.5);
    float t = uTime;
    float drive = uDrive;

    // Smoke.
    float haze = fbm(p * 1.4 + vec2(t * 0.035, -t * 0.02));
    float wisps = fbm(p * 3.1 - vec2(t * 0.05, t * 0.03) + haze);
    vec3 col = vec3(0.014, 0.007, 0.032);
    col += pal(haze * 0.9 + t * 0.01) * wisps * haze * (0.08 + 0.10 * drive);

    // Lasers from both top corners. More beams switch on as the intensity rises.
    float sweep = t * (0.22 + 0.5 * drive);
    float lit = 2.5 + 3.0 * drive;
    vec3 lasers = vec3(0.0);
    for (int i = 0; i < 6; i++) {
        float fi = float(i);
        float on = smoothstep(fi - 0.5, fi + 0.5, lit);
        float angle = 0.98 - fi * 0.16 + 0.3 * sin(sweep + fi * 0.55);
        float flicker = 0.7 + 0.3 * sin(t * 3.1 + fi * 1.7);
        float hueShift = fi / 6.0 + floor(uBeat * 0.25) * 0.17;
        lasers += pal(hueShift) * beam(p, vec2(-0.5 * aspect - 0.03, 0.57), angle, 0.0032) * flicker * on;
        lasers += pal(hueShift + 0.5) * beam(p, vec2(0.5 * aspect + 0.03, 0.57), -angle + 0.08 * sin(sweep * 1.3 + fi), 0.0032) * flicker * on;
    }
    float smoke = 0.35 + 1.15 * wisps;
    col += lasers * smoke * (0.6 + 0.5 * drive) * (0.75 + 0.8 * uPulse * drive + uFlash);

    // Mirror-ball reflections: a constellation of spots turning around the ball.
    vec3 spots = vec3(0.0);
    for (int i = 0; i < 14; i++) {
        float fi = float(i);
        float ang = t * (0.1 + 0.12 * drive) + fi * 2.399963;
        float rad = 0.2 + 0.6 * fract(fi * 0.618034);
        vec2 c = vec2(cos(ang) * rad * aspect * 0.62, 0.36 + sin(ang) * rad * 0.6 - rad * 0.45);
        vec2 d = p - c;
        d.x *= 0.72;
        float s = 1.0 - smoothstep(0.0, 0.02, length(d));
        spots += pal(fi * 0.21) * s * (0.55 + 0.45 * sin(t * 2.0 + fi * 3.1));
    }
    col += spots * (0.14 + 0.3 * drive);

    // Glitter in the air.
    vec2 cell = p * 36.0;
    vec2 id = floor(cell);
    vec2 local = fract(cell) - 0.5;
    float rnd = hash21(id);
    vec2 jitter = (vec2(hash21(id + 7.1), hash21(id + 3.7)) - 0.5) * 0.6;
    float star = step(0.93, rnd) * (1.0 - smoothstep(0.0, 0.11, length(local + jitter)));
    star *= 0.5 + 0.5 * sin(t * (1.5 + rnd * 5.0) + rnd * 60.0);
    col += star * mix(vec3(1.0), pal(rnd * 3.0), 0.5) * (0.3 + 0.5 * drive + 0.7 * uHigh * drive);

    // A ring of light blooming out from the stage on every beat.
    float ph = fract(uBeat);
    float ring = (1.0 - smoothstep(0.0, 0.035, abs(length(p - vec2(0.0, 0.05)) - ph * 1.15))) * (1.0 - ph);
    col += pal(floor(uBeat) * 0.25) * ring * 0.11 * drive;

    // LED strip along the floor, bouncing with the bass.
    float cells = 60.0;
    float cx = floor(uv.x * cells);
    float level = vnoise(vec2(cx * 0.45, floor(uBeat * 2.0) * 1.7));
    float barH = (0.01 + 0.07 * (0.2 + 0.8 * uBass) * level) * (0.35 + 0.65 * drive);
    float inBar = step(uv.y, barH) * step(0.14, fract(uv.x * cells));
    col += pal(cx / cells + t * 0.02) * inBar * (0.3 + 0.5 * (1.0 - uv.y / max(barH, 0.001)));
    col += pal(uv.x + t * 0.02) * exp(-uv.y * 9.0) * (0.05 + 0.14 * uBass * drive);

    // The drop: one soft burst of light from the middle of the room.
    col += pal(0.0) * uFlash * 0.14 * exp(-length(p) * 1.4);

    // Vignette, filmic roll-off so nothing clips, and a little dither against banding.
    col *= 1.0 - 0.38 * dot(p, p);
    col = 1.0 - exp(-col * 1.7);
    col = pow(col, vec3(0.92));
    col += (hash21(gl_FragCoord.xy + fract(t)) - 0.5) / 255.0;
    gl_FragColor = vec4(col, 1.0);
}`;

const UNIFORMS = ['uRes', 'uTime', 'uBeat', 'uPulse', 'uBass', 'uHigh', 'uDrive', 'uFlash', 'uC1', 'uC2', 'uC3'];

function compile(gl, type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(shader);
        gl.deleteShader(shader);
        throw new Error(`Shader failed to compile: ${log}`);
    }
    return shader;
}

/**
 * @param {HTMLCanvasElement} canvas
 * @param {{hues: number[]}} palette live palette; its hues are read every frame
 * @returns {{ok: boolean, render: (clock: object) => void}}
 */
export function createBackdrop(canvas, palette) {
    const root = document.documentElement;
    let gl = null;
    let uniforms = {};
    let quality = 0.7; // fraction of CSS pixels actually shaded
    let slowFrames = 0;
    let frames = 0;
    let width = 0;
    let height = 0;
    const shown = [...palette.hues]; // hues as currently drawn, easing towards the palette

    function setup() {
        gl =
            canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false }) ||
            canvas.getContext('experimental-webgl');
        if (!gl) throw new Error('WebGL is not available');

        const program = gl.createProgram();
        gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
        gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            throw new Error(`Shader program failed to link: ${gl.getProgramInfoLog(program)}`);
        }
        gl.useProgram(program);

        // One oversized triangle covers the screen with no diagonal seam.
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        const position = gl.getAttribLocation(program, 'aPosition');
        gl.enableVertexAttribArray(position);
        gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

        uniforms = Object.fromEntries(UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)]));
        width = height = 0; // force a resize on the next frame
    }

    function resize() {
        const scale = Math.min(window.devicePixelRatio || 1, 1) * quality;
        const w = Math.max(2, Math.round(window.innerWidth * scale));
        const h = Math.max(2, Math.round(window.innerHeight * scale));
        if (w === width && h === height) return;
        width = canvas.width = w;
        height = canvas.height = h;
        gl.viewport(0, 0, w, h);
    }

    /** Watch the frame time and trade resolution for smoothness when needed. */
    function adapt(dt) {
        frames++;
        if (frames < 30) return; // ignore start-up jank
        if (dt > 1 / 40) slowFrames++;
        if (frames % 90 !== 0) return;
        if (slowFrames > 30) {
            if (quality > 0.36) quality = Math.max(0.35, quality - 0.15);
            else root.classList.add('lowfx');
        }
        slowFrames = 0;
    }

    function render(clock) {
        if (!gl || gl.isContextLost()) return;
        adapt(clock.dt);
        resize();

        const k = damp(2.2, clock.dt);
        for (let i = 0; i < 3; i++) shown[i] = lerpHue(shown[i], palette.hues[i], k);

        gl.uniform2f(uniforms.uRes, width, height);
        gl.uniform1f(uniforms.uTime, clock.time % 3600);
        gl.uniform1f(uniforms.uBeat, Math.max(0, clock.beat) % 1024);
        gl.uniform1f(uniforms.uPulse, clock.pulse);
        gl.uniform1f(uniforms.uBass, clock.bass);
        gl.uniform1f(uniforms.uHigh, clock.high);
        gl.uniform1f(uniforms.uDrive, clock.drive);
        gl.uniform1f(uniforms.uFlash, clock.flash);
        gl.uniform3fv(uniforms.uC1, hslToRgb(shown[0], 1, neonLightness(shown[0])));
        gl.uniform3fv(uniforms.uC2, hslToRgb(shown[1], 1, neonLightness(shown[1])));
        gl.uniform3fv(uniforms.uC3, hslToRgb(shown[2], 1, neonLightness(shown[2])));
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    canvas.addEventListener('webglcontextlost', (event) => {
        event.preventDefault(); // tells the browser we intend to recover
    });
    canvas.addEventListener('webglcontextrestored', () => {
        try {
            setup();
        } catch (error) {
            console.warn('[backdrop] could not restore WebGL', error);
            gl = null;
            root.classList.add('no-webgl');
        }
    });

    try {
        setup();
        root.classList.add('has-webgl');
        return { ok: true, render };
    } catch (error) {
        console.warn('[backdrop] falling back to the CSS backdrop:', error.message);
        gl = null;
        root.classList.add('no-webgl');
        return { ok: false, render() {} };
    }
}
