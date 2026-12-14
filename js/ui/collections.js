/**
 * Collections: named by email address, stored in this browser only.
 *
 * With no backend the email is just a label, so the app gives it a real use anyway:
 * "Email it" opens the visitor's own mail client with the collection's links ready to
 * send to that address. Collections can also be exported to a file and imported again,
 * which is the no-server way to move them between browsers.
 */
import { bus } from '../core/bus.js';
import { store, shotKey, LIMITS } from '../core/store.js';
import { shotUrl, thumbUrl } from '../api/picsum.js';
import { $, h, icon, reconcile, copyText, saveBlob } from '../core/util.js';
import { toast } from './toast.js';

const MAX_IMPORT_BYTES = 2_000_000;
const MAILTO_BUDGET = 1800; // mail clients and browsers truncate very long mailto: links

const REASONS = {
    invalid: 'That does not look like an email address.',
    exists: 'That email already has a collection.',
    full: `That is the limit: ${LIMITS.collections} collections.`,
};

export function createCollections({ onOpen, onChange }) {
    const form = $('#email-form');
    const input = $('#email');
    const error = $('#email-error');
    const list = $('#email-list');
    const hint = $('#email-hint');
    const title = $('#collection-title');
    const count = $('#collection-count');
    const empty = $('#collection-empty');
    const grid = $('#grid');
    const mailBtn = $('#mail-btn');
    const copyBtn = $('#copy-all-btn');
    const exportBtn = $('#export-btn');
    const importBtn = $('#import-btn');
    const importFile = $('#import-file');
    const deleteBtn = $('#delete-collection-btn');
    const deleteLabel = $('#delete-collection-label');

    const active = () => store.state.active;
    const shots = () => (active() ? store.state.collections[active()] ?? [] : []);

    /* ---------- adding an email ---------- */

    function showError(text) {
        error.textContent = text ?? '';
        error.hidden = !text;
        input.setAttribute('aria-invalid', String(Boolean(text)));
    }

    form.addEventListener('submit', (event) => {
        event.preventDefault();
        const result = store.addCollection(input.value);
        if (!result.ok) {
            showError(REASONS[result.reason]);
            if (result.reason === 'exists') store.setActive(result.email); // take them to it
            input.focus();
            input.select();
            return;
        }
        showError(null);
        input.value = '';
        toast(`Collection started for ${result.email}`, 'success');
    });
    input.addEventListener('input', () => showError(null));

    /* ---------- collection actions ---------- */

    mailBtn.addEventListener('click', () => {
        const email = active();
        const items = shots();
        if (!email || !items.length) return;
        const subject = `Your image collection (${items.length} ${items.length === 1 ? 'photo' : 'photos'})`;
        const intro = 'Here are the photos saved for you:\n\n';
        let body = intro;
        let included = 0;
        for (const shot of items) {
            const line = `${shotUrl(shot)}\n`;
            if (encodeURIComponent(body + line).length > MAILTO_BUDGET) break;
            body += line;
            included++;
        }
        if (included < items.length) body += `\n...and ${items.length - included} more. Use "Copy links" for the full list.`;
        location.href = `mailto:${encodeURIComponent(email).replace('%40', '@')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    });

    copyBtn.addEventListener('click', async () => {
        const items = shots();
        if (!items.length) return;
        const ok = await copyText(items.map((shot) => shotUrl(shot)).join('\n'));
        toast(ok ? `Copied ${items.length} ${items.length === 1 ? 'link' : 'links'}` : 'Copying was blocked by the browser.', ok ? 'success' : 'error');
    });

    exportBtn.addEventListener('click', () => {
        const blob = new Blob([JSON.stringify(store.exportCollections(), null, 2)], { type: 'application/json' });
        saveBlob(blob, `image-collections-${new Date().toISOString().slice(0, 10)}.json`);
        toast('Collections exported', 'success');
    });

    importBtn.addEventListener('click', () => importFile.click());
    importFile.addEventListener('change', async () => {
        const file = importFile.files?.[0];
        importFile.value = ''; // so choosing the same file again still fires "change"
        if (!file) return;
        if (file.size > MAX_IMPORT_BYTES) {
            toast('That file is too large to be a collection export.', 'error');
            return;
        }
        try {
            const result = store.importCollections(JSON.parse(await file.text()));
            if (!result.found) toast('No collections found in that file.', 'error');
            else if (!result.images && !result.collections) toast('Nothing new in that file.', 'info');
            else toast(`Imported ${result.images} ${result.images === 1 ? 'photo' : 'photos'} across ${result.found} ${result.found === 1 ? 'collection' : 'collections'}`, 'success');
        } catch {
            toast('That file could not be read as a collection export.', 'error');
        }
    });

    // Deleting a collection takes two presses.
    let armed = 0;
    function disarm() {
        clearTimeout(armed);
        armed = 0;
        deleteLabel.textContent = 'Delete';
        deleteBtn.classList.remove('is-armed');
    }
    deleteBtn.addEventListener('click', () => {
        const email = active();
        if (!email) return;
        if (!armed) {
            deleteLabel.textContent = 'Press again to delete';
            deleteBtn.classList.add('is-armed');
            armed = setTimeout(disarm, 3500);
            return;
        }
        disarm();
        store.removeCollection(email);
        toast(`Deleted the collection for ${email}`, 'success');
    });
    deleteBtn.addEventListener('blur', disarm);

    /* ---------- rendering ---------- */

    function createChip(email) {
        const radio = h('input', { type: 'radio', name: 'collection', value: email, class: 'sr-only' });
        radio.addEventListener('change', () => {
            if (radio.checked) store.setActive(email);
        });
        return h('label', { class: 'chip chip--radio' }, radio, h('span', { class: 'chip__text', text: email }), h('span', { class: 'chip__count' }));
    }

    function createCard(shot) {
        const key = shotKey(shot);
        const label = `photo ${shot.id}${shot.author ? ` by ${shot.author}` : ''}`;
        const img = h('img', { class: 'card__img', alt: '', loading: 'lazy', decoding: 'async', draggable: false, src: thumbUrl(shot, 480) });
        const card = h(
            'article',
            { class: 'card' },
            h(
                'button',
                {
                    class: 'card__open',
                    type: 'button',
                    'aria-label': `Open ${label}`,
                    onclick: () => onOpen(shots(), shots().findIndex((item) => shotKey(item) === key)),
                },
                img,
            ),
            h('p', { class: 'card__meta' }, h('span', { class: 'card__id', text: `#${shot.id}` }), h('span', { class: 'card__author', text: shot.author || 'Unknown' }), h('span', { class: 'card__size', text: `${shot.w}×${shot.h}` })),
            h(
                'button',
                {
                    class: 'card__remove',
                    type: 'button',
                    'aria-label': `Remove ${label} from this collection`,
                    title: 'Remove',
                    onclick: () => {
                        if (store.removeShot(active(), key)) toast('Removed from the collection', 'success');
                    },
                },
                icon('close'),
            ),
        );
        img.addEventListener('error', () => card.classList.add('is-broken'), { once: true });
        return card;
    }

    function render() {
        const { collections } = store.state;
        const emails = Object.keys(collections);
        const email = active();
        const items = shots();

        reconcile(list, emails, (e) => e, createChip, (node, e) => {
            node.firstElementChild.checked = e === email;
            node.classList.toggle('is-active', e === email);
            node.lastElementChild.textContent = String(collections[e].length);
        });
        hint.hidden = emails.length > 0;

        title.textContent = email ? email : 'No collections yet';
        count.hidden = !email;
        count.textContent = `${items.length} ${items.length === 1 ? 'photo' : 'photos'}`;

        mailBtn.hidden = copyBtn.hidden = !items.length;
        exportBtn.hidden = !emails.length;
        deleteBtn.hidden = !email;
        if (!email) disarm();

        if (!email) empty.textContent = 'Add an email on the deck to start a collection, then save the images you like with the heart.';
        else if (!items.length) empty.textContent = 'Looks empty in here. Drop an image and hit the heart to save it, or delete this collection.';
        empty.hidden = items.length > 0;

        // Newest first: what was just saved appears where the eye already is.
        reconcile(grid, [...items].reverse(), shotKey, createCard);

        onChange?.();
    }

    bus.on('collections', render);
    render();

    return {
        focusEmail() {
            input.focus();
        },
    };
}
