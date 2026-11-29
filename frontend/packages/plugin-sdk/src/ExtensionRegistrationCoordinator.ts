/** Exactly-once successful transition coordinator used by extension registration. */
export class ExtensionRegistrationCoordinator {
  readonly #state = new Map<string, Promise<void>>();
  run(key: string, transition: () => void | Promise<void>): Promise<void> {
    const existing = this.#state.get(key);
    if (existing) return existing;
    const pending = Promise.resolve().then(transition);
    this.#state.set(key, pending);
    void pending.catch(() => {
      if (this.#state.get(key) === pending) this.#state.delete(key);
    });
    return pending;
  }
  has(key: string): boolean {
    return this.#state.has(key);
  }
  reset(): void {
    this.#state.clear();
  }
}
