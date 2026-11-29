import type { FederatedModuleLoader } from "@plugmatica/plugin-sdk/host";

/** Map of canonical test module keys to their in-memory module values. */
export type InMemoryFederatedModules = Readonly<Record<string, unknown>>;

/** Describes one federated-module load request captured by the test registry. */
export type InMemoryModuleRequest = Readonly<{
  pluginIdentifier: string;
  module: string;
}>;

/** Mutable in-memory federated-module registry used by host/runtime tests. */
export type InMemoryModuleRegistry = {
  /** Current canonical module-key to module-value mapping. */
  readonly modules: ReadonlyMap<string, unknown>;
  /** Ordered module load requests observed since creation or the last clear. */
  readonly requests: readonly InMemoryModuleRequest[];
  /** Federated module loader backed by this registry. */
  readonly loadModule: FederatedModuleLoader;
  /**
   * Registers or replaces a federated module value.
   * @param pluginIdentifier - Plugin that owns the exposed module.
   * @param module - Module exposure name, with or without the `./` prefix.
   * @param value - Value returned when the module is loaded.
   */
  register(pluginIdentifier: string, module: string, value: unknown): void;
  /**
   * Removes a federated module from the registry.
   * @param pluginIdentifier - Plugin that owns the exposed module.
   * @param module - Module exposure name, with or without the `./` prefix.
   */
  remove(pluginIdentifier: string, module: string): void;
  /** Removes all registered modules. */
  clear(): void;
  /** Clears only the captured module-load request history. */
  clearRequests(): void;
};

/**
 * Produces the canonical in-memory key for a plugin's federated module exposure.
 *
 * @param pluginIdentifier - Plugin that owns the module.
 * @param module - Module exposure name, with or without the `./` prefix.
 * @returns Canonical `<plugin>::./<module>` key.
 */
export function moduleKey(pluginIdentifier: string, module: string): string {
  const normalized = module.startsWith("./") ? module : `./${module}`;
  return `${pluginIdentifier}::${normalized}`;
}

/**
 * Creates an in-memory federated-module registry and request recorder.
 *
 * @param initial - Optional canonical module-key to value map used to seed the registry.
 * @returns Registry with a host-compatible module loader and mutation helpers.
 *
 * @example
 * ```ts
 * const modules = createInMemoryModuleRegistry({
 *   "acme.plugin::./CustomerTab": { default: CustomerTab },
 * });
 * const loaded = await modules.loadModule("acme.plugin", "./CustomerTab");
 * ```
 */
export function createInMemoryModuleRegistry(
  initial: InMemoryFederatedModules = {},
): InMemoryModuleRegistry {
  const values = new Map<string, unknown>(Object.entries(initial));
  const requests: InMemoryModuleRequest[] = [];
  const loadModule: FederatedModuleLoader = async (
    pluginIdentifier,
    module,
  ) => {
    requests.push({ pluginIdentifier, module });
    const key = moduleKey(pluginIdentifier, module);
    if (!values.has(key)) {
      throw new Error(`Test federated module '${key}' is not registered.`);
    }
    return values.get(key);
  };
  return {
    get modules() {
      return values;
    },
    get requests() {
      return requests;
    },
    loadModule,
    register(pluginIdentifier, module, value) {
      values.set(moduleKey(pluginIdentifier, module), value);
    },
    remove(pluginIdentifier, module) {
      values.delete(moduleKey(pluginIdentifier, module));
    },
    clear() {
      values.clear();
    },
    clearRequests() {
      requests.splice(0, requests.length);
    },
  };
}
