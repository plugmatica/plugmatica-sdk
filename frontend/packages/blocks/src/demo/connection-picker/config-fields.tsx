import * as React from "react";
import { ConnectionConfigFields } from "@plugmatica/blocks";
import { Button, Stack, Typography } from "@plugmatica/ui-kit";

const schema = {
  type: "object",
  required: ["region", "endpoint"],
  properties: {
    region: {
      title: "Region",
      type: "string",
      enum: ["eu", "us"],
      default: "eu",
      "x-plugmatica-presets": {
        eu: { endpoint: "https://eu.example.invalid" },
        us: { endpoint: "https://us.example.invalid" },
      },
    },
    endpoint: {
      title: "Endpoint",
      type: "string",
      description: "A local, non-network demonstration value.",
    },
    advanced: {
      title: "Advanced settings",
      type: "object",
      description: "Edit JSON; invalid syntax must not update the saved draft.",
    },
  },
};
const initial: Record<string, unknown> = {
  region: "eu",
  endpoint: "https://eu.example.invalid",
  advanced: { retries: 2 },
};

/** Controlled schema fields: presets and JSON validity are observable without a backend. */
export default function ConnectionConfigFieldsDemo() {
  const [config, setConfig] = React.useState<Record<string, unknown>>(initial);
  const [invalid, setInvalid] = React.useState<Record<string, boolean>>({});
  const invalidKeys = Object.keys(invalid).filter((key) => invalid[key]);
  return (
    <Stack gap="md" align="stretch">
      <Typography.Text color="muted">
        Changing Region updates Endpoint. Type malformed JSON to see why the
        draft cannot be submitted.
      </Typography.Text>
      <ConnectionConfigFields
        schema={schema}
        value={config}
        onChange={setConfig}
        onInvalidFieldChange={(path, isInvalid) =>
          setInvalid((current) => ({ ...current, [path]: isInvalid }))
        }
      />
      <Typography.Text role="status">
        Local validity:{" "}
        {invalidKeys.length ? `Fix ${invalidKeys.join(", ")}` : "Ready"}
      </Typography.Text>
      <Typography.Text color="muted" size="sm">
        Endpoint in the controlled draft: {String(config.endpoint ?? "")}
      </Typography.Text>
      <Button
        variant="outlined"
        onClick={() => {
          setConfig({ ...initial });
          setInvalid({});
        }}
      >
        Reset local draft
      </Button>
    </Stack>
  );
}
