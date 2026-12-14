/**
 * A tiny publish/subscribe hub. Modules talk through events instead of importing
 * each other, so the audio engine, the lights and the UI stay independent.
 */
export function createBus() {
    const topics = new Map();

    return {
        /** Subscribe. Returns a function that unsubscribes. */
        on(type, handler) {
            if (!topics.has(type)) topics.set(type, new Set());
            topics.get(type).add(handler);
            return () => topics.get(type)?.delete(handler);
        },

        emit(type, detail) {
            const handlers = topics.get(type);
            if (!handlers) return;
            for (const handler of [...handlers]) {
                try {
                    handler(detail);
                } catch (error) {
                    // One broken listener must never take the rest of the show down.
                    console.error(`[bus] "${type}" listener failed`, error);
                }
            }
        },
    };
}

export const bus = createBus();
