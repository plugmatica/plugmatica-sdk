import * as React from "react";
import {
  ConnectionPickerSheet,
  type ConnectionPickerSelection,
} from "@plugmatica/blocks";
import type { PluginManagedResourceApi } from "@plugmatica/plugin-sdk";
import { Button, Stack, Typography } from "@plugmatica/ui-kit";

const descriptor = {
  key: "demo:mail",
  title: "Demo mail",
  transport: "http",
  capabilities: ["send"],
  configSchema: { type: "object", properties: {} },
  secretSchema: { type: "object", properties: {} },
};
const profile = {
  pid: "demo-mail",
  profileKey: "Example mailbox",
  resourceType: descriptor.key,
  enabled: true,
  scopeKind: "demo",
  scopeKey: "local",
  ownerPlugin: "demo",
  transport: "http",
  capabilities: ["send"],
  config: {},
  ownerAvailable: true,
  health: "ready",
  healthDetail: null,
  secretMetadata: [],
  createdAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString(),
};

/** Selection authorization is rechecked after listing. No real provider is contacted. */
export default function ConnectionPickerDeniedDemo() {
  const [open, setOpen] = React.useState(false);
  const [allowed, setAllowed] = React.useState(false);
  const [chosen, setChosen] = React.useState<ConnectionPickerSelection | null>(
    null,
  );
  const access = React.useRef(false);
  const opener = React.useRef<HTMLButtonElement>(null);
  const client = React.useMemo(
    () =>
      ({
        listConnectionTypes: async () => [descriptor],
        listConnections: async () => [profile],
        getConnection: async () => {
          if (!access.current) throw { response: { status: 403 } };
          return profile;
        },
      }) as unknown as PluginManagedResourceApi,
    [],
  );
  const allow = () => {
    access.current = true;
    setAllowed(true);
  };
  return (
    <Stack gap="sm" align="start">
      <Typography.Text role="status">
        Authorization: {allowed ? "Allowed" : "Denied at selection"};{" "}
        {chosen ? "Selection committed locally" : "No selection committed"}
      </Typography.Text>
      <Button ref={opener} onClick={() => setOpen(true)}>
        Open picker
      </Button>
      <Button variant="outlined" disabled={allowed} onClick={allow}>
        Grant local access for retry
      </Button>
      <Typography.Text size="sm" color="muted">
        Choose the listed connection once while denied, then grant local access
        and choose it again. The first attempt must not commit.
      </Typography.Text>
      <ConnectionPickerSheet
        open={open}
        onOpenChange={setOpen}
        managedResources={client}
        compatibleCapabilities={["send"]}
        onSelect={setChosen}
        returnFocusRef={opener}
      />
    </Stack>
  );
}
