import type {
  ConnectionProfile,
  WorkflowGraphNode,
  WorkflowNodeAuthoringDescriptor,
  WorkflowNodeCatalogContribution,
  WorkflowNodeCatalogEntries,
} from "@plugmatica/core-sdk";
import type { ReactNode } from "react";
import type {
  WorkflowNodeFields,
  WorkflowNodePresentationField,
} from "./workflowNodeFields";
import { extensionTarget } from "./definitions";

/** Public capability, not an import from the Workflows plugin implementation. */
export const WORKFLOW_NODE_UI_CONTRACT =
  "plugmatica.workflow.node.host" as const;
export const WORKFLOW_NODE_UI_SURFACE = "workflow.node" as const;

/**
 * Targets for optional Workflow authoring facets. The compiler discovers
 * both defineExtension() tokens and defineWorkflowNode() static declarations.
 */
export const workflowNodeUiTargets = {
  catalog: extensionTarget.ui({
    surface: "custom",
    key: WORKFLOW_NODE_UI_SURFACE,
    point: "catalog",
    required: false,
    contract: { id: WORKFLOW_NODE_UI_CONTRACT, version: "^1.1.0" },
  }),
  editor: extensionTarget.ui({
    surface: "custom",
    key: WORKFLOW_NODE_UI_SURFACE,
    point: "editor",
    required: false,
    contract: { id: WORKFLOW_NODE_UI_CONTRACT, version: "^1.0.0" },
  }),
  presentation: extensionTarget.ui({
    surface: "custom",
    key: WORKFLOW_NODE_UI_SURFACE,
    point: "presentation",
    required: false,
    contract: { id: WORKFLOW_NODE_UI_CONTRACT, version: "^1.0.0" },
  }),
} as const;

/** Host-mediated editor contract; all field writes pass through the Workflow host. */
export type WorkflowNodeEditorContext = Readonly<{
  node: WorkflowGraphNode;
  descriptor: WorkflowNodeAuthoringDescriptor;
  connections: readonly ConnectionProfile[];
  readOnly: boolean;
  /** @deprecated DX1 escape hatch; prefer fields for validated, atomic writes. */
  setConfig(config: Record<string, unknown>): void;
  fields: WorkflowNodeFields;
  /** Translation scoped to the contributing plugin, not the Workflow host. */
  translate?: (key: string) => string;
}>;

export type WorkflowNodeEditorContribution = Readonly<{
  key: string;
  nodeType: string;
  order?: number;
  render(context: WorkflowNodeEditorContext): ReactNode;
}>;

export type WorkflowNodePresentationContext = Readonly<{
  nodeId: string;
  nodeType: string;
  config: unknown;
  summary?: string;
  readOnly: boolean;
  /** Safe input readiness only: never contains values, formulas, BlobRefs or resource identities. */
  fields?: readonly WorkflowNodePresentationField[];
  /** Translation scoped to the contributing plugin, not the Workflow host. */
  translate?: (key: string) => string;
}>;

export type WorkflowNodePresentationContribution = Readonly<{
  key: string;
  nodeType: string;
  order?: number;
  render(context: WorkflowNodePresentationContext): ReactNode;
}>;

export type { WorkflowNodeCatalogContribution, WorkflowNodeCatalogEntries };
