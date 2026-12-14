/**
 * The conductor. One requestAnimationFrame loop drives every visual effect, and every
 * effect reads the same `clock` object, so lasers, sparkles and glows all hit together.
 *
 * With the soundtrack on, the beat comes from the audio clock and the energy from the
 * real frequency spectrum. With it off, the clock keeps counting at the same tempo and
 * fakes the energy: a silent disco.
 */
import { bus } from '../core/bus.js';
import { BEATS_PER_MINUTE } from '../audio/engine.js';
import { damp } from '../core/util.js';

export const clock = {
    time: 0, // seconds since page load
    dt: 0.016, // seconds since the previous frame
    beat: 0, // beats elapsed, fractional
    phase: 0, // 0..1 position inside the current beat
    pulse: 0, // 1 on the beat, decaying to 0 before the next
    bass: 0,
    mid: 0,
    high: 0,
    level: 1, // 0 chill, 1 party, 2 rave (the user's choice)
    drive: 0.5, // level smoothed to 0..1, for effects that should fade between modes
    flash: 0, // set to 1 on a drop, decays over about half a second
    engine: null,
};

const listeners = [];
const bands = { bass: 0, mid: 0, high: 0 };
let frameId = 0;
let lastStamp = 0;
let lastWholeBeat = -1;
const silentStart = performance.now();

/** Register a function to run every frame. Listeners run in registration order. */
export function onFrame(listener) {
    listeners.push(listener);
}

/** Trigger the one-off burst used when an image lands. */
export function flash() {
    clock.flash = 1;
}

function frame(stamp) {
    frameId = requestAnimationFrame(frame);
    const dt = Math.min(0.1, Math.max(0.001, (stamp - lastStamp) / 1000));
    lastStamp = stamp;
    clock.time = stamp / 1000;
    clock.dt = dt;

    const engine = clock.engine;
    const audioBeat = engine?.beatPosition() ?? null;
    clock.beat = audioBeat ?? ((stamp - silentStart) / 1000) * (BEATS_PER_MINUTE / 60);
    clock.phase = clock.beat - Math.floor(clock.beat);
    // Fast attack, exponential decay: the shape of a kick drum.
    clock.pulse = clock.beat < 0 ? 0 : Math.min(1, clock.phase * 24) * Math.exp(-clock.phase * 4.2);

    if (audioBeat !== null) {
        engine.readBands(bands);
    } else {
        const offbeat = (clock.phase + 0.5) % 1;
        bands.bass = clock.pulse * 0.85;
        bands.mid = 0.3 + 0.15 * Math.sin(clock.time * 1.7);
        bands.high = Math.exp(-offbeat * 9) * 0.6;
    }
    const k = damp(18, dt);
    clock.bass += (bands.bass - clock.bass) * k;
    clock.mid += (bands.mid - clock.mid) * k;
    clock.high += (bands.high - clock.high) * k;

    clock.drive += (clock.level / 2 - clock.drive) * damp(2.5, dt);
    clock.flash *= Math.exp(-dt * 4.5);
    if (clock.flash < 0.002) clock.flash = 0;

    const whole = Math.floor(clock.beat);
    if (whole !== lastWholeBeat) {
        lastWholeBeat = whole;
        if (whole >= 0) bus.emit('beat', whole);
    }

    for (const listener of listeners) {
        try {
            listener(clock);
        } catch (error) {
            console.error('[clock] frame listener failed', error);
        }
    }
}

export function startClock() {
    if (frameId) return;
    lastStamp = performance.now();
    frameId = requestAnimationFrame(frame);
}

export function stopClock() {
    cancelAnimationFrame(frameId);
    frameId = 0;
}

// Nothing to conduct while nobody is watching.
document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopClock();
    else startClock();
});
