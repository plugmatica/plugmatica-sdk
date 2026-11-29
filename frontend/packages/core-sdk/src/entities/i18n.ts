/**
 * A translation namespace required by a plugin at runtime.
 * @category Localization contracts
 */
export type RuntimeI18nDependency = {
  /** Translation namespace required by the plugin. */
  namespace: string;
  /** Compatible version of the required namespace contract. */
  version: string;
};

/**
 * Browser-safe i18n metadata for an executable plugin.
 * Package resource paths are deliberately not exposed here; the runtime owns
 * resource resolution and serves effective bundles through bundleEndpoint.
 * @category Localization contracts
 */
export type RuntimePluginI18n = {
  /** Primary translation namespace owned by the plugin. */
  namespace: string;
  /** Default locale supplied by the plugin translations. */
  defaultLocale: string;
  /** Translation namespace dependencies required by the plugin. */
  requires: RuntimeI18nDependency[];
};

/**
 * Runtime localization bootstrap metadata required before rendering the shell.
 * @category Localization contracts
 */
export type RuntimeI18nBootstrap = {
  /** Public runtime endpoint, e.g. /api/i18n/bundles. */
  bundleEndpoint: string;

  /**
   * Revision of the effective runtime i18n configuration. It changes when
   * translations, provider selections or scoped overrides change.
   */
  revision: string;

  /** Namespaces that should be loaded before the shell is displayed. */
  eagerNamespaces: string[];
};
