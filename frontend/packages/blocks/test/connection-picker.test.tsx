import * as React from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { PluginManagedResourceApi } from "@plugmatica/plugin-sdk";
import { describe, expect, it, vi } from "vitest";
import {
  ConnectionPickerSheet,
  type ConnectionPickerSelection,
} from "../src/components/ConnectionPickerSheet";

type Profile = Awaited<
  ReturnType<PluginManagedResourceApi["listConnections"]>
>[number];
type Type = Awaited<
  ReturnType<PluginManagedResourceApi["listConnectionTypes"]>
>[number];

const descriptor = (key: string, capabilities: string[] = []): Type => ({
  key,
  title: key,
  transport: "http",
  capabilities,
  configSchema: {},
  secretSchema: {},
});
const profile = (
  pid: string,
  resourceType: string,
  patch: Partial<Profile> = {},
): Profile => ({
  pid,
  resourceType,
  profileKey: pid,
  scopeKind: "platform",
  scopeKey: "",
  ownerPlugin: "example",
  transport: "http",
  capabilities: [],
  config: {},
  enabled: true,
  ownerAvailable: true,
  secretMetadata: [],
  health: "ready",
  healthDetail: null,
  createdAt: "2026-10-01T00:00:00Z",
  updatedAt: "2026-10-01T00:00:00Z",
  ...patch,
});
function client(types: Type[], profiles: Profile[]) {
  const listConnectionTypes = vi.fn(async () => types);
  const listConnections = vi.fn(async () => profiles);
  const getConnection = vi.fn(async (pid: string) => {
    const match = profiles.find((item) => item.pid === pid);
    if (!match) throw Object.assign(new Error("Not found"), { status: 404 });
    return match;
  });
  return {
    api: {
      listConnectionTypes,
      listConnections,
      getConnection,
    } as unknown as PluginManagedResourceApi,
    listConnectionTypes,
    listConnections,
    getConnection,
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}

function Harness({
  api,
  onSelect,
  allowDefault = false,
  defaultBindingKey,
  compatibleCapabilities = ["send"],
}: {
  api: PluginManagedResourceApi;
  onSelect: (value: ConnectionPickerSelection) => void;
  allowDefault?: boolean;
  defaultBindingKey?: string;
  compatibleCapabilities?: string[];
}) {
  const [open, setOpen] = React.useState(false);
  const button = React.useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={button} onClick={() => setOpen(true)}>
        Browse
      </button>
      <ConnectionPickerSheet
        open={open}
        onOpenChange={setOpen}
        managedResources={api}
        currentConnectionPid={null}
        compatibleCapabilities={compatibleCapabilities}
        allowDefault={allowDefault}
        defaultBindingKey={defaultBindingKey}
        onSelect={onSelect}
        returnFocusRef={button}
      />
    </>
  );
}

describe("ConnectionPickerSheet", () => {
  it("filters by the public descriptor, leaves disabled rows inert and selects a concrete pid", async () => {
    const mock = client(
      [descriptor("mail", ["send"]), descriptor("sftp", ["read"])],
      [
        profile("Mailbox A", "mail"),
        profile("Mailbox B", "mail", { enabled: false }),
        profile("SFTP", "sftp"),
      ],
    );
    const onSelect = vi.fn();
    render(<Harness api={mock.api} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: "Browse" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Choose a connection",
    });
    await within(dialog).findByText("Mailbox A");
    expect(within(dialog).queryByText("SFTP")).toBeNull();
    const disabled = within(dialog).getByRole("button", {
      name: /Mailbox B/,
    }) as HTMLButtonElement;
    expect(disabled.disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: /Mailbox A/ }));
    await waitFor(() =>
      expect(onSelect).toHaveBeenCalledWith({
        kind: "connection",
        pid: "Mailbox A",
      }),
    );
    expect(mock.getConnection).toHaveBeenCalledWith("Mailbox A");
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Choose a connection" }),
      ).toBeNull(),
    );
  });

  it("uses a distinct default identity only with an explicit binding key and restores focus on cancel", async () => {
    const mock = client(
      [descriptor("mail", ["send"])],
      [profile("Mailbox", "mail")],
    );
    const onSelect = vi.fn();
    render(
      <Harness
        api={mock.api}
        onSelect={onSelect}
        allowDefault
        defaultBindingKey="email.delivery"
      />,
    );
    const opener = screen.getByRole("button", { name: "Browse" });
    opener.focus();
    fireEvent.click(opener);
    const dialog = await screen.findByRole("dialog", {
      name: "Choose a connection",
    });
    await within(dialog).findByText("Use platform default");
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(dialog).getByRole("textbox", { name: "Search connections" }),
      ),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(document.activeElement).toBe(opener));
    // Escape follows the same overlay close/focus lifecycle as Cancel.
    fireEvent.click(opener);
    const escapeDialog = await screen.findByRole("dialog", {
      name: "Choose a connection",
    });
    fireEvent.keyDown(escapeDialog, { key: "Escape" });
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Choose a connection" }),
      ).toBeNull(),
    );
    await waitFor(() => expect(document.activeElement).toBe(opener));
    fireEvent.click(opener);
    const reopened = await screen.findByRole("dialog", {
      name: "Choose a connection",
    });
    await within(reopened).findByText("Use platform default");
    fireEvent.click(
      within(reopened).getByRole("button", { name: /Use platform default/ }),
    );
    await waitFor(() =>
      expect(onSelect).toHaveBeenCalledWith({
        kind: "platform-default",
        bindingKey: "email.delivery",
      }),
    );
    expect(mock.getConnection).not.toHaveBeenCalled();
  });

  it("does not apply a deleted or disabled connection discovered at selection time", async () => {
    const mock = client(
      [descriptor("mail", ["send"])],
      [profile("Mailbox", "mail")],
    );
    const onSelect = vi.fn();
    mock.getConnection.mockResolvedValueOnce(
      profile("Mailbox", "mail", { enabled: false }),
    );
    render(<Harness api={mock.api} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: "Browse" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Choose a connection",
    });
    fireEvent.click(
      await within(dialog).findByRole("button", { name: /Mailbox/ }),
    );
    await within(dialog).findByText(
      "The selected connection is no longer available. Choose another connection.",
    );
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("ignores obsolete catalogue results when the client changes", async () => {
    const pending = deferred<Profile[]>();
    const old = client([descriptor("mail", ["send"])], []);
    old.listConnections.mockImplementationOnce(() => pending.promise);
    const next = client(
      [descriptor("mail", ["send"])],
      [profile("Current mailbox", "mail")],
    );
    const common = {
      open: true,
      onOpenChange: vi.fn(),
      onSelect: vi.fn(),
      compatibleCapabilities: ["send"],
    };
    const { rerender } = render(
      <ConnectionPickerSheet {...common} managedResources={old.api} />,
    );
    await waitFor(() => expect(old.listConnections).toHaveBeenCalledTimes(1));
    rerender(<ConnectionPickerSheet {...common} managedResources={next.api} />);
    await screen.findByText("Current mailbox");
    await act(async () => {
      pending.resolve([profile("Old mailbox", "mail")]);
      await pending.promise;
    });
    expect(screen.queryByText("Old mailbox")).toBeNull();
  });

  it("does not commit a stale selection after the caller closes the Sheet", async () => {
    const pending = deferred<Profile>();
    const mock = client(
      [descriptor("mail", ["send"])],
      [profile("Mailbox", "mail")],
    );
    mock.getConnection.mockImplementationOnce(() => pending.promise);
    const onSelect = vi.fn();
    const common = {
      onOpenChange: vi.fn(),
      onSelect,
      managedResources: mock.api,
      compatibleCapabilities: ["send"],
    };
    const { rerender } = render(<ConnectionPickerSheet {...common} open />);
    const dialog = await screen.findByRole("dialog", {
      name: "Choose a connection",
    });
    fireEvent.click(
      await within(dialog).findByRole("button", { name: /Mailbox/ }),
    );
    await waitFor(() => expect(mock.getConnection).toHaveBeenCalledTimes(1));
    rerender(<ConnectionPickerSheet {...common} open={false} />);
    await act(async () => {
      pending.resolve(profile("Mailbox", "mail"));
      await pending.promise;
    });
    expect(onSelect).not.toHaveBeenCalled();
    expect(common.onOpenChange).not.toHaveBeenCalled();
  });

  it("displays an access-denied state and supports refresh after a failed list request", async () => {
    const mock = client(
      [descriptor("mail", ["send"])],
      [profile("Mailbox", "mail")],
    );
    mock.listConnections.mockRejectedValueOnce(
      Object.assign(new Error("sensitive server detail"), { status: 403 }),
    );
    render(<Harness api={mock.api} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Browse" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Choose a connection",
    });
    await within(dialog).findByText(
      "You do not have permission to view connections.",
    );
    expect(within(dialog).queryByText("sensitive server detail")).toBeNull();
    expect(
      (
        within(dialog).getByRole("button", {
          name: "Refresh",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
    fireEvent.click(within(dialog).getByRole("button", { name: "Refresh" }));
    await within(dialog).findByText("Mailbox");
  });

  it("shows a translated-safe denial when read permission is revoked before selection", async () => {
    const mock = client(
      [descriptor("mail", ["send"])],
      [profile("Mailbox", "mail")],
    );
    mock.getConnection.mockRejectedValueOnce(
      Object.assign(new Error("server secret"), { status: 403 }),
    );
    const onSelect = vi.fn();
    render(<Harness api={mock.api} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: "Browse" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Choose a connection",
    });
    fireEvent.click(
      await within(dialog).findByRole("button", { name: /Mailbox/ }),
    );
    const warning = await within(dialog).findByRole("alert");
    expect(warning.textContent).toContain(
      "You do not have permission to view connections.",
    );
    expect(dialog.textContent).not.toContain("server secret");
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("does not offer colliding provider types for selection even when both advertise compatibility", async () => {
    const primary = descriptor("mail", ["send"]);
    const impostor = { ...primary, title: "Other provider" };
    const mock = client([primary, impostor], [profile("Mailbox", "mail")]);
    const onSelect = vi.fn();
    render(<Harness api={mock.api} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: "Browse" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Choose a connection",
    });
    // A duplicate descriptor cannot establish the required "send" capability.
    // Fail closed: omit the row rather than rendering an apparently compatible option.
    await within(dialog).findByText("No compatible connections were found.");
    expect(
      within(dialog).queryByRole("button", { name: /Mailbox/ }),
    ).toBeNull();
    expect(mock.getConnection).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("caps DOM rows and progressively reveals a large matching catalogue", async () => {
    const mock = client(
      [descriptor("mail", ["send"])],
      Array.from({ length: 125 }, (_, index) =>
        profile(`Mailbox ${index}`, "mail"),
      ),
    );
    render(<Harness api={mock.api} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Browse" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Choose a connection",
    });
    await within(dialog).findByText("Showing 50 of 125 connections");
    expect(dialog.querySelectorAll('[data-slot="list-item"]').length).toBe(50);
    fireEvent.click(within(dialog).getByRole("button", { name: "Show more" }));
    expect(dialog.querySelectorAll('[data-slot="list-item"]').length).toBe(100);
    fireEvent.change(
      within(dialog).getByRole("textbox", { name: "Search connections" }),
      { target: { value: "Mailbox 124" } },
    );
    await within(dialog).findByText("Showing 1 of 1 connections");
    expect(dialog.querySelectorAll('[data-slot="list-item"]').length).toBe(1);
  });
});

// S3: The same descriptor-driven authoring path as Settings, with no plugin implementation imports.
function authoringClient(types: Type[], initial: Profile[] = []) {
  const profiles = [...initial];
  const listConnectionTypes = vi.fn(async () => types);
  const listConnections = vi.fn(async () => [...profiles]);
  const getConnection = vi.fn(async (pid: string) => {
    const found = profiles.find((item) => item.pid === pid);
    if (!found) throw Object.assign(new Error("Not found"), { status: 404 });
    return {
      ...found,
      config: { ...found.config },
      secretMetadata: [...found.secretMetadata],
    };
  });
  const upsertConnection = vi.fn(
    async (draft: {
      resourceType: string;
      profileKey: string;
      config: Record<string, unknown>;
      enabled: boolean;
    }) => {
      const existing = profiles.find(
        (item) =>
          item.resourceType === draft.resourceType &&
          item.profileKey === draft.profileKey,
      );
      const saved =
        existing ??
        profile(`connection-${profiles.length + 1}`, draft.resourceType, {
          profileKey: draft.profileKey,
        });
      Object.assign(saved, {
        config: { ...draft.config },
        enabled: draft.enabled,
      });
      if (!existing) profiles.push(saved);
      return saved;
    },
  );
  const setConnectionSecret = vi.fn(
    async (pid: string, key: string, _value: unknown) => {
      const saved = profiles.find((item) => item.pid === pid)!;
      saved.secretMetadata = [
        ...saved.secretMetadata.filter((item) => item.key !== key),
        { key, updatedAt: "2026-10-08" },
      ];
      return saved;
    },
  );
  const testConnection = vi.fn(async (_pid: string) => ({ ok: true }));
  const reconnectConnection = vi.fn(async (_pid: string) => ({ ok: true }));
  const api = {
    listConnectionTypes,
    listConnections,
    getConnection,
    upsertConnection,
    setConnectionSecret,
    testConnection,
    reconnectConnection,
  } as unknown as PluginManagedResourceApi;
  return {
    api,
    profiles,
    listConnectionTypes,
    listConnections,
    getConnection,
    upsertConnection,
    setConnectionSecret,
    testConnection,
    reconnectConnection,
  };
}

function AuthoringHarness({
  api,
  onSelect,
}: {
  api: PluginManagedResourceApi;
  onSelect: (value: ConnectionPickerSelection) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const opener = React.useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={opener} onClick={() => setOpen(true)}>
        Browse
      </button>
      <ConnectionPickerSheet
        open={open}
        onOpenChange={setOpen}
        managedResources={api}
        currentConnectionPid={null}
        compatibleCapabilities={["email.send"]}
        enableAuthoring
        onSelect={onSelect}
        returnFocusRef={opener}
      />
    </>
  );
}

describe("S3 contextual Connection authoring", () => {
  const typeWithSecrets: Type = {
    ...descriptor("plugmatica.mock:mail", ["email.send"]),
    configSchema: {
      type: "object",
      properties: {
        host: { title: "Host", type: "string", default: "email.example" },
      },
    },
    secretSchema: {
      type: "object",
      properties: { token: { title: "API token", type: "string" } },
    },
    healthTest: { command: "test", label: "Test delivery" },
    reconnect: { command: "reconnect" },
  };

  it("creates, saves, handles a failed test, retries and binds only after explicit Use", async () => {
    const mock = authoringClient([
      typeWithSecrets,
      descriptor("plugmatica.mock:sftp", ["read"]),
    ]);
    mock.testConnection
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValueOnce({ ok: true });
    const onSelect = vi.fn();
    render(<AuthoringHarness api={mock.api} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: "Browse" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Choose a connection",
    });
    await within(dialog).findByRole("button", { name: "Create connection" });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create connection" }),
    );
    expect(within(dialog).queryByText("plugmatica.mock:sftp")).toBeNull();
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), {
      target: { value: "Operations" },
    });
    fireEvent.change(within(dialog).getByLabelText("API token"), {
      target: { value: "new-secret" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save connection" }),
    );
    await within(dialog).findByText(/Connection saved/);
    expect(onSelect).not.toHaveBeenCalled();
    expect(mock.upsertConnection).toHaveBeenCalledWith(
      expect.objectContaining({
        ownerPlugin: "plugmatica.mock",
        resourceType: typeWithSecrets.key,
        profileKey: "Operations",
      }),
    );
    expect(JSON.stringify(mock.upsertConnection.mock.calls)).not.toContain(
      "new-secret",
    );
    expect(mock.setConnectionSecret).toHaveBeenCalledWith(
      "connection-1",
      "token",
      "new-secret",
    );
    expect(within(dialog).queryByDisplayValue("new-secret")).toBeNull();
    await waitFor(() =>
      expect(
        (
          within(dialog).getByRole("button", {
            name: "Test",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(false),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Test" }));
    await within(dialog).findByText(/Connection test failed/);
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Test" }));
    await within(dialog).findByText(/Connection test passed/);
    await waitFor(() =>
      expect(
        (
          within(dialog).getByRole("button", {
            name: "Use this connection",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(false),
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Use this connection" }),
    );
    await waitFor(() =>
      expect(onSelect).toHaveBeenCalledWith({
        kind: "connection",
        pid: "connection-1",
      }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Connection details" }),
      ).toBeNull(),
    );
  });

  it("projects refreshed Connection inventory to the owning editor without selecting or saving its draft", async () => {
    const mock = authoringClient([typeWithSecrets]);
    const onSelect = vi.fn();
    const onInventoryChange = vi.fn();
    const onOpenChange = vi.fn();
    render(
      <ConnectionPickerSheet
        open
        onOpenChange={onOpenChange}
        managedResources={mock.api}
        compatibleCapabilities={["email.send"]}
        enableAuthoring
        onSelect={onSelect}
        onInventoryChange={onInventoryChange}
      />,
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Choose a connection",
    });
    await waitFor(() =>
      expect(onInventoryChange).toHaveBeenCalledWith(
        expect.objectContaining({
          profiles: [],
          descriptors: [typeWithSecrets],
        }),
      ),
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create connection" }),
    );
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), {
      target: { value: "New mailbox" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save connection" }),
    );
    await within(dialog).findByText(/Connection saved/);
    await waitFor(() =>
      expect(onInventoryChange).toHaveBeenCalledWith(
        expect.objectContaining({
          profiles: [
            expect.objectContaining({
              pid: "connection-1",
              profileKey: "New mailbox",
            }),
          ],
        }),
      ),
    );
    expect(onSelect).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(
        (
          within(dialog).getByRole("button", {
            name: "Test",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(false),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Test" }));
    await within(dialog).findByText(/Connection test passed/);
    await waitFor(() =>
      expect(mock.listConnections.mock.calls.length).toBeGreaterThanOrEqual(3),
    );
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("edits a configured profile without reading or overwriting existing credentials", async () => {
    const mock = authoringClient(
      [typeWithSecrets],
      [
        profile("existing", typeWithSecrets.key, {
          profileKey: "Team mailbox",
          config: { host: "old.example" },
          secretMetadata: [{ key: "token", updatedAt: "2026-10-01" }],
        }),
      ],
    );
    render(<AuthoringHarness api={mock.api} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Browse" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Choose a connection",
    });
    fireEvent.click(
      await within(dialog).findByRole("button", { name: "Manage connections" }),
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Connection details" }),
    );
    fireEvent.click(
      await within(dialog).findByRole("button", { name: "Edit connection" }),
    );
    const token = within(dialog).getByLabelText(
      "API token",
    ) as HTMLInputElement;
    expect(token.value).toBe("");
    expect(token.type).toBe("password");
    expect(within(dialog).getByText(/Credential stored/)).not.toBeNull();
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Host" }), {
      target: { value: "new.example" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save connection" }),
    );
    await within(dialog).findByText(/Connection saved/);
    expect(mock.setConnectionSecret).not.toHaveBeenCalled();
    expect(mock.upsertConnection).toHaveBeenCalledWith(
      expect.objectContaining({ config: { host: "new.example" } }),
    );
  });

  it("keeps failed writes inline and exposes the host permission denial without binding", async () => {
    const mock = authoringClient([typeWithSecrets]);
    mock.upsertConnection.mockRejectedValueOnce(
      Object.assign(new Error("private server detail"), { status: 403 }),
    );
    const onSelect = vi.fn();
    render(<AuthoringHarness api={mock.api} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: "Browse" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Choose a connection",
    });
    fireEvent.click(
      await within(dialog).findByRole("button", { name: "Create connection" }),
    );
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), {
      target: { value: "Operations" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save connection" }),
    );
    await within(dialog).findByText(/do not have permission to manage/);
    expect(within(dialog).queryByText("private server detail")).toBeNull();
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save connection" }),
    );
    await within(dialog).findByText(/Connection saved/);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("blocks Save while a descriptor JSON field contains invalid text and permits correction", async () => {
    const withArray: Type = {
      ...typeWithSecrets,
      configSchema: {
        type: "object",
        properties: { options: { title: "Advanced options", type: "array" } },
      },
    };
    const mock = authoringClient([withArray]);
    render(<AuthoringHarness api={mock.api} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Browse" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Choose a connection",
    });
    fireEvent.click(
      await within(dialog).findByRole("button", { name: "Create connection" }),
    );
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), {
      target: { value: "JSON profile" },
    });
    fireEvent.change(
      within(dialog).getByRole("textbox", { name: "Advanced options" }),
      { target: { value: "invalid-json" } },
    );
    await within(dialog).findByText(/Enter valid JSON/);
    await waitFor(() =>
      expect(
        (
          within(dialog).getByRole("button", {
            name: "Save connection",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(true),
    );
    expect(mock.upsertConnection).not.toHaveBeenCalled();
    fireEvent.change(
      within(dialog).getByRole("textbox", { name: "Advanced options" }),
      { target: { value: "[1,2,3]" } },
    );
    await waitFor(() =>
      expect(
        (
          within(dialog).getByRole("button", {
            name: "Save connection",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(false),
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save connection" }),
    );
    await waitFor(() =>
      expect(mock.upsertConnection).toHaveBeenCalledWith(
        expect.objectContaining({ config: { options: [1, 2, 3] } }),
      ),
    );
  });

  it("keeps long descriptor forms in the scrollable Sheet with persistent actions and keyboard focus", async () => {
    const fields = Object.fromEntries(
      Array.from({ length: 35 }, (_, i) => [
        `field${i}`,
        { type: "string", title: `Setting ${i}` },
      ]),
    );
    const type: Type = {
      ...typeWithSecrets,
      configSchema: { type: "object", properties: fields },
    };
    const mock = authoringClient([type]);
    render(<AuthoringHarness api={mock.api} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Browse" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Choose a connection",
    });
    fireEvent.click(
      await within(dialog).findByRole("button", { name: "Create connection" }),
    );
    await within(dialog).findByRole("textbox", { name: "Setting 34" });
    const body = dialog.querySelector('[data-slot="sheet-body"]');
    const footer = dialog.querySelector('[data-slot="sheet-footer"]');
    expect(
      body?.contains(
        within(dialog).getByRole("textbox", { name: "Setting 34" }),
      ),
    ).toBe(true);
    expect(
      footer?.contains(
        within(dialog).getByRole("button", { name: "Save connection" }),
      ),
    ).toBe(true);
    expect(document.activeElement).toBe(
      dialog.querySelector('[tabindex="-1"][aria-label="Create connection"]'),
    );
    expect(dialog.getAttribute("data-side")).toBe("right");
    expect(dialog.getAttribute("data-size")).toBe("lg");
  });

  it("does not expose an Edit, Test or Reconnect action when authoring is disabled", async () => {
    const mock = authoringClient(
      [typeWithSecrets],
      [profile("existing", typeWithSecrets.key)],
    );
    const onSelect = vi.fn();
    render(
      <Harness
        api={mock.api}
        onSelect={onSelect}
        compatibleCapabilities={["email.send"]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Browse" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Choose a connection",
    });
    await within(dialog).findByText("existing");
    expect(
      within(dialog).queryByRole("button", { name: "Create connection" }),
    ).toBeNull();
    expect(
      within(dialog).queryByRole("button", { name: "Manage connections" }),
    ).toBeNull();
    expect(
      within(dialog).queryByRole("button", { name: /^(Edit|Test|Reconnect)/ }),
    ).toBeNull();
  });
});

// W6 BL-04/05/06 mounted interaction regression tests. Authored for Vitest;
// the archive-only checkout cannot execute them without installed workspace deps.
describe("W6 descriptor form and picker regressions", () => {
  it("retains a valid JSON draft's whitespace and blocks malformed JSON from replacing config", async () => {
    const { ConnectionConfigFields } =
      await import("../src/components/ConnectionConfigFields");
    function Demo() {
      const [value, setValue] = React.useState<Record<string, unknown>>({
        metadata: { retries: 1 },
      });
      return (
        <>
          <ConnectionConfigFields
            schema={{
              type: "object",
              properties: { metadata: { title: "Metadata", type: "object" } },
            }}
            value={value}
            onChange={setValue}
          />
          <output data-testid="config">{JSON.stringify(value)}</output>
        </>
      );
    }
    render(<Demo />);
    const field = screen.getByRole("textbox", {
      name: "Metadata",
    }) as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: '{ "retries" :  2 } ' } });
    await waitFor(() =>
      expect(screen.getByTestId("config").textContent).toContain('"retries":2'),
    );
    expect(field.value).toBe('{ "retries" :  2 } ');
    fireEvent.change(field, { target: { value: '{ "retries": ' } });
    await screen.findByRole("alert");
    expect(screen.getByTestId("config").textContent).toContain('"retries":2');
  });

  it("requires type, nonblank name and a missing credential for an enabled draft", async () => {
    const { ConnectionEditorForm } =
      await import("../src/components/ConnectionEditorForm");
    const { createConnectionDraft } =
      await import("../src/components/connectionEditorModel");
    const descriptorWithSecret: Type = {
      ...descriptor("demo:webhook"),
      secretSchema: {
        type: "object",
        required: ["token"],
        properties: { token: { title: "Access token", type: "string" } },
      },
    };
    function Demo() {
      const [draft, setDraft] = React.useState(() =>
        createConnectionDraft(descriptorWithSecret),
      );
      const [valid, setValid] = React.useState(false);
      return (
        <>
          <ConnectionEditorForm
            types={[descriptorWithSecret]}
            draft={draft}
            onChange={setDraft}
            onValidityChange={setValid}
          />
          <output data-testid="valid">{valid ? "valid" : "invalid"}</output>
        </>
      );
    }
    render(<Demo />);
    await waitFor(() =>
      expect(screen.getByTestId("valid").textContent).toBe("invalid"),
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
      target: { value: "Webhook demo" },
    });
    expect(screen.getByTestId("valid").textContent).toBe("invalid");
    const credential = screen.getByLabelText("Access token");
    expect(credential.getAttribute("aria-invalid")).toBe("true");
    expect(credential.getAttribute("aria-describedby")).toBeTruthy();
    fireEvent.change(credential, { target: { value: "local-value" } });
    await waitFor(() =>
      expect(screen.getByTestId("valid").textContent).toBe("valid"),
    );
  });

  it("rejects SDK-wrapped HTTP 403 during selection without leaking the exception", async () => {
    const mock = client(
      [descriptor("mail", ["send"])],
      [profile("Mailbox", "mail")],
    );
    mock.getConnection.mockRejectedValueOnce({
      response: { status: 403 },
      message: "Private provider error",
    });
    const onSelect = vi.fn();
    render(<Harness api={mock.api} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: "Browse" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Choose a connection",
    });
    fireEvent.click(
      await within(dialog).findByRole("button", { name: /Mailbox/ }),
    );
    const warning = await within(dialog).findByRole("alert");
    expect(warning.textContent).toContain(
      "You do not have permission to view connections.",
    );
    expect(dialog.textContent).not.toContain("Private provider error");
    expect(onSelect).not.toHaveBeenCalled();
  });
});
