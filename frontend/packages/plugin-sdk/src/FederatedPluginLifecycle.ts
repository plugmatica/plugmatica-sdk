/**
 * Host-local invalidation signal for federated plugin *identity*, independent
 * of any individual exposed module. A same-URL reinstall may have the same
 * cache key, so URL changes alone cannot notify mounted React consumers.
 *
 * This is a synchronous in-process lifecycle notification, not an event bus
 * or a persisted plugin event. It carries no plugin-owned data.
 */
export class FederatedPluginLifecycle {
  #sequence = 0;
  #resetRevision = 0;
  readonly #revisions = new Map<string, number>();
  readonly #listeners = new Map<string, Set<() => void>>();

  revision(identifier: string): number {
    return this.#revisions.get(identifier) ?? this.#resetRevision;
  }

  subscribe(identifier: string, callback: () => void): () => void {
    let listeners = this.#listeners.get(identifier);
    if (!listeners) {
      listeners = new Set();
      this.#listeners.set(identifier, listeners);
    }
    listeners.add(callback);
    return () => {
      listeners?.delete(callback);
      if (listeners?.size === 0) this.#listeners.delete(identifier);
    };
  }

  invalidate(identifier: string): void {
    this.#revisions.set(identifier, ++this.#sequence);
    for (const notify of [...(this.#listeners.get(identifier) ?? [])]) notify();
  }

  reset(): void {
    this.#resetRevision = ++this.#sequence;
    this.#revisions.clear();
    for (const listeners of [...this.#listeners.values()]) {
      for (const notify of [...listeners]) notify();
    }
  }
}
