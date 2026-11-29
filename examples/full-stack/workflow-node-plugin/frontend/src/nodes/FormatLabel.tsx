import { defineWorkflowNode } from "@plugmatica/plugin-sdk";

// One author-owned definition becomes catalog/editor/presentation contributions.
// The stable identity and editable paths must match this package's Rust descriptor.
export default defineWorkflowNode({
  nodeType: "example.workflow-node:action:format-label",
  module: "./nodes/FormatLabel",
  catalog: {
    titleKey: "workflow.formatLabel.title",
    descriptionKey: "workflow.formatLabel.description",
    categoryKey: "workflow.formatLabel.category",
    icon: "Tag",
    keywords: ["example", "format", "label", "text"],
  },
  editableFields: ["prefix", "name"],
  loadEditor: () => import("../editors/FormatLabelEditor"),
  loadPresentation: () => import("../presentations/FormatLabelPresentation"),
});
