export type FederatedModuleCacheStats = Readonly<{
  resolvedEntries: number;
  inFlightEntries: number;
  hits: number;
  inFlightJoins: number;
  misses: number;
  loadsStarted: number;
  loadsCompleted: number;
  loadsFailed: number;
}>;

/**
 * Small host-side cache for federated module resolution.
 *
 * Successful values are retained separately from in-flight work so the hot
 * path does not allocate another promise and simultaneous callers share one
 * network/module-evaluation request. Failed loads are deliberately not cached;
 * a later render may retry after a transient remote outage or deployment race.
 */
export class FederatedModuleCache {
  readonly #resolved = new Map<string, unknown>();
  readonly #inFlight = new Map<string, Promise<unknown>>();
  readonly #versions = new Map<string, number>();
  #epoch = 0;
  #hits = 0;
  #inFlightJoins = 0;
  #misses = 0;
  #loadsStarted = 0;
  #loadsCompleted = 0;
  #loadsFailed = 0;

  get stats(): FederatedModuleCacheStats {
    return Object.freeze({
      resolvedEntries: this.#resolved.size,
      inFlightEntries: this.#inFlight.size,
      hits: this.#hits,
      inFlightJoins: this.#inFlightJoins,
      misses: this.#misses,
      loadsStarted: this.#loadsStarted,
      loadsCompleted: this.#loadsCompleted,
      loadsFailed: this.#loadsFailed,
    });
  }

  has(key: string): boolean {
    return this.#resolved.has(key);
  }

  /**
   * A component prepared from an asynchronous module load may be cached only
   * while its *same* resolved module remains current. Uninstall, a new remote
   * entry, and a reset all invalidate stale in-flight resolutions.
   */
  isCurrentResolved(key: string, value: unknown): boolean {
    return this.#resolved.has(key) && Object.is(this.#resolved.get(key), value);
  }

  async load<T>(key: string, loader: () => Promise<T>): Promise<T> {
    if (this.#resolved.has(key)) {
      this.#hits += 1;
      return this.#resolved.get(key) as T;
    }

    const existing = this.#inFlight.get(key);
    if (existing) {
      this.#inFlightJoins += 1;
      return existing as Promise<T>;
    }

    this.#misses += 1;
    this.#loadsStarted += 1;

    const version = this.#versions.get(key) ?? 0;
    const epoch = this.#epoch;
    const pending = Promise.resolve().then(loader);
    this.#inFlight.set(key, pending);

    try {
      const value = await pending;
      if (
        this.#epoch === epoch &&
        (this.#versions.get(key) ?? 0) === version &&
        this.#inFlight.get(key) === pending
      ) {
        this.#resolved.set(key, value);
      }
      this.#loadsCompleted += 1;
      return value;
    } catch (error) {
      this.#loadsFailed += 1;
      throw error;
    } finally {
      if (this.#inFlight.get(key) === pending) {
        this.#inFlight.delete(key);
      }
    }
  }

  invalidate(key: string): boolean {
    const resolved = this.#resolved.delete(key);
    // In-flight requests are not cancelled. Bump the key generation so an old
    // completion cannot repopulate the cache or delete a newer retry.
    const pending = this.#inFlight.delete(key);
    this.#versions.set(key, (this.#versions.get(key) ?? 0) + 1);
    return resolved || pending;
  }

  invalidateWhere(predicate: (key: string) => boolean): number {
    let count = 0;
    for (const key of [...this.#resolved.keys(), ...this.#inFlight.keys()]) {
      if (predicate(key) && this.invalidate(key)) count += 1;
    }
    return count;
  }

  clear(): void {
    this.#epoch += 1;
    this.#resolved.clear();
    this.#inFlight.clear();
    this.#versions.clear();
  }

  reset(): void {
    this.clear();
    this.#hits = 0;
    this.#inFlightJoins = 0;
    this.#misses = 0;
    this.#loadsStarted = 0;
    this.#loadsCompleted = 0;
    this.#loadsFailed = 0;
  }
}

export function federatedModuleCacheKey(value: {
  identifier: string;
  producerName: string;
  expose: string;
  entry: string;
}): string {
  return [value.identifier, value.producerName, value.expose, value.entry].join(
    "::",
  );
}
