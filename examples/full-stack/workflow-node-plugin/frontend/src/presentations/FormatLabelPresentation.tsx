import type { WorkflowNodePresentationContext } from "@plugmatica/plugin-sdk";
import { Badge } from "@plugmatica/ui-kit";

// Deliberately omit input values: a canvas chip must not leak secrets/mappings.
export default function FormatLabelPresentation(
  context: WorkflowNodePresentationContext,
) {
  return (
    <Badge size="sm">
      {context.translate?.("workflow.formatLabel.chip") ?? "Format"}
    </Badge>
  );
}
