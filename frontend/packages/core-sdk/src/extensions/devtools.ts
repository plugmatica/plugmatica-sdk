import type { ExtensionSurface } from "@plugmatica/semantic-contracts";
import type { CurrentExtensionContract } from "@plugmatica/semantic-contracts";

/**
 * Format version for the development-only extension diagnostics artifact.
 * @category Diagnostics
 */
export const EXTENSION_DEVTOOLS_ARTIFACT_VERSION = 1 as const;

/**
 * Source used by compiler diagnostics when an extension identity is derived.
 * @category Diagnostics
 */
export type ExtensionIdentityDerivationSource =
  | "extension"
  | "semantic"
  | "container-kind"
  | "route";

/**
 * Kinds of semantic source elements reported by extension developer tooling.
 * @category Diagnostics
 */
export type ExtensionSemanticDiagnosticKind =
  | "surface"
  | "field"
  | "action"
  | "table-column"
  | "tab-item"
  | "wizard-step";

/**
 * Compiler/source metadata used only by developer tooling. None of these fields
 * participate in public extension identity or Current Extension Contract equality.
 * @category Diagnostics
 */
export type ExtensionSourceDiagnostic = {
  /** Source file containing the semantic element. */
  file: string;
  /** Component or construct associated with the diagnostic. */
  component: string;
  /** Optional semantic source name used during compilation. */
  semanticSourceName?: string;
  /** One-based source line when available. */
  line?: number;
  /** One-based source column when available. */
  column?: number;
};

/**
 * Developer-tool diagnostic describing one semantically discovered extension surface.
 * @category Diagnostics
 */
export type ExtensionSemanticDiagnostic = {
  /** Kind of semantic source element that emitted the diagnostic. */
  semanticKind: ExtensionSemanticDiagnosticKind;
  /** Derived public key associated with the semantic element. */
  key: string;
  /** Extension surface family associated with the semantic element. */
  surface: ExtensionSurface;
  /** Normalized enclosing semantic scope, when present. */
  scope: string | null;
  /** Whether the semantic element emits an extension surface. */
  emitsSurface: boolean;
  /** Source used to derive the public identity. */
  identitySource: ExtensionIdentityDerivationSource;
  /** Operation key associated with the element, when applicable. */
  operation?: string;
  /** Contribution point associated with the element, when applicable. */
  point?: string;
  /** Compiler/source location metadata for the element. */
  source: ExtensionSourceDiagnostic;
};

/**
 * Development-only compiler artifact. It is deliberately separate from the
 * packaged manifest and therefore cannot become an identity/history authority.
 * @category Diagnostics
 */
export type ExtensionDevtoolsArtifact = {
  /** Version of the development artifact format. */
  formatVersion: typeof EXTENSION_DEVTOOLS_ARTIFACT_VERSION;
  /** Plugin identity and version that produced the artifact. */
  plugin: {
    key: string;
    version: string;
  };
  /** Source marker indicating that the artifact reflects current source. */
  generatedFrom: "current-source";
  /** Deterministic current-source extension contract captured by the artifact. */
  currentExtensionContract: CurrentExtensionContract;
  /** Semantic diagnostics collected while compiling extension-aware source. */
  diagnostics: readonly ExtensionSemanticDiagnostic[];
};
