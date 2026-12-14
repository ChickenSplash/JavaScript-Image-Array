/**
 * The reel: every image fetched this session (and remembered from the last one), as a
 * strip of thumbnails, plus the previous/next buttons either side of the stage.
 */
import { bus } from '../core/bus.js';
import { store } from '../core/store.js';
import { thumbUrl } from '../api/picsum.js';
import { $, h, reconcile } from '../core/util.js';

export function createHistory({ onGo }) {
    const strip = $('#reel');
    const counter = $('#counter');
    const prev = $('#prev-btn');
    const next = $('#next-btn');
    const clear = $('#clear-history');
    let lastCursor = -1;

    prev.addEventListener('click', () => onGo(store.state.cursor - 1));
    next.addEventListener('click', () => onGo(store.state.cursor + 1));

    // Clearing is destructive, so the button arms on the first press and acts on the second.
    let armed = 0;
    function disarm() {
        clearTimeout(armed);
        armed = 0;
        clear.textContent = 'Clear';
        clear.classList.remove('is-armed');
    }
    clear.addEventListener('click', () => {
        if (!armed) {
            clear.textContent = 'Sure?';
            clear.classList.add('is-armed');
            armed = setTimeout(disarm, 3000);
            return;
        }
        disarm();
        store.clearHistory();
    });
    clear.addEventListener('blur', disarm);

    function createThumb(shot) {
        const img = h('img', {
            class: 'thumb__img',
            alt: '',
            loading: 'lazy',
            decoding: 'async',
            draggable: false,
            src: thumbUrl(shot, 176),
        });
        // A thumbnail that fails to load should look deliberate, not broken.
        img.addEventListener('error', () => img.closest('.thumb')?.classList.add('is-broken'), { once: true });
        const button = h('button', { class: 'thumb', type: 'button' }, img, h('span', { class: 'thumb__id', text: `#${shot.id}` }));
        return h('li', { class: 'reel__item' }, button);
    }

    function render() {
        const { history, cursor } = store.state;

        reconcile(
            strip,
            history,
            (shot) => `${shot.t}:${shot.id}`,
            createThumb,
            (node, shot, index) => {
                const button = node.firstElementChild;
                const current = index === cursor;
                button.setAttribute('aria-label', `Show photo ${shot.id}${shot.author ? ` by ${shot.author}` : ''}, ${index + 1} of ${history.length}`);
                if (current) button.setAttribute('aria-current', 'true');
                else button.removeAttribute('aria-current');
                // Rebound on every render so the handler always carries the current position.
                button.onclick = () => onGo(index);
            },
        );

        counter.textContent = history.length ? `${cursor + 1} / ${history.length}` : '0 / 0';
        prev.disabled = cursor <= 0;
        next.disabled = cursor < 0 || cursor >= history.length - 1;
        clear.disabled = history.length <= 1;
        if (clear.disabled) disarm();

        if (cursor !== lastCursor) {
            lastCursor = cursor;
            // Keep the current thumbnail in view without yanking the whole page around.
            const active = strip.children[cursor];
            if (active) {
                const target = active.offsetLeft - (strip.clientWidth - active.offsetWidth) / 2;
                strip.scrollTo({ left: target, behavior: store.state.settings.level === 0 ? 'auto' : 'smooth' });
            }
        }
    }

    bus.on('history', render);
    render();
}
