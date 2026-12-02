/**
 * The two watchers in this add-on react to a burst of `management` events by coalescing
 * it into one re-read: a user flipping several extensions in a row must not trigger one
 * `getAll()` per extension, and a browser that fires an install event per unpacked
 * resource must not trigger one snapshot comparison per event.
 *
 * The returned function disposes both the timer and the underlying subscription, so a
 * caller can install and remove a watcher without tracking either separately.
 */
export interface DebouncedSubscriptionOptions {
  subscribe(listener: () => void): () => void;
  debounceMs: number;
  onDue(): void;
}

export function createDebouncedSubscription({
  subscribe,
  debounceMs,
  onDue,
}: DebouncedSubscriptionOptions): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;

  const schedule = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      onDue();
    }, debounceMs);
  };

  const unsubscribe = subscribe(schedule);

  return () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    unsubscribe();
  };
}
