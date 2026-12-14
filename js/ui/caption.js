/**
 * The strip under the stage: what you are looking at, and what you can do with it.
 */
import { bus } from '../core/bus.js';
import { store } from '../core/store.js';
import { shotUrl } from '../api/picsum.js';
import { $, copyText } from '../core/util.js';
import { toast } from './toast.js';

export function createCaption({ onSave, onDownload, onZoom }) {
    const id = $('#shot-id');
    const author = $('#shot-author');
    const size = $('#shot-size');
    const save = $('#save-btn');
    const saveLabel = $('#save-label');
    const download = $('#download-btn');
    const copy = $('#copy-btn');
    const zoom = $('#zoom-btn');
    const source = $('#source-link');

    save.addEventListener('click', () => onSave());
    download.addEventListener('click', () => onDownload(store.current()));
    zoom.addEventListener('click', () => onZoom());
    copy.addEventListener('click', async () => {
        const shot = store.current();
        if (!shot) return;
        const ok = await copyText(shotUrl(shot));
        toast(ok ? 'Link copied' : 'Copying was blocked by the browser.', ok ? 'success' : 'error');
    });

    function paint() {
        const shot = store.current();
        const has = Boolean(shot);

        id.textContent = has ? `#${shot.id}` : '';
        author.textContent = has ? (shot.author ? `Photo by ${shot.author}` : 'Photographer unknown') : 'Nothing on the decks yet';
        const effects = has ? [shot.gray && 'greyscale', shot.blur && `blur ${shot.blur}`].filter(Boolean) : [];
        size.textContent = has ? [`${shot.w} × ${shot.h}`, ...effects].join(' · ') : '';

        for (const button of [save, download, copy, zoom]) button.disabled = !has;

        const saved = store.isSaved(shot);
        save.setAttribute('aria-pressed', String(saved));
        saveLabel.textContent = saved ? 'Saved' : 'Save';

        source.hidden = !(has && shot.src);
        if (has && shot.src) source.href = shot.src;
        else source.removeAttribute('href');
    }

    bus.on('history', paint);
    bus.on('collections', paint);
    paint();

    return { saveButton: save };
}
