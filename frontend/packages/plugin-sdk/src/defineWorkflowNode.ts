import {
  createElement,
  lazy,
  Suspense,
  type ComponentType,
  type ReactNode,
} from "react";
import type { StructuredUiExtensionModule } from "./types";
import {
  workflowNodeFacetAccepts,
  type WorkflowNodeFacetPayload,
} from "./workflowNodeFacet";
import type {
  WorkflowNodeEditorContext,
  WorkflowNodeEditorContribution,
  WorkflowNodePresentationContext,
  WorkflowNodePresentationContribution,
  WorkflowNodeCatalogEntries,
} from "./workflowNodes";

/** One independently packaged, backend-owned Workflow action's optional UI facets. */
export type WorkflowNodeCatalogDefinition = Readonly<{
  titleKey: string;
  descriptionKey?: string;
  categoryKey?: string;
  icon?: string;
  keywords?: readonly string[];
}>;

/** Lazy components are split by Vite; palette catalog resolution never imports their chunks. */
export type WorkflowNodeComponentLoader<TProps> = () => Promise<{
  default: ComponentType<TProps>;
}>;

export type WorkflowNodeDefinition = Readonly<{
  /** Must match an action in THIS plugin's compiled backend descriptor. */
  nodeType: `${string}:action:${string}`;
  /** Stable Module Federation expose for this file, e.g. ./nodes/DownloadFile. */
  module: `./${string}`;
  catalog?: WorkflowNodeCatalogDefinition;
  /** Inline component (eager) or loadEditor (code split); supply only one. */
  editor?: ComponentType<WorkflowNodeEditorContext>;
  loadEditor?: WorkflowNodeComponentLoader<WorkflowNodeEditorContext>;
  presentation?: ComponentType<WorkflowNodePresentationContext>;
  loadPresentation?: WorkflowNodeComponentLoader<WorkflowNodePresentationContext>;
  /** Explicit backend-owned editable leaf paths; checked during package assembly. */
  editableFields?: readonly string[];
  /** Optional assertion checked against the compiled backend action contract. */
  contractVersion?: number;
  order?: number;
}>;

type WorkflowPayload = WorkflowNodeFacetPayload;

type WorkflowValue =
  | WorkflowNodeCatalogEntries
  | WorkflowNodeEditorContribution
  | WorkflowNodePresentationContribution;

/**
 * Define one Workflow action's optional frontend facets without a private
 * Workflows-plugin import, global registry or executable schema duplication.
 *
 * The SDK produces an ordinary structured extension module. plugin-build
 * expands the statically declared facets into catalog/editor/presentation
 * contributions sharing this module expose. The extension runtime supplies
 * `point` through the contribution context (not through the payload).
 *
 * A single author-owned file is enough. Prefer loadEditor/loadPresentation
 * when the palette should not load rich React controls.
 *
 * @example
 * ```tsx
 * export default defineWorkflowNode({
 *   nodeType: "plugmatica.sftp:action:list-directory",
 *   module: "./nodes/ListDirectory",
 *   catalog: { titleKey: "workflow.list.title", icon: "FolderOpen" },
 *   editableFields: ["path"],
 *   loadEditor: () => import("./ListDirectoryEditor"),
 * });
 * ```
 */
export function defineWorkflowNode<const T extends WorkflowNodeDefinition>(
  definition: T,
): StructuredUiExtensionModule<WorkflowValue, WorkflowPayload> {
  if (definition.editor && definition.loadEditor) {
    throw new Error(
      `Workflow node '${definition.nodeType}' cannot declare both editor and loadEditor.`,
    );
  }
  if (definition.presentation && definition.loadPresentation) {
    throw new Error(
      `Workflow node '${definition.nodeType}' cannot declare both presentation and loadPresentation.`,
    );
  }
  const editor = view(definition.editor, definition.loadEditor);
  const presentation = view(
    definition.presentation,
    definition.loadPresentation,
  );
  const key = definition.nodeType;
  const availability = {
    catalog: Boolean(definition.catalog),
    editor: Boolean(editor),
    presentation: Boolean(presentation),
  };
  const accepts = (
    point: string,
    payload: WorkflowPayload | undefined,
  ): boolean => workflowNodeFacetAccepts(point, payload, key, availability);
  return {
    visible: ({ point, payload }) => accepts(point, payload),
    contribute: ({ point, payload, t }) => {
      if (!accepts(point, payload)) {
        throw new Error(
          `Workflow node '${key}' cannot contribute to '${point}'.`,
        );
      }
      switch (point) {
        case "catalog": {
          const catalog = definition.catalog!;
          return {
            key: `${key}.catalog`,
            nodeType: key,
            title: t(catalog.titleKey),
            ...(catalog.descriptionKey
              ? { description: t(catalog.descriptionKey) }
              : {}),
            ...(catalog.categoryKey
              ? { category: t(catalog.categoryKey) }
              : {}),
            ...(catalog.icon ? { icon: catalog.icon } : {}),
            ...(catalog.keywords ? { keywords: [...catalog.keywords] } : {}),
          };
        }
        case "editor":
          return {
            key: `${key}.editor`,
            nodeType: key,
            order: definition.order ?? 1000,
            render: (context: WorkflowNodeEditorContext) =>
              editor!({ ...context, translate: (messageKey) => t(messageKey) }),
          };
        case "presentation":
          return {
            key: `${key}.presentation`,
            nodeType: key,
            order: definition.order ?? 1000,
            render: (context: WorkflowNodePresentationContext) =>
              presentation!({
                ...context,
                translate: (messageKey) => t(messageKey),
              }),
          };
        default:
          throw new Error(
            `Workflow node '${key}' requires a supported host point.`,
          );
      }
    },
  };
}

function view<TProps extends object>(
  component?: ComponentType<TProps>,
  loader?: WorkflowNodeComponentLoader<TProps>,
): ((props: TProps) => ReactNode) | undefined {
  if (component) return (props) => createElement(component, props);
  if (!loader) return undefined;

  const Lazy = lazy(loader);
  return (props) =>
    createElement(Suspense, { fallback: null }, createElement(Lazy, props));
}
