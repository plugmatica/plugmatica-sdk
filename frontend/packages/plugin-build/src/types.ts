import {
  PLUGIN_MANIFEST_VERSION,
  PLUGIN_PROTOCOL_VERSION,
} from "@plugmatica/core-sdk";

import type {
  PluginExtensionEvent,
  PluginExtensionContribution,
  PluginExtensionProvider,
  PluginExtensionSurface,
} from "@plugmatica/core-sdk";

/** Canonical Plugmatica plugin manifest format version re-exported for build tooling. */
export { PLUGIN_MANIFEST_VERSION };
/** Canonical Plugmatica plugin protocol version re-exported for build tooling. */
export { PLUGIN_PROTOCOL_VERSION };

/**
 * Semantic compiler issue with precise source location and optional remediation.
 */
export type ScanIssue = {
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
  file: string;
  /**
   * One-based source line when available.
   */
  line: number;
  /**
   * One-based source column when available.
   */
  column: number;
  /** One-line source excerpt for actionable CLI diagnostics. Never identity input. */
  snippet?: string;
  /** Concrete author-facing remediation when one can be stated safely. */
  suggestion?: string;
  /** Optional deterministic source edit that plugin-build can apply safely. */
  fix?: {
    kind: "remove-range";
    /** Zero-based source offset, inclusive. */
    start: number;
    /** Zero-based source offset, exclusive. */
    end: number;
  };
};

/**
 * Minimal source/generated manifest shape consumed by plugin-build transformations.
 */
export type PluginManifestLike = {
  /** Compiler-owned. Source manifests must omit this; generated manifests materialise the canonical v1 value. */
  manifestVersion?: typeof PLUGIN_MANIFEST_VERSION;
  /** Compiler-owned. Source manifests must omit this; generated manifests materialise the canonical v1 protocol. */
  protocolVersion?: typeof PLUGIN_PROTOCOL_VERSION;
  /**
   * Stable Plugmatica plugin key.
   */
  key: string;
  /**
   * Plugin version.
   */
  version?: string;
  /**
   * Declared plugin dependencies and compatible future dependency metadata.
   */
  dependencies?: {
    plugins?: Array<{ key: string; version: string; required?: boolean }>;
    [key: string]: unknown;
  };
  /**
   * Frontend facet metadata consumed and enriched by the semantic compiler.
   */
  frontend?: {
    /** Source manifests should use this only for genuinely custom/advanced surfaces. Standard semantic UI surfaces are compiler-owned. */
    extensionSurfaces?: PluginExtensionSurface[];
    /** Explicit event contracts remain valid source metadata. */
    extensionEvents?: PluginExtensionEvent[];
    /** Explicit provider contracts remain valid source metadata. */
    extensionProviders?: PluginExtensionProvider[];
    /** Raw advanced contributions remain valid; SDK-helper generated contributions must not be duplicated here. */
    extensions?: PluginExtensionContribution[];
    entryPoint?: string;
    moduleName?: string;
    exposes?: string[];
    [key: string]: unknown;
  } | null;
  [key: string]: unknown;
};
