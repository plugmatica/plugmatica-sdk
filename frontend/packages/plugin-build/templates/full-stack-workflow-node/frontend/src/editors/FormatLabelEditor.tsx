import { WorkflowField } from "@plugmatica/blocks";
import type { WorkflowNodeEditorContext } from "@plugmatica/plugin-sdk";
import { Stack, Typography } from "@plugmatica/ui-kit";

// Do not use setConfig, duplicate backend JSON Schemas, or import Workflows internals.
// The host owns the value selector, input source graph, validation and atomic writes.
export default function FormatLabelEditor(context: WorkflowNodeEditorContext) {
  const t = (key: string) => context.translate?.(key) ?? key;
  return (
    <Stack gap="md" align="stretch">
      <Typography.Text size="sm" color="muted">
        {t("workflow.formatLabel.help")}
      </Typography.Text>
      <WorkflowField
        fields={context.fields}
        path="prefix"
        label={t("workflow.formatLabel.prefix")}
      />
      <WorkflowField
        fields={context.fields}
        path="name"
        label={t("workflow.formatLabel.name")}
        description={t("workflow.formatLabel.nameHelp")}
      />
    </Stack>
  );
}
