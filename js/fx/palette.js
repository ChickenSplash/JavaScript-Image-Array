/**
 * The lighting designer. Samples each new image, finds its three most characterful hues
 * and retunes the whole venue to match: CSS custom properties for the interface, uniforms
 * for the shader, sprite colours for the sparkles.
 *
 * Only hue is taken from the photo. Saturation and lightness are always pushed to neon,
 * so a muted landscape still produces club lighting, just in its own colours.
 */
import { damp, hueDistance, lerpHue, rgbToHsl } from '../core/util.js';

const DEFAULT_HUES = [318, 187, 265]; // magenta, cyan, violet
const SAMPLE = 28; // the image is squashed to 28×28 pixels before analysis
const BINS = 24; // 15° of hue per bin

/** @returns {number[] | null} three hues, or null if the image has no real colour (or cannot be read). */
function analyse(img) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SAMPLE;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    let pixels;
    try {
        ctx.drawImage(img, 0, 0, SAMPLE, SAMPLE);
        pixels = ctx.getImageData(0, 0, SAMPLE, SAMPLE).data;
    } catch {
        return null; // a cross-origin image without CORS headers taints the canvas
    }

    const weight = new Float32Array(BINS);
    const sin = new Float32Array(BINS);
    const cos = new Float32Array(BINS);
    let total = 0;
    for (let i = 0; i < pixels.length; i += 4) {
        const [h, s, l] = rgbToHsl(pixels[i] / 255, pixels[i + 1] / 255, pixels[i + 2] / 255);
        // Chroma: how colourful the pixel really is. Near-black and near-white count for little.
        const chroma = s * (1 - Math.abs(2 * l - 1));
        if (chroma < 0.08) continue;
        const w = chroma * Math.sqrt(chroma);
        const bin = Math.floor(h / (360 / BINS)) % BINS;
        const rad = (h * Math.PI) / 180;
        weight[bin] += w;
        sin[bin] += w * Math.sin(rad);
        cos[bin] += w * Math.cos(rad);
        total += w;
    }
    if (total < SAMPLE * SAMPLE * 0.004) return null;

    const hueOf = (bin) => ((Math.atan2(sin[bin], cos[bin]) * 180) / Math.PI + 360) % 360;
    const pick = (taken, minDistance) => {
        let best = -1;
        for (let bin = 0; bin < BINS; bin++) {
            if (weight[bin] <= (best === -1 ? 0 : weight[best])) continue;
            const hue = hueOf(bin);
            if (taken.every((other) => hueDistance(hue, other) >= minDistance)) best = bin;
        }
        return best;
    };

    const first = pick([], 0);
    if (first === -1) return null;
    const hues = [hueOf(first)];

    // A second and third hue only count if the photo really contains them; otherwise
    // invent harmonious partners so a single-colour image still gets a full rig.
    const second = pick(hues, 50);
    hues.push(second !== -1 && weight[second] > weight[first] * 0.06 ? hueOf(second) : (hues[0] + 155) % 360);
    const third = pick(hues, 40);
    hues.push(third !== -1 && weight[third] > weight[first] * 0.04 ? hueOf(third) : (hues[0] + 300) % 360);
    return hues;
}

/** For colourless images: a stable palette derived from the photo id. */
function fromSeed(seed) {
    const base = (Math.abs(seed) * 47) % 360;
    return [base, (base + 130) % 360, (base + 235) % 360];
}

export function createPalette() {
    const root = document.documentElement.style;
    const palette = {
        /** Target hues. Everything that draws colour eases towards these. */
        hues: [...DEFAULT_HUES],
        shown: [...DEFAULT_HUES],

        fromImage(img, seed = 0) {
            this.hues = analyse(img) ?? (seed ? fromSeed(seed) : [...DEFAULT_HUES]);
        },

        /** Ease the interface colours towards the target. Called every frame. */
        update(clock) {
            const k = damp(2.2, clock.dt);
            for (let i = 0; i < 3; i++) {
                if (hueDistance(this.shown[i], this.hues[i]) < 0.3) continue;
                this.shown[i] = lerpHue(this.shown[i], this.hues[i], k);
                root.setProperty(`--h${i + 1}`, this.shown[i].toFixed(1));
            }
        },
    };
    return palette;
}
