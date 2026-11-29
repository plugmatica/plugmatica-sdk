/**
 * Optional, presentation-only metadata for an executable Workflow node.
 *
 * The host accepts this only for a nodeType present in the authoritative
 * backend registry and only from its owning plugin. It is never serialized
 * into a Workflow graph or used for executor/schema/permission decisions.
 */
export type WorkflowNodeCatalogContribution = Readonly<{
  key: string;
  nodeType: string;
  title?: string;
  description?: string;
  category?: string;
  icon?: string;
  /** Additional discoverability terms (not executable input paths). */
  keywords?: readonly string[];
}>;

/**
 * A single structured extension may describe multiple owned nodes through a
 * bundle. Structured extensions return objects (not raw arrays), so their
 * provenance and scoped rendering contract remain intact.
 */
export type WorkflowNodeCatalogEntries =
  | WorkflowNodeCatalogContribution
  | Readonly<{ nodes: readonly WorkflowNodeCatalogContribution[] }>;
