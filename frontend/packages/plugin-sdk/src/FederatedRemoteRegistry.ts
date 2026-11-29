/**
 * One currently registered federated remote and its generation.
 */
export type FederatedRemoteRegistration = Readonly<{
  pluginIdentifier: string;
  producerName: string;
  registrationName: string;
  entry: string;
  generation: number;
}>;
/**
 * Snapshot of registrations tracked by a federated remote registry.
 */
export type FederatedRemoteRegistryStats = Readonly<{
  registrations: number;
  generations: ReadonlyArray<FederatedRemoteRegistration>;
}>;
/**
 * Resolved remote registration returned by the federated remote registry.
 */
export type FederatedRemoteResolution = Readonly<{
  registration: FederatedRemoteRegistration;
  replaced: boolean;
}>;
/**
 * Adapter used by the registry to register/unregister remotes in the Module Federation runtime.
 */
export type FederatedRemoteRuntimeAdapter = {
  /**
   * Register/update a federated remote in the Module Federation runtime.
   *
   * @param value Input value to normalize/convert.
   * @param force Force re-registration even when the resolved remote is unchanged.
   */
  register(
    value: { name: string; entry: string; producerName: string },
    force: boolean,
  ): void;
  /**
   * Remove a federated remote from the Module Federation runtime.
   *
   * @param name Remote registration name.
   */
  unregister?(name: string): void;
};
/**
 * Generation-aware registry that keeps Module Federation remote registrations consistent with resolved plugin URLs.
 */
export class FederatedRemoteRegistry {
  readonly #current = new Map<string, FederatedRemoteRegistration>();
  /**
   * Return current federated remote registration statistics.
   *
   * @returns Result returned by stats.
   */
  get stats(): FederatedRemoteRegistryStats {
    return Object.freeze({
      registrations: this.#current.size,
      generations: Object.freeze(
        [...this.#current.values()]
          .map((v) => Object.freeze({ ...v }))
          .sort((a, b) => a.registrationName.localeCompare(b.registrationName)),
      ),
    });
  }
  /**
   * Ensure the currently resolved remote is registered and return its generation.
   *
   * @param adapter Module Federation runtime adapter.
   * @param value Resolved plugin remote descriptor.
   * @returns Result returned by ensure.
   */
  ensure(
    adapter: FederatedRemoteRuntimeAdapter,
    value: { pluginIdentifier: string; producerName: string; entry: string },
  ): FederatedRemoteResolution {
    const key = owner(value.pluginIdentifier, value.producerName);
    const existing = this.#current.get(key);
    if (existing?.entry === value.entry)
      return Object.freeze({ registration: existing, replaced: false });
    const registrationName = stableRegistrationName(
      value.pluginIdentifier,
      value.producerName,
    );
    adapter.register(
      {
        name: registrationName,
        entry: value.entry,
        producerName: value.producerName,
      },
      Boolean(existing),
    );
    const next = Object.freeze({
      ...value,
      registrationName,
      generation: (existing?.generation ?? 0) + 1,
    });
    this.#current.set(key, next);
    return Object.freeze({ registration: next, replaced: Boolean(existing) });
  }
  /**
   * Invalidate all remote registrations associated with one plugin identifier.
   *
   * @param adapter Module Federation runtime adapter.
   * @param pluginIdentifier Plugin identifier to resolve/load.
   */
  invalidatePlugin(
    adapter: FederatedRemoteRuntimeAdapter,
    pluginIdentifier: string,
  ): void {
    for (const [key, value] of [...this.#current])
      if (value.pluginIdentifier === pluginIdentifier) {
        try {
          adapter.unregister?.(value.registrationName);
        } catch {}
        this.#current.delete(key);
      }
  }
  /**
   * Remove every registration tracked by this registry.
   *
   * @param adapter Module Federation runtime adapter.
   */
  reset(adapter: FederatedRemoteRuntimeAdapter): void {
    for (const value of this.#current.values()) {
      try {
        adapter.unregister?.(value.registrationName);
      } catch {}
    }
    this.#current.clear();
  }
}
function owner(pluginIdentifier: string, producerName: string) {
  return `${pluginIdentifier}::${producerName}`;
}
function stableRegistrationName(
  pluginIdentifier: string,
  producerName: string,
) {
  return `pm_${pluginIdentifier.replace(/[^a-zA-Z0-9_]/g, "_")}_${simpleHash(producerName)}`;
}
function simpleHash(value: string) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}
