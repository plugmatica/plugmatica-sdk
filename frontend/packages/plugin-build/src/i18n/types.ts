/**
 * Source location of an extracted or diagnosed frontend i18n message.
 */
export type I18nSourceLocation = {
  /**
   * Source file path.
   */
  file: string;
  /**
   * One-based source line when available.
   */
  line: number;
  /**
   * One-based source column when available.
   */
  column: number;
};

/**
 * Message reference extracted from plugin frontend source.
 */
export type ExtractedMessage = {
  /**
   * Fully qualified i18n reference as it appeared in source.
   */
  reference: string;
  /**
   * Generated localization or extension namespace.
   */
  namespace: string;
  /**
   * Locale dictionary key after namespace resolution.
   */
  key: string;
  /**
   * Whether the message belongs to the plugin-local namespace.
   */
  local: boolean;
  /**
   * Source locations contributing this message/catalogue entry.
   */
  sources: I18nSourceLocation[];
};

/**
 * Author-facing issue produced by plugin i18n scanning or validation.
 */
export type I18nScanIssue = {
  /**
   * Diagnostic severity.
   */
  severity: "error" | "warning";
  /**
   * Stable diagnostic code.
   */
  code: string;
  /**
   * Author-facing diagnostic message.
   */
  message: string;
  /**
   * Source file path.
   */
  file?: string;
  /**
   * One-based source line when available.
   */
  line?: number;
  /**
   * One-based source column when available.
   */
  column?: number;
  /** One-line source excerpt for actionable build diagnostics. */
  snippet?: string;
  /** Concrete remediation shown by the plugin-build CLI. */
  suggestion?: string;
};

/**
 * Messages and diagnostics produced by scanning plugin frontend source.
 */
export type I18nScanResult = {
  /**
   * Extracted or generated messages.
   */
  messages: ExtractedMessage[];
  /**
   * Validation or audit issues.
   */
  issues: I18nScanIssue[];
};

/**
 * Inputs controlling plugin i18n scanning, validation, and catalogue generation.
 */
export type PluginI18nBuildOptions = {
  /**
   * Plugin key.
   */
  pluginKey: string;
  /**
   * Plugin frontend source directory.
   */
  sourceDir: string;
  /**
   * Frontend workspace root.
   */
  frontendRoot: string;
  /**
   * Default locale for generated localization resources.
   */
  defaultLocale: string;
  /**
   * Directory containing plugin locale dictionaries.
   */
  localesDir?: string;
  /**
   * Output path for the generated default catalogue.
   */
  catalogOutput?: string;
  /**
   * Root containing shared localization catalogues.
   */
  sharedCatalogRoot: string;
  /**
   * Default locale used for shared catalogue validation.
   */
  sharedDefaultLocale?: string;
  /**
   * Shared namespaces/versions required by the plugin.
   */
  requiredNamespaces?: Array<{ namespace: string; version: string }>;
  /**
   * Whether raw user-facing strings fail generation.
   */
  failOnRawStrings?: boolean;
  /** Reuse the manifest-generation scan so raw-string issues are not duplicated. */
  scanResult?: I18nScanResult;
};

/**
 * Generated default-catalogue entry for one plugin-local message.
 */
export type GeneratedI18nCatalogEntry = {
  /**
   * Default message text.
   */
  defaultMessage: string;
  /**
   * ICU placeholder names required by the message.
   */
  placeholders: string[];
  /**
   * Source locations contributing this message/catalogue entry.
   */
  sources: I18nSourceLocation[];
};

/**
 * Generated plugin-local message catalogue and shared namespace references.
 */
export type GeneratedI18nCatalog = {
  /**
   * Generated localization or extension namespace.
   */
  namespace: string;
  /**
   * Default locale for generated localization resources.
   */
  defaultLocale: string;
  /**
   * Extracted or generated messages.
   */
  messages: Record<string, GeneratedI18nCatalogEntry>;
  /**
   * Shared namespace/key references used by the plugin.
   */
  sharedReferences: Record<string, string[]>;
};

/**
 * Generated manifest metadata describing plugin localization resources and requirements.
 */
export type GeneratedI18nManifest = {
  /**
   * Generated localization or extension namespace.
   */
  namespace: string;
  /**
   * Default locale for generated localization resources.
   */
  defaultLocale: string;
  /**
   * Generated catalogue path/reference.
   */
  catalog: string;
  /**
   * Checksum of generated catalogue content.
   */
  catalogChecksum: string;
  /**
   * Generated localization resource declarations.
   */
  resources: Array<{
    locale: string;
    path: string;
    checksum: string;
  }>;
  /**
   * Required shared localization namespace declarations.
   */
  requires: Array<{
    namespace: string;
    version: string;
  }>;
};
