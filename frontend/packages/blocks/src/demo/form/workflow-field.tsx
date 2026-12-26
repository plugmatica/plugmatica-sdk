import * as React from "react";
import { WorkflowField } from "@plugmatica/blocks";
import { Button, Stack, Typography } from "@plugmatica/ui-kit";
import {
  DEFAULT_WORKFLOW_FIELD_LABELS,
  type WorkflowNodeFields,
  type WorkflowNodeFieldState,
} from "@plugmatica/plugin-sdk";

/** Local host-facade preview; no graph, backend, or managed Connection is written. */
export default function WorkflowStructuredFieldDemo() {
  const [payload, setPayload] = React.useState<unknown>({
    status: "ready",
    retries: 2,
  });
  const [readOnly, setReadOnly] = React.useState(false);
  const state = React.useMemo<WorkflowNodeFieldState>(
    () => ({
      path: "payload",
      label: "Payload JSON",
      schema: {
        type: "object",
        description: "Edit valid JSON, including custom whitespace.",
      },
      required: true,
      channel: "config",
      supportsFixed: true,
      supportsExpression: false,
      mode: "fixed",
      configured: true,
      value: payload,
      expression: "",
      sources: [],
      issues: [],
    }),
    [payload],
  );
  const fields = React.useMemo<WorkflowNodeFields>(
    () => ({
      nodeId: "local-demo-node",
      readOnly,
      labels: DEFAULT_WORKFLOW_FIELD_LABELS,
      list: () => [state],
      get: (path) => (path === "payload" ? state : undefined),
      setLiteral: (path, value) => {
        if (path === "payload") setPayload(value);
      },
      setMapping: () => undefined,
      clear: (path) => {
        if (path === "payload") setPayload({});
      },
      registerAnchor: () => undefined,
    }),
    [readOnly, state],
  );

  return (
    <Stack gap="md">
      <Stack direction="row" gap="sm" wrap>
        <Button
          variant="outlined"
          onClick={() => setPayload({ status: "replaced", retries: 0 })}
        >
          Replace from host
        </Button>
        <Button variant="outlined" onClick={() => setReadOnly((v) => !v)}>
          {readOnly ? "Enable editing" : "Make read-only"}
        </Button>
      </Stack>
      <WorkflowField fields={fields} path="payload" />
      <Typography.Text color="muted">
        Host value: {JSON.stringify(payload)}
      </Typography.Text>
    </Stack>
  );
}
