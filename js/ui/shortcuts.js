/**
 * Keyboard shortcuts and the sheet that documents them.
 *
 * Shortcuts never fire while the user is typing, while a dialog is open, or when the
 * focused control already has its own meaning for the key (Space on a button, arrows on
 * a slider), so they cannot fight the browser's built-in keyboard behaviour.
 */
import { $ } from '../core/util.js';

const NON_TEXT_INPUTS = new Set(['radio', 'checkbox', 'range', 'button', 'submit', 'reset', 'file', 'color']);

export function createShortcuts(actions) {
    const help = $('#help');
    const openHelp = () => {
        if (typeof help.showModal === 'function' && !help.open) help.showModal();
    };
    $('#help-btn').addEventListener('click', openHelp);
    help.addEventListener('click', (event) => {
        if (event.target === help) help.close();
    });

    document.addEventListener('keydown', (event) => {
        if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
        if (document.querySelector('dialog[open]')) return;

        const target = event.target instanceof Element ? event.target : null;
        const tag = target?.tagName ?? '';
        const isInput = tag === 'INPUT';
        if (target?.isContentEditable || tag === 'TEXTAREA' || tag === 'SELECT' || (isInput && !NON_TEXT_INPUTS.has(target.type))) return;
        const hasOwnSpace = isInput || tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY';

        switch (event.key) {
            case ' ':
                if (hasOwnSpace) return;
                event.preventDefault(); // do not scroll the page
                if (!event.repeat) actions.drop();
                break;
            case 'ArrowLeft':
                if (!isInput) actions.previous();
                break;
            case 'ArrowRight':
                if (!isInput) actions.next();
                break;
            case 's':
            case 'S':
                actions.save();
                break;
            case 'd':
            case 'D':
                actions.download();
                break;
            case 'f':
            case 'F':
                actions.zoom();
                break;
            case 'm':
            case 'M':
                actions.sound();
                break;
            case '1':
            case '2':
            case '3':
                actions.level(Number(event.key) - 1);
                break;
            case '?':
                openHelp();
                break;
            default:
        }
    });
}
