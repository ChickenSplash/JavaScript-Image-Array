/**
 * The house band: a small techno groovebox built from raw Web Audio nodes.
 * No samples and no audio files. Every kick, hat, bass note and synth line is
 * synthesised on the fly, so the soundtrack costs zero bytes to download.
 *
 *   drums ─────────────────┐
 *   bass, lead, pad → duck ─┼→ filter → compressor → master → speakers
 *   lead → tape-style delay ┘                └→ analyser (drives the lights)
 *   riser, impact (fx) ────────────────────→ compressor
 *
 * "duck" is a gain that dips on every kick (sidechain pumping). "filter" is a DJ-style
 * low-pass that opens up as the intensity level rises.
 *
 * Timing: a setInterval wakes up every 25 ms and schedules any notes that fall inside the
 * next 140 ms on the audio clock. The audio clock, not the timer, decides when notes sound,
 * so the groove stays tight even when the main thread is busy drawing.
 */
import { clamp, mulberry32 } from '../core/util.js';

const BPM = 128;
const STEPS_PER_BAR = 16;
const LOOKAHEAD = 0.14; // seconds of audio scheduled ahead of "now"
const TICK_MS = 25;

const A2 = 45; // MIDI note of the key centre (A minor)
const midiToHz = (note) => 440 * 2 ** ((note - 69) / 12);

// One chord per bar: Am · Am · F · G. Roots are semitone offsets from A.
const ROOTS = [0, 0, -4, -2];
const CHORDS = [[0, 3, 7], [0, 3, 7], [0, 4, 7], [0, 4, 7]];
// A minor pentatonic over two octaves: any combination of these sounds intentional.
const SCALE = [0, 3, 5, 7, 10, 12, 15, 17, 19];

const FILTER_BY_LEVEL = [1500, 9000, 18000];

export class Engine {
    /** @param {BaseAudioContext} [context] Pass an OfflineAudioContext to render without speakers (tests). */
    constructor(context = null) {
        this.ctx = context;
        this.running = false;
        this.level = 1;
        this.volume = 0.7;
        this.building = false;
        this.buildSteps = 0;
        this.dropAt = Infinity;
        this.stepIndex = 0;
        this.t0 = 0;
        this.timer = 0;
        this.riser = null;
        this.pattern = [];
        this.setSeed(1);
        if (context) this.#build();
    }

    static get supported() {
        return typeof AudioContext === 'function';
    }

    get beatDur() {
        return 60 / BPM;
    }

    get stepDur() {
        return this.beatDur / 4;
    }

    /* ---------- signal chain ---------- */

    #build() {
        const ctx = (this.ctx ??= new AudioContext({ latencyHint: 'interactive' }));

        this.master = ctx.createGain();
        this.master.gain.value = this.volume;

        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.value = -16;
        compressor.knee.value = 12;
        compressor.ratio.value = 5;
        compressor.attack.value = 0.004;
        compressor.release.value = 0.2;

        this.filter = ctx.createBiquadFilter();
        this.filter.type = 'lowpass';
        this.filter.Q.value = 0.8;
        this.filter.frequency.value = FILTER_BY_LEVEL[this.level];

        this.analyser = ctx.createAnalyser();
        this.analyser.fftSize = 512;
        this.analyser.smoothingTimeConstant = 0.72;
        this.bins = new Uint8Array(this.analyser.frequencyBinCount);

        this.drums = ctx.createGain();
        this.duck = ctx.createGain();
        this.fx = ctx.createGain();

        // Dotted-eighth feedback delay: the classic "bigger than it is" trick for a synth lead.
        this.delay = ctx.createDelay(1);
        this.delay.delayTime.value = this.beatDur * 0.75;
        const feedback = ctx.createGain();
        feedback.gain.value = 0.36;
        const dampen = ctx.createBiquadFilter();
        dampen.type = 'lowpass';
        dampen.frequency.value = 2400;
        const wet = ctx.createGain();
        wet.gain.value = 0.32;
        this.delay.connect(dampen).connect(feedback).connect(this.delay);
        this.delay.connect(wet).connect(this.duck);

        this.drums.connect(this.filter);
        this.duck.connect(this.filter);
        this.filter.connect(compressor);
        this.fx.connect(compressor);
        compressor.connect(this.analyser);
        compressor.connect(this.master).connect(ctx.destination);

        // Two seconds of white noise, reused by the hats, clap, riser and crash.
        const length = Math.floor(ctx.sampleRate * 2);
        this.noise = ctx.createBuffer(1, length, ctx.sampleRate);
        const data = this.noise.getChannelData(0);
        for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    }

    #noiseSource(t, duration) {
        const source = this.ctx.createBufferSource();
        source.buffer = this.noise;
        source.loop = true;
        source.start(t, Math.random() * 1.5);
        source.stop(t + duration);
        return source;
    }

    /* ---------- instruments ---------- */

    #kick(t, velocity) {
        const { ctx } = this;
        const osc = ctx.createOscillator();
        const amp = ctx.createGain();
        // A sine that dives from "thwack" to sub in a few milliseconds.
        osc.frequency.setValueAtTime(170, t);
        osc.frequency.exponentialRampToValueAtTime(54, t + 0.06);
        osc.frequency.exponentialRampToValueAtTime(42, t + 0.3);
        amp.gain.setValueAtTime(0.0001, t);
        amp.gain.linearRampToValueAtTime(velocity, t + 0.003);
        amp.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);
        osc.connect(amp).connect(this.drums);
        osc.start(t);
        osc.stop(t + 0.36);

        // Sidechain: everything melodic steps aside for the kick, then swells back.
        const duck = this.duck.gain;
        duck.cancelScheduledValues(t);
        duck.setTargetAtTime(0.22, t, 0.006);
        duck.setTargetAtTime(1, t + 0.07, 0.085);
    }

    #hat(t, velocity, open) {
        const { ctx } = this;
        const length = open ? 0.2 : 0.045;
        const highpass = ctx.createBiquadFilter();
        highpass.type = 'highpass';
        highpass.frequency.value = open ? 6800 : 8500;
        const amp = ctx.createGain();
        amp.gain.setValueAtTime(velocity, t);
        amp.gain.exponentialRampToValueAtTime(0.0001, t + length);
        this.#noiseSource(t, length + 0.02).connect(highpass).connect(amp).connect(this.drums);
    }

    #clap(t, velocity) {
        const { ctx } = this;
        const bandpass = ctx.createBiquadFilter();
        bandpass.type = 'bandpass';
        bandpass.frequency.value = 1350;
        bandpass.Q.value = 0.9;
        const amp = ctx.createGain();
        amp.gain.setValueAtTime(0.0001, t);
        // Three quick slaps, then one that rings: several pairs of hands, not one.
        for (const offset of [0, 0.011, 0.022]) {
            amp.gain.setValueAtTime(velocity, t + offset);
            amp.gain.exponentialRampToValueAtTime(velocity * 0.15, t + offset + 0.009);
        }
        amp.gain.setValueAtTime(velocity, t + 0.033);
        amp.gain.exponentialRampToValueAtTime(0.0001, t + 0.21);
        this.#noiseSource(t, 0.24).connect(bandpass).connect(amp).connect(this.drums);
    }

    #bass(t, note, velocity, length) {
        const { ctx } = this;
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.value = midiToHz(note);
        const lowpass = ctx.createBiquadFilter();
        lowpass.type = 'lowpass';
        lowpass.Q.value = 6;
        lowpass.frequency.setValueAtTime(950, t);
        lowpass.frequency.exponentialRampToValueAtTime(170, t + length);
        const amp = ctx.createGain();
        amp.gain.setValueAtTime(0.0001, t);
        amp.gain.linearRampToValueAtTime(velocity, t + 0.006);
        amp.gain.setValueAtTime(velocity, t + length * 0.6);
        amp.gain.exponentialRampToValueAtTime(0.0001, t + length);
        osc.connect(lowpass).connect(amp).connect(this.duck);
        osc.start(t);
        osc.stop(t + length + 0.02);
    }

    #lead(t, note, accent, length) {
        const { ctx } = this;
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.value = midiToHz(note);
        // A resonant filter snapping shut is the whole "acid" sound.
        const lowpass = ctx.createBiquadFilter();
        lowpass.type = 'lowpass';
        lowpass.Q.value = 11;
        lowpass.frequency.setValueAtTime(accent ? 4200 : 2300, t);
        lowpass.frequency.exponentialRampToValueAtTime(380, t + length);
        const amp = ctx.createGain();
        const peak = (accent ? 0.21 : 0.14) * (this.level === 2 ? 1.15 : 1);
        amp.gain.setValueAtTime(0.0001, t);
        amp.gain.linearRampToValueAtTime(peak, t + 0.004);
        amp.gain.exponentialRampToValueAtTime(0.0001, t + length);
        osc.connect(lowpass).connect(amp);
        amp.connect(this.duck);
        amp.connect(this.delay);
        osc.start(t);
        osc.stop(t + length + 0.02);
    }

    #pad(t, root, chord, length) {
        const { ctx } = this;
        const lowpass = ctx.createBiquadFilter();
        lowpass.type = 'lowpass';
        lowpass.frequency.value = this.level === 0 ? 700 : 1300;
        const amp = ctx.createGain();
        amp.gain.setValueAtTime(0.0001, t);
        amp.gain.linearRampToValueAtTime(0.045, t + 0.3);
        amp.gain.setValueAtTime(0.045, t + length - 0.25);
        amp.gain.linearRampToValueAtTime(0.0001, t + length + 0.15);
        lowpass.connect(amp).connect(this.duck);
        for (const semitone of chord) {
            for (const detune of [-9, 9]) {
                const osc = ctx.createOscillator();
                osc.type = 'sawtooth';
                osc.frequency.value = midiToHz(root + 12 + semitone);
                osc.detune.value = detune;
                osc.connect(lowpass);
                osc.start(t);
                osc.stop(t + length + 0.2);
            }
        }
    }

    #impact(t) {
        const { ctx } = this;
        // The floor drops out...
        const sub = ctx.createOscillator();
        sub.frequency.setValueAtTime(120, t);
        sub.frequency.exponentialRampToValueAtTime(34, t + 0.6);
        const subAmp = ctx.createGain();
        subAmp.gain.setValueAtTime(0.0001, t);
        subAmp.gain.linearRampToValueAtTime(0.8, t + 0.005);
        subAmp.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
        sub.connect(subAmp).connect(this.fx);
        sub.start(t);
        sub.stop(t + 0.95);
        // ...and a crash washes over the top.
        const highpass = ctx.createBiquadFilter();
        highpass.type = 'highpass';
        highpass.frequency.value = 2600;
        const crashAmp = ctx.createGain();
        crashAmp.gain.setValueAtTime(0.28, t);
        crashAmp.gain.exponentialRampToValueAtTime(0.0001, t + 1.3);
        this.#noiseSource(t, 1.35).connect(highpass).connect(crashAmp).connect(this.fx);
    }

    /* ---------- sequencer ---------- */

    #playStep(index, t) {
        const step = index % STEPS_PER_BAR;
        const bar = Math.floor(index / STEPS_PER_BAR) % ROOTS.length;
        const root = A2 + ROOTS[bar];
        const level = this.level;
        const building = this.building && t < this.dropAt - 0.001;

        if (building) {
            // Build-up: no kick, no bass, and a clap roll that doubles in speed as it goes.
            const steps = this.buildSteps++;
            const every = steps < 8 ? 4 : steps < 16 ? 2 : 1;
            if (step % every === 0) this.#clap(t, clamp(0.2 + steps * 0.012, 0.2, 0.5));
        } else {
            if (step % 4 === 0) this.#kick(t, level === 0 ? 0.6 : 0.95);
            if (level >= 1 && (step === 4 || step === 12)) this.#clap(t, 0.5);
            if (step % 4 === 2) this.#bass(t, root - 12, level === 0 ? 0.2 : 0.3, this.stepDur * 1.8);
            if (level === 2 && step % 8 === 7) this.#bass(t, root, 0.2, this.stepDur * 0.8);
        }

        if (step % 4 === 2) this.#hat(t, level === 0 ? 0.09 : 0.21, level >= 1);
        else if (level >= 1 && step % 2 === 1) this.#hat(t, 0.08, false);
        else if (level === 2 && step % 4 !== 0) this.#hat(t, 0.06, false);

        if (step === 0) this.#pad(t, root, CHORDS[bar], this.beatDur * 4);

        const note = this.pattern[step];
        if (note && level >= 1) {
            this.#lead(t, A2 + 12 + note.semitone, note.accent, this.stepDur * (note.long ? 1.9 : 0.95));
        }
    }

    /** Schedule every step that starts before `horizon` (seconds on the audio clock). */
    scheduleUntil(horizon) {
        while (this.t0 + this.stepIndex * this.stepDur < horizon) {
            this.#playStep(this.stepIndex, this.t0 + this.stepIndex * this.stepDur);
            this.stepIndex++;
        }
    }

    #tick() {
        const now = this.ctx.currentTime;
        // If the timer was starved (background tab, long pause), skip ahead on the grid
        // rather than firing a burst of late notes.
        const behind = now - (this.t0 + this.stepIndex * this.stepDur);
        if (behind > 0.05) this.stepIndex += Math.ceil(behind / this.stepDur);
        this.scheduleUntil(now + LOOKAHEAD);
    }

    /* ---------- transport ---------- */

    /** Must be called from a user gesture the first time (browser autoplay rules). */
    async start() {
        if (!this.ctx) this.#build();
        await this.ctx.resume();
        if (this.running) return;
        const now = this.ctx.currentTime;
        this.t0 = now + 0.06;
        this.stepIndex = 0;
        this.building = false;
        this.dropAt = Infinity;
        this.master.gain.cancelScheduledValues(now);
        this.master.gain.setValueAtTime(0.0001, now);
        this.master.gain.setTargetAtTime(this.volume, now, 0.12);
        this.running = true;
        this.timer = setInterval(() => this.#tick(), TICK_MS);
        this.#tick();
    }

    stop() {
        if (!this.running) return;
        this.running = false;
        clearInterval(this.timer);
        this.cancelBuildup();
        const now = this.ctx.currentTime;
        this.master.gain.cancelScheduledValues(now);
        this.master.gain.setTargetAtTime(0.0001, now, 0.05);
        // Suspend once the fade has finished so a silent context does not burn battery.
        setTimeout(() => {
            if (!this.running) this.ctx.suspend().catch(() => {});
        }, 400);
    }

    /** Pause without losing the groove position (tab hidden), then pick up where it left off. */
    async hold(paused) {
        if (!this.ctx || !this.running) return;
        try {
            if (paused) await this.ctx.suspend();
            else await this.ctx.resume();
        } catch {
            /* a context that refuses to change state simply keeps its current one */
        }
    }

    setVolume(volume) {
        this.volume = clamp(volume, 0, 1);
        if (this.running) this.master.gain.setTargetAtTime(Math.max(0.0001, this.volume), this.ctx.currentTime, 0.03);
    }

    setLevel(level) {
        this.level = clamp(level, 0, 2);
        this.filter?.frequency.setTargetAtTime(FILTER_BY_LEVEL[this.level], this.ctx.currentTime, 0.25);
    }

    /**
     * Derive the 16-step lead line from a number. Each photo id therefore has its own
     * melody, and going back to a photo brings its melody back.
     */
    setSeed(seed) {
        const random = mulberry32((Math.abs(Math.floor(seed)) + 1) * 2654435761);
        let position = Math.floor(random() * 4);
        this.pattern = Array.from({ length: STEPS_PER_BAR }, (_, step) => {
            const onBeat = step % 4 === 0;
            if (random() > (onBeat ? 0.85 : 0.5)) return null;
            // Wander up and down the scale instead of jumping at random.
            position = clamp(position + Math.round((random() - 0.5) * 4), 0, SCALE.length - 1);
            return { semitone: SCALE[position], accent: random() < 0.28, long: random() < 0.2 };
        });
    }

    /* ---------- the drop ---------- */

    /** Start the build-up: the kick drops out, a clap roll and a noise riser take over. */
    buildup() {
        if (!this.running || this.building) return;
        const { ctx } = this;
        const now = ctx.currentTime;
        this.building = true;
        this.buildSteps = 0;
        this.dropAt = Infinity;

        const bandpass = ctx.createBiquadFilter();
        bandpass.type = 'bandpass';
        bandpass.Q.value = 2.2;
        bandpass.frequency.setValueAtTime(320, now);
        bandpass.frequency.exponentialRampToValueAtTime(7500, now + 2.6);
        const amp = ctx.createGain();
        amp.gain.setValueAtTime(0.0001, now);
        amp.gain.exponentialRampToValueAtTime(0.22, now + 2.6);
        const source = this.#noiseSource(now, 30);
        source.connect(bandpass).connect(amp).connect(this.fx);
        this.riser = { source, amp };
    }

    #endRiser(t) {
        if (!this.riser) return;
        const { source, amp } = this.riser;
        this.riser = null;
        amp.gain.cancelScheduledValues(t);
        amp.gain.setTargetAtTime(0.0001, t, 0.015);
        source.stop(t + 0.2);
    }

    /**
     * Resolves on the next beat that is at least `minDelay` seconds away, so the image
     * can land exactly on the kick. Also tells the sequencer when to bring the kick back.
     */
    untilNextBeat(minDelay = 0.25) {
        if (!this.running) return Promise.resolve();
        const now = this.ctx.currentTime;
        const beats = Math.ceil((now + minDelay - this.t0) / this.beatDur);
        this.dropAt = this.t0 + beats * this.beatDur;
        return new Promise((resolve) => setTimeout(resolve, Math.max(0, (this.dropAt - now) * 1000)));
    }

    /** The payoff: riser cuts, sub boom and crash hit, kick returns. */
    drop() {
        if (!this.running || !this.building) return;
        const t = Math.max(this.ctx.currentTime, Number.isFinite(this.dropAt) ? this.dropAt : 0);
        this.dropAt = t;
        this.#endRiser(t);
        this.#impact(t);
        // `building` stays true until the scheduler has passed dropAt, then normal play resumes.
        setTimeout(() => {
            this.building = false;
            this.dropAt = Infinity;
        }, Math.max(0, (t - this.ctx.currentTime) * 1000) + 30);
    }

    /** The fetch failed: let the groove come back without the fanfare. */
    cancelBuildup() {
        if (!this.building) return;
        this.building = false;
        this.dropAt = Infinity;
        if (this.ctx) this.#endRiser(this.ctx.currentTime);
    }

    /** A small rising arpeggio, played when an image is saved. */
    chime() {
        if (!this.running) return;
        const { ctx } = this;
        const now = ctx.currentTime;
        [12, 19, 24, 31].forEach((semitone, i) => {
            const t = now + i * 0.055;
            const osc = ctx.createOscillator();
            osc.type = 'triangle';
            osc.frequency.value = midiToHz(A2 + 24 + semitone);
            const amp = ctx.createGain();
            amp.gain.setValueAtTime(0.0001, t);
            amp.gain.linearRampToValueAtTime(0.13, t + 0.005);
            amp.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
            osc.connect(amp);
            amp.connect(this.fx);
            amp.connect(this.delay);
            osc.start(t);
            osc.stop(t + 0.35);
        });
    }

    /* ---------- what the lights read ---------- */

    /** Position in beats since the music started, corrected for output latency. Null when silent. */
    beatPosition() {
        if (!this.running) return null;
        const latency = this.ctx.outputLatency || this.ctx.baseLatency || 0;
        return (this.ctx.currentTime - latency - this.t0) / this.beatDur;
    }

    /** Rough loudness of three frequency bands, each 0..1. */
    readBands(out) {
        this.analyser.getByteFrequencyData(this.bins);
        const average = (from, to) => {
            let sum = 0;
            for (let i = from; i < to; i++) sum += this.bins[i];
            return sum / ((to - from) * 255);
        };
        out.bass = average(0, 3); // up to about 280 Hz
        out.mid = average(3, 40);
        out.high = average(40, 128);
        return out;
    }

    /** Raw spectrum for the little equaliser in the header. */
    readSpectrum() {
        this.analyser.getByteFrequencyData(this.bins);
        return this.bins;
    }
}

export const BEATS_PER_MINUTE = BPM;
