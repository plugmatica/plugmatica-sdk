import * as React from "react";
import {
  ConnectionEditorForm,
  createConnectionDraft,
} from "@plugmatica/blocks";
import type { PluginManagedResourceApi } from "@plugmatica/plugin-sdk";
import { Button, Stack, Typography } from "@plugmatica/ui-kit";

type ManagedType = Awaited<
  ReturnType<PluginManagedResourceApi["listConnectionTypes"]>
>[number];
const descriptor = {
  key: "demo:webhook",
  title: "Demo webhook",
  transport: "http",
  capabilities: ["send"],
  configSchema: {
    type: "object",
    properties: {
      endpoint: {
        type: "string",
        title: "Endpoint",
        default: "https://example.invalid/hook",
      },
      options: {
        type: "object",
        title: "JSON options",
        default: { retries: 2 },
      },
    },
  },
  secretSchema: {
    type: "object",
    required: ["accessToken"],
    properties: { accessToken: { type: "string", title: "Access token" } },
  },
} as ManagedType;

/** Local-only form validation; the credential is never echoed or transmitted. */
export default function ConnectionEditorFormDemo() {
  const [draft, setDraft] = React.useState(() =>
    createConnectionDraft(descriptor),
  );
  const [valid, setValid] = React.useState(false);
  const [result, setResult] = React.useState("");
  return (
    <Stack gap="md" align="stretch">
      <Typography.Text color="muted">
        Enter a name and an access token to enable the simulated connection.
        Invalid JSON blocks local validation.
      </Typography.Text>
      <ConnectionEditorForm
        types={[descriptor]}
        draft={draft}
        onChange={setDraft}
        onValidityChange={setValid}
      />
      <Typography.Text role="status">
        Editor validity: {valid ? "Ready to save" : "Incomplete or invalid"}
      </Typography.Text>
      <Button
        disabled={!valid}
        onClick={() =>
          setResult(
            `Locally validated ${draft.profileKey}. No credentials were saved or sent.`,
          )
        }
      >
        Simulate save
      </Button>
      {result ? (
        <Typography.Text role="status">{result}</Typography.Text>
      ) : null}
      <Button
        variant="outlined"
        onClick={() => {
          setDraft(createConnectionDraft(descriptor));
          setResult("");
        }}
      >
        Reset draft
      </Button>
    </Stack>
  );
}
