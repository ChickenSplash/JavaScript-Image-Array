/**
 * Notifications. Messages stack in a corner, announce themselves to screen readers,
 * dismiss themselves, and never pile up: repeating a message that is already on screen
 * just refreshes it.
 */
import { $, h, icon } from '../core/util.js';

const host = $('#toasts');
const live = new Map(); // message text → { node, restart }
const MAX_VISIBLE = 4;

function remove(message, node) {
    if (live.get(message)?.node === node) live.delete(message);
    if (!node.isConnected || node.classList.contains('is-leaving')) return;
    node.classList.add('is-leaving');
    setTimeout(() => node.remove(), 260);
}

/**
 * @param {string} message
 * @param {'info'|'success'|'error'} type
 */
export function toast(message, type = 'info') {
    if (!message || !host) return;

    const existing = live.get(message);
    if (existing?.node.isConnected && !existing.node.classList.contains('is-leaving')) {
        // Same message again: restart its countdown and give it a nudge instead of stacking a copy.
        existing.restart();
        existing.node.classList.remove('is-bumped');
        void existing.node.offsetWidth; // restart the CSS animation
        existing.node.classList.add('is-bumped');
        return;
    }

    const node = h(
        'div',
        { class: `toast toast--${type}`, role: type === 'error' ? 'alert' : 'status' },
        h('span', { class: 'toast__text', text: message }),
        h('button', { class: 'toast__close', type: 'button', 'aria-label': 'Dismiss', onclick: () => remove(message, node) }, icon('close')),
    );

    let timer = 0;
    const duration = type === 'error' ? 6500 : 3800;
    const restart = () => {
        clearTimeout(timer);
        timer = setTimeout(() => remove(message, node), duration);
    };
    // Reading takes as long as it takes: pause the countdown under the pointer or focus.
    node.addEventListener('pointerenter', () => clearTimeout(timer));
    node.addEventListener('pointerleave', restart);
    node.addEventListener('focusin', () => clearTimeout(timer));
    node.addEventListener('focusout', restart);

    live.set(message, { node, restart });
    host.append(node);
    while (host.children.length > MAX_VISIBLE) host.firstElementChild.remove();
    timer = setTimeout(() => remove(message, node), duration);
}
