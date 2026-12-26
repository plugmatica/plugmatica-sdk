import * as React from "react";
import {
  ConnectionPickerSheet,
  type ConnectionPickerSelection,
} from "@plugmatica/blocks";
import type { PluginManagedResourceApi } from "@plugmatica/plugin-sdk";
import { Button, Stack, Typography } from "@plugmatica/ui-kit";

// Public-SDK in-memory demo: descriptors drive every field and action.
// No network, plugin implementation or real credential storage is involved.
const types = [
  {
    key: "example:email",
    title: "Email",
    transport: "http",
    capabilities: ["send"],
    configSchema: {
      type: "object",
      properties: { from: { type: "string", title: "Sender address" } },
    },
    secretSchema: {
      type: "object",
      properties: { apiKey: { type: "string", title: "API key" } },
    },
    healthTest: { command: "verify", label: "Verify connection" },
  },
];
type Profile = Awaited<ReturnType<PluginManagedResourceApi["getConnection"]>>;
const record = (pid: string, profileKey: string, enabled = true): Profile => ({
  pid,
  profileKey,
  resourceType: types[0].key,
  enabled,
  scopeKind: "demo",
  scopeKey: "local",
  ownerPlugin: "example",
  transport: "http",
  capabilities: ["send"],
  config: {},
  ownerAvailable: true,
  health: enabled ? "ready" : "disabled",
  healthDetail: null,
  secretMetadata: [],
  createdAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString(),
});
const connections: Profile[] = [
  record("mail-a", "Operations mailbox"),
  record("mail-b", "Retired mailbox", false),
];
const mockClient = {
  listConnectionTypes: async () => types,
  listConnections: async () => [...connections],
  getConnection: async (pid: string) => {
    const match = connections.find((profile) => profile.pid === pid);
    if (!match) throw Object.assign(new Error("Unavailable"), { status: 404 });
    return { ...match };
  },
  upsertConnection: async (draft: {
    resourceType: string;
    profileKey: string;
    config: Record<string, unknown>;
    enabled: boolean;
  }) => {
    let saved = connections.find(
      (profile) =>
        profile.profileKey === draft.profileKey &&
        profile.resourceType === draft.resourceType,
    );
    if (!saved) {
      saved = record(
        `demo-${connections.length + 1}`,
        draft.profileKey,
        draft.enabled,
      );
      connections.push(saved);
    }
    saved.config = { ...draft.config };
    saved.enabled = draft.enabled;
    saved.health = draft.enabled ? "unknown" : "disabled";
    return { ...saved };
  },
  setConnectionSecret: async (pid: string, key: string, _value: unknown) => {
    const profile = connections.find((item) => item.pid === pid)!;
    profile.secretMetadata = [
      ...profile.secretMetadata.filter((item) => item.key !== key),
      { key, updatedAt: new Date(0).toISOString() },
    ];
    return { ...profile };
  },
  testConnection: async (_pid: string) => ({ ok: true }),
} as unknown as PluginManagedResourceApi;

export default function ConnectionPickerDemo() {
  const [open, setOpen] = React.useState(false);
  const [selection, setSelection] = React.useState<ConnectionPickerSelection>({
    kind: "platform-default",
    bindingKey: "email.delivery",
  });
  const returnFocusRef = React.useRef<HTMLButtonElement>(null);

  return (
    <Stack gap="sm" align="start">
      <Typography.Text>
        Selected:{" "}
        {selection.kind === "platform-default"
          ? "Platform default"
          : selection.pid}
      </Typography.Text>
      <Button ref={returnFocusRef} onClick={() => setOpen(true)}>
        Choose or create connection
      </Button>
      <ConnectionPickerSheet
        open={open}
        onOpenChange={setOpen}
        managedResources={mockClient}
        currentConnectionPid={
          selection.kind === "connection" ? selection.pid : null
        }
        compatibleCapabilities={["send"]}
        allowDefault
        defaultBindingKey="email.delivery"
        enableAuthoring
        onSelect={setSelection}
        returnFocusRef={returnFocusRef}
      />
    </Stack>
  );
}
