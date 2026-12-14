/**
 * Full-size viewer, built on the native <dialog> element so focus trapping, Escape to
 * close and the inert background all come from the browser rather than from custom code.
 */
import { shotUrl } from '../api/picsum.js';
import { $, clamp } from '../core/util.js';

export function createLightbox({ onDownload }) {
    const dialog = $('#lightbox');
    const img = $('#lightbox-img');
    const caption = $('#lightbox-caption');
    const prev = $('#lightbox-prev');
    const next = $('#lightbox-next');

    let items = [];
    let index = 0;
    let token = 0;

    function paint() {
        const shot = items[index];
        if (!shot) return dialog.close();
        const id = ++token;

        const place = items.length > 1 ? ` · ${index + 1} of ${items.length}` : '';
        caption.textContent = `#${shot.id} · ${shot.author || 'Photographer unknown'} · ${shot.w} × ${shot.h}${place}`;
        prev.hidden = next.hidden = items.length < 2;

        dialog.classList.add('is-loading');
        img.alt = `Photo ${shot.id}${shot.author ? ` by ${shot.author}` : ''}`;
        // Intrinsic size up front, so the dialog takes its final shape before the pixels arrive.
        img.width = shot.w;
        img.height = shot.h;
        img.onload = () => {
            if (id === token) dialog.classList.remove('is-loading');
        };
        img.onerror = () => {
            if (id !== token) return;
            dialog.classList.remove('is-loading');
            caption.textContent = 'That image could not be loaded.';
        };
        img.src = shotUrl(shot);
    }

    function step(delta) {
        if (items.length < 2) return;
        index = (index + delta + items.length) % items.length;
        paint();
    }

    prev.addEventListener('click', () => step(-1));
    next.addEventListener('click', () => step(1));
    $('#lightbox-close').addEventListener('click', () => dialog.close());
    $('#lightbox-download').addEventListener('click', () => onDownload(items[index]));

    dialog.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowLeft') step(-1);
        else if (event.key === 'ArrowRight') step(1);
    });
    // A click that lands on the dialog itself (not its contents) is a click on the backdrop.
    dialog.addEventListener('click', (event) => {
        if (event.target === dialog) dialog.close();
    });
    dialog.addEventListener('close', () => {
        token++;
        img.removeAttribute('src');
    });

    return {
        /** @param {object[]} list shots to page through @param {number} start index to open on */
        open(list, start = 0) {
            if (!list?.length) return;
            if (typeof dialog.showModal !== 'function') {
                window.open(shotUrl(list[start] ?? list[0]), '_blank', 'noopener');
                return;
            }
            items = [...list];
            index = clamp(start, 0, items.length - 1);
            if (!dialog.open) dialog.showModal();
            paint();
        },
    };
}
