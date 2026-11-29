import type {
  CurrentExtensionContract,
  ExtensionContractDefinition,
  ExtensionTargetToken,
  OperationExtensionPhase,
  PluginExtensionContribution,
  PluginExtensionSurface,
  StandardExtensionSurfaceName,
} from "@plugmatica/core-sdk";

import type { ScanIssue } from "../types";

/** Semantic UI node kinds recognised by the Plugmatica frontend compiler. */
export type CompilerSemanticKind =
  "surface" | "field" | "action" | "table-column" | "tab-item" | "wizard-step";

/**
 * Source-only diagnostics retained by the compiler. These fields are never
 * copied into the Current Extension Contract and never participate in keys.
 */
export type CompilerSourceMetadata = {
  /**
   * Source file path.
   */
  file: string;
  /**
   * Source component name when known.
   */
  component: string;
  /**
   * Stable semantic source name used for identity derivation.
   */
  semanticSourceName?: string;
  /** One-line developer diagnostic excerpt; never identity input. */
  snippet?: string;
  /**
   * Source range for the semantic node.
   */
  range?: {
    start: number;
    end: number;
    line: number;
    column: number;
  };
};

/**
 * Private compiler-to-runtime carrier. `prop` names the existing internal UI
 * runtime carrier that the Vite transform injects after semantic compilation.
 * Plugin authors are not expected to author this metadata.
 */
export type CompilerRuntimeMetadata = {
  /**
   * Stable compiled semantic identity injected into runtime metadata.
   */
  key: string;
  /**
   * Extension surface associated with the record when applicable.
   */
  surface: StandardExtensionSurfaceName;
  /** Canonical reusable protocol contract, independent from the instance key. */
  contract: ExtensionContractDefinition;
  /**
   * Semantic/runtime scope associated with a compiler node.
   */
  scope: string | null;
  /**
   * Operation identity associated with the node.
   */
  operation?: string;
  /**
   * Extension point associated with the node.
   */
  point?: string;
};

/** Plugin SDK definition helpers that the compiler recognises statically. */
export type CompilerSdkHelper =
  | "defineActions"
  | "defineExtension"
  | "defineWorkflowNode"
  | "defineProvider"
  | "defineEventHandler"
  | "defineOperationHook";

/**
 * Source-only SDK intent discovered by the compiler. It is deliberately kept
 * outside the Current Extension Contract until a later slice materialises
 * generated target definitions/contribution descriptors.
 */
export type CompiledContributionMetadata = {
  /** Stable Module Federation expose name, for example `./CustomerDocuments`. */
  module: string;
  /** Explicit contribution identity override, otherwise derived from module identity. */
  contribution?: string;
  /**
   * Contribution order used for deterministic composition.
   */
  order?: number;
  /**
   * Display label.
   */
  label?: string | null;
  /**
   * Localized label key when declared.
   */
  labelKey?: string | null;
  /**
   * Actor scope required to use the contribution.
   */
  requiredScope?: string | null;
  /**
   * Opaque extension metadata passed through compilation.
   */
  metadata?: Record<string, unknown> | null;
  /**
   * Supported operation-hook phases.
   */
  phases?: readonly OperationExtensionPhase[];
};

/** Declarative Workflow node UI intent, checked against the owning compiled Rust descriptor at package time. */
export type CompiledWorkflowNode = {
  nodeType: string;
  points: readonly ("catalog" | "editor" | "presentation")[];
  editableFields: readonly string[];
  contractVersion?: number;
  catalogKeys: readonly string[];
};

/** Static SDK-helper definition discovered while compiling plugin source. */
export type CompiledSdkDefinition = {
  /** SDK helper that produced the definition. */
  helper: CompilerSdkHelper;
  /** Source location and diagnostic metadata. */
  source: CompilerSourceMetadata;
  /** Static semantic keys for defineActions({...}) when inspectable. */
  semanticKeys?: readonly string[];
  /** Source expression retained for diagnostics. */
  targetExpression?: string;
  /** Fully resolved generated target token from the dependency TypeScript contract. */
  target?: ExtensionTargetToken;
  /** Optional contribution materialisation metadata from the helper definition. */
  contribution?: CompiledContributionMetadata;
  /** Statically validated defineWorkflowNode declaration, if present. */
  workflowNode?: CompiledWorkflowNode;
};

/** One semantic extension node in the compiler intermediate representation. */
export type CompiledExtensionNode = {
  /**
   * Semantic UI node kind detected by the compiler.
   */
  semanticKind: CompilerSemanticKind;
  /** Public semantic identity. Child anchors use the same deterministic model. */
  key: string;
  /** Standard surface family this node belongs to. */
  surface: StandardExtensionSurfaceName;
  /** Canonical reusable protocol contract, independent from `key`. */
  contract: ExtensionContractDefinition;
  /** Enclosing public semantic scope before this node is composed. */
  scope: string | null;
  /** True when the node itself becomes a manifest extension surface. */
  emitsSurface: boolean;
  /**
   * Compiler-only relative semantic template retained for source transforms but
   * excluded from the public Current Extension Contract until materialised by
   * a concrete caller scope.
   */
  templateOnly?: boolean;
  /** How this identity was obtained, useful for ambiguity diagnostics only. */
  identitySource: "extension" | "semantic" | "container-kind" | "route";
  /**
   * Operation identity associated with the node.
   */
  operation?: string;
  /**
   * Extension point associated with the node.
   */
  point?: string;
  /**
   * Source metadata for diagnostics or compiler output.
   */
  source: CompilerSourceMetadata;
  /**
   * Runtime metadata emitted for the compiled node.
   */
  runtime?: CompilerRuntimeMetadata;
};

/** Compiler result for one source file. */
export type CompilerFileResult = {
  /** Source path relative to the compiler root. */
  file: string;
  /** Absolute source-file path used during compilation. */
  absoluteFile: string;
  /** Exact source snapshot compiled into this result. */
  sourceText: string;
  /** Semantic extension nodes discovered in this file. */
  nodes: CompiledExtensionNode[];
  /** Static Plugin SDK helper definitions discovered in this file. */
  sdkDefinitions: CompiledSdkDefinition[];
  /** Diagnostics attributed to this file. */
  issues: ScanIssue[];
};

/**
 * First-class output of the Plugmatica frontend compiler. Historical baselines
 * are intentionally absent: this is generated from current source only.
 */
export type PluginCompilerResult = {
  /** Absolute compiler source root. */
  root: string;
  /** Per-file compiler results. */
  files: CompilerFileResult[];
  /** Flattened semantic extension nodes across the source tree. */
  nodes: CompiledExtensionNode[];
  /** Flattened static Plugin SDK helper definitions. */
  sdkDefinitions: CompiledSdkDefinition[];
  /** Manifest-ready extension surfaces derived from semantic nodes. */
  surfaces: PluginExtensionSurface[];
  /** Manifest-ready contributions materialised from typed SDK target definitions. */
  contributions: PluginExtensionContribution[];
  /** Compiler diagnostics across the source tree. */
  issues: ScanIssue[];
  /** Current Extension Contract derived only from current source. */
  currentExtensionContract: CurrentExtensionContract;
};
