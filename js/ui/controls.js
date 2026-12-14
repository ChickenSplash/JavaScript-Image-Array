/**
 * The deck (image settings and the big button) and the booth (sound and intensity).
 * Inputs write to the store; the store announces the change; this module repaints from
 * the store. That round trip means a keyboard shortcut and a click always agree.
 */
import { bus } from '../core/bus.js';
import { store, LIMITS, isValidSize } from '../core/store.js';
import { $, $$, clamp } from '../core/util.js';

const SIZE_HINT = `Use whole numbers from ${LIMITS.minSize} to ${LIMITS.maxSize}.`;

export function createControls({ onDrop, onSoundToggle }) {
    const width = $('#width');
    const height = $('#height');
    const sizeError = $('#size-error');
    const presets = $$('#presets .chip');
    const grayscale = $('#grayscale');
    const blur = $('#blur');
    const blurOut = $('#blur-out');
    const dropBtn = $('#drop-btn');
    const dropLabel = $('#drop-label');
    const soundBtn = $('#sound-btn');
    const soundLabel = $('#sound-label');
    const volume = $('#volume');
    const levelInputs = $$('#level input');

    /* ---------- dimensions ---------- */

    /** The size of this device's screen in real pixels, clamped to what Picsum will serve. */
    function screenSize() {
        const ratio = window.devicePixelRatio || 1;
        const fit = (value) => clamp(Math.round(value * ratio), LIMITS.minSize, LIMITS.maxSize);
        return { w: fit(window.screen.width), h: fit(window.screen.height) };
    }

    function showSizeError(visible) {
        sizeError.hidden = !visible;
        sizeError.textContent = visible ? SIZE_HINT : '';
    }

    /** Read the two fields. Marks invalid ones and returns null unless both are usable. */
    function readSize() {
        const okW = isValidSize(width.value);
        const okH = isValidSize(height.value);
        width.setAttribute('aria-invalid', String(!okW));
        height.setAttribute('aria-invalid', String(!okH));
        showSizeError(!(okW && okH));
        return okW && okH ? { width: Number(width.value), height: Number(height.value) } : null;
    }

    function onSizeInput() {
        const size = readSize();
        if (size) store.setSettings(size);
    }

    /** On leaving a field, repair it instead of leaving the user stuck with an error. */
    function onSizeCommit(event) {
        const input = event.target;
        const n = Math.round(Number(input.value));
        const fallback = input === width ? store.state.settings.width : store.state.settings.height;
        input.value = String(Number.isFinite(n) && input.value.trim() !== '' ? clamp(n, LIMITS.minSize, LIMITS.maxSize) : fallback);
        onSizeInput();
    }

    for (const input of [width, height]) {
        input.addEventListener('input', onSizeInput);
        input.addEventListener('change', onSizeCommit);
        // Enter in a size field: tidy the value, then drop an image at that size.
        input.addEventListener('keydown', (event) => {
            if (event.key !== 'Enter' || event.isComposing) return;
            event.preventDefault();
            onSizeCommit(event);
            if (readSize()) onDrop();
        });
    }

    $('#size-form').addEventListener('submit', (event) => event.preventDefault());

    $('#swap-btn').addEventListener('click', () => {
        const { width: w, height: h } = store.state.settings;
        store.setSettings({ width: h, height: w });
    });

    for (const chip of presets) {
        chip.addEventListener('click', () => {
            const size = 'screen' in chip.dataset ? screenSize() : { w: Number(chip.dataset.w), h: Number(chip.dataset.h) };
            store.setSettings({ width: size.w, height: size.h });
        });
    }

    /* ---------- effects ---------- */

    grayscale.addEventListener('change', () => store.setSettings({ grayscale: grayscale.checked }));
    blur.addEventListener('input', () => store.setSettings({ blur: clamp(Math.round(Number(blur.value)) || 0, 0, LIMITS.maxBlur) }));

    /* ---------- the big button ---------- */

    dropBtn.addEventListener('click', () => onDrop());
    bus.on('drop:start', () => {
        dropBtn.setAttribute('aria-busy', 'true');
        dropBtn.classList.add('is-busy');
        dropLabel.textContent = 'Building up';
    });
    bus.on('drop:end', () => {
        dropBtn.removeAttribute('aria-busy');
        dropBtn.classList.remove('is-busy');
        dropLabel.textContent = 'Drop an image';
    });
    bus.on('drop:busy', () => {
        // Pressed again mid-fetch: acknowledge it with a shake rather than an error message.
        dropBtn.classList.remove('is-shaking');
        void dropBtn.offsetWidth;
        dropBtn.classList.add('is-shaking');
    });
    bus.on('settings:invalid', () => {
        readSize();
        (isValidSize(width.value) ? height : width).focus();
    });

    /* ---------- booth ---------- */

    soundBtn.addEventListener('click', () => onSoundToggle());
    volume.addEventListener('input', () => store.setSettings({ volume: clamp(Number(volume.value) / 100, 0, 1) }));
    for (const input of levelInputs) {
        input.addEventListener('change', () => {
            if (input.checked) store.setSettings({ level: Number(input.value) });
        });
    }

    /* ---------- paint from state ---------- */

    function paint() {
        const s = store.state.settings;
        // Never overwrite a field the user is in the middle of typing into.
        if (document.activeElement !== width || isValidSize(width.value)) width.value = String(s.width);
        if (document.activeElement !== height || isValidSize(height.value)) height.value = String(s.height);
        readSize(); // re-mark validity from what the fields now contain

        const screen = screenSize();
        for (const chip of presets) {
            const target = 'screen' in chip.dataset ? screen : { w: Number(chip.dataset.w), h: Number(chip.dataset.h) };
            chip.setAttribute('aria-pressed', String(target.w === s.width && target.h === s.height));
        }

        grayscale.checked = s.grayscale;
        blur.value = String(s.blur);
        blurOut.textContent = String(s.blur);
        volume.value = String(Math.round(s.volume * 100));
        for (const input of levelInputs) input.checked = Number(input.value) === s.level;
    }

    bus.on('settings', paint);
    paint();

    return {
        /** Reflect whether the soundtrack is playing. */
        setSound(on) {
            soundBtn.setAttribute('aria-pressed', String(on));
            soundLabel.textContent = on ? 'Sound on' : 'Sound off';
            document.documentElement.classList.toggle('is-sounding', on);
            if (on) document.documentElement.classList.add('has-sounded'); // stops the button beckoning
        },
        dropButton: dropBtn,
    };
}
