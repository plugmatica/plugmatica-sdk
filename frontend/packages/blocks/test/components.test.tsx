import * as React from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useForm } from "react-hook-form";
import { CollectionBlock } from "../src/components/CollectionBlock";
import { CollectionPage } from "../src/components/CollectionPage";
import { DetailsBlock } from "../src/components/DetailsBlock";
import { FormBlock } from "../src/components/FormBlock";
import { SettingsBlock } from "../src/components/SettingsBlock";
import { WorkflowField } from "../src/components/WorkflowField";
import { DEFAULT_WORKFLOW_FIELD_LABELS } from "@plugmatica/plugin-sdk";
import { EditorSheet } from "../src/components/EditorSheet";
import { ConfirmDialog } from "../src/components/ConfirmDialog";
import { DestructiveConfirmationDialog } from "../src/components/DestructiveConfirmationDialog";

// These tests exercise real UI-kit components, not look-alike component mocks.
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

describe("collection feedback", () => {
  const columns = [{ accessorKey: "name", header: "Name" }];
  const data = [{ id: "1", name: "Northwind" }];
  const getRowId = (row: (typeof data)[number]) => row.id;
  it("shows empty copy only for a genuinely empty collection", async () => {
    const { rerender } = render(
      <CollectionBlock
        columns={columns}
        data={[]}
        getRowId={getRowId}
        empty={{ title: "Create your first record" }}
      />,
    );
    expect(screen.getByText("Create your first record")).not.toBeNull();
    rerender(
      <CollectionBlock
        columns={columns}
        data={data}
        getRowId={getRowId}
        empty={{ title: "Create your first record" }}
      />,
    );
    fireEvent.change(screen.getByPlaceholderText("Filter records..."), {
      target: { value: "not-found" },
    });
    await waitFor(() => expect(screen.queryByText("Northwind")).toBeNull());
    expect(screen.queryByText("Create your first record")).toBeNull();
  });
  it("retains rows on recoverable refresh errors without exposing server text", () => {
    render(
      <CollectionBlock
        columns={columns}
        data={data}
        getRowId={getRowId}
        error={new Error("private SQL detail")}
      />,
    );
    expect(screen.getByText("Northwind")).not.toBeNull();
    expect(screen.getByRole("alert")).not.toBeNull();
    expect(screen.queryByText("private SQL detail")).toBeNull();
  });
  it.each([401, 403, 404])("blocks stale rows for status %i", (status) => {
    render(
      <CollectionBlock
        columns={columns}
        data={data}
        getRowId={getRowId}
        error={Object.assign(new Error("private detail"), { status })}
      />,
    );
    expect(screen.queryByText("Northwind")).toBeNull();
    expect(screen.getByRole("alert")).not.toBeNull();
  });
  it.each([401, 403, 404])(
    "blocks stale rows for a wrapped HTTP %i response",
    (status) => {
      const wrapped = Object.assign(new Error("private server response"), {
        response: { status },
      });
      render(
        <CollectionBlock
          columns={columns}
          data={data}
          getRowId={getRowId}
          error={wrapped}
        />,
      );
      expect(screen.queryByText("Northwind")).toBeNull();
      expect(screen.getByRole("alert")).not.toBeNull();
      expect(screen.queryByText("private server response")).toBeNull();
    },
  );
  it("keeps existing rows on a wrapped recoverable refresh error", () => {
    const wrapped = Object.assign(new Error("private refresh response"), {
      response: { status: 503 },
    });
    render(
      <CollectionBlock
        columns={columns}
        data={data}
        getRowId={getRowId}
        error={wrapped}
      />,
    );
    expect(screen.getByText("Northwind")).not.toBeNull();
    expect(screen.getByRole("alert")).not.toBeNull();
  });
  it("runs a props-defined empty-state command through the real button", async () => {
    const onAction = vi.fn();
    render(
      <CollectionBlock
        columns={columns}
        data={[]}
        getRowId={getRowId}
        empty={{
          title: "Empty",
          actions: [
            { key: "learn", label: "Learn more", variant: "text" },
            { key: "create", label: "Create now" },
            { key: "import", label: "Import", variant: "outlined" },
          ],
          onAction,
        }}
      />,
    );
    expect(
      screen
        .getAllByRole("button")
        .filter((button) =>
          ["Learn more", "Create now", "Import"].includes(
            button.textContent ?? "",
          ),
        )
        .map((button) => button.textContent),
    ).toEqual(["Learn more", "Create now", "Import"]);
    fireEvent.click(screen.getByRole("button", { name: "Create now" }));
    await waitFor(() => expect(onAction).toHaveBeenCalledTimes(1));
    expect(onAction.mock.calls[0]?.[0].key).toBe("create");
  });
});

describe("collection page optional extension slots", () => {
  it("preserves independent after-table state when a before-table summary is toggled", async () => {
    const columns = [{ accessorKey: "name", header: "Name" }];
    const data = [{ id: "northwind", name: "Northwind" }];
    const getRowId = (row: (typeof data)[number]) => row.id;
    function Counter() {
      const [count, setCount] = React.useState(0);
      return (
        <button onClick={() => setCount((n) => n + 1)}>Notes: {count}</button>
      );
    }
    function Harness({ summary }: { summary: boolean }) {
      return (
        <CollectionPage
          header={{ title: "Customers" }}
          table={{ data, columns, getRowId, hidePagination: true }}
          beforeTable={summary ? <div>Optional summary</div> : null}
          afterTable={<Counter />}
        />
      );
    }
    const { rerender } = render(<Harness summary={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Notes: 0" }));
    expect(screen.getByRole("button", { name: "Notes: 1" })).not.toBeNull();
    rerender(<Harness summary />);
    expect(screen.getByText("Optional summary")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Notes: 1" })).not.toBeNull();
    rerender(<Harness summary={false} />);
    expect(screen.getByRole("button", { name: "Notes: 1" })).not.toBeNull();
  });
});

describe("details", () => {
  it("preserves zero and false, hides restricted items and uses description-list HTML", () => {
    const { container } = render(
      <DetailsBlock
        title="Summary"
        items={[
          { key: "zero", label: "Count", value: 0 },
          { key: "false", label: "Enabled", value: false },
          { key: "hidden", label: "Secret", value: "private", hidden: true },
          { key: "missing", label: "Missing", value: null },
        ]}
      />,
    );
    expect(screen.getByText("0")).not.toBeNull();
    expect(screen.getByText("No")).not.toBeNull();
    expect(screen.queryByText("Secret")).toBeNull();
    expect(container.querySelectorAll("dl dt").length).toBe(3);
  });
});

describe("configured forms", () => {
  function Harness({
    save = async () => {},
    pending = false,
  }: {
    save?: (values: { name: string }) => unknown | Promise<unknown>;
    pending?: boolean;
  }) {
    const form = useForm<{ name: string }>({ defaultValues: { name: "" } });
    return (
      <FormBlock
        form={form}
        pending={pending}
        fields={[{ kind: "text", name: "name", label: "Name", required: true }]}
        actions={[{ key: "save", type: "submit", label: "Save" }]}
        onSubmit={save}
      />
    );
  }
  it("keeps required validation and error-summary focus behavior", async () => {
    const save = vi.fn();
    render(<Harness save={save} />);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const link = await screen.findByRole("button", {
      name: "This field is required",
    });
    fireEvent.click(link);
    expect(document.activeElement).toBe(screen.getByLabelText("Name"));
    expect(save).not.toHaveBeenCalled();
  });
  it("uses safe rejection feedback and permits retry", async () => {
    const save = vi
      .fn()
      .mockRejectedValueOnce(new Error("private db details"))
      .mockResolvedValueOnce(undefined);
    render(<Harness save={save} />);
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Northwind" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("alert");
    expect(screen.queryByText("private db details")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  });
  it("disables configured controls and actions during an external write", () => {
    render(<Harness pending />);
    expect((screen.getByLabelText("Name") as HTMLInputElement).disabled).toBe(
      true,
    );
    expect(
      (screen.getByRole("button", { name: "Save" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });
  it("deduplicates rapid submits while persistence is pending", async () => {
    const work = deferred<void>();
    const save = vi.fn(() => work.promise);
    render(<Harness save={save} />);
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Northwind" },
    });
    const submit = screen.getByRole("button", { name: "Save" });
    fireEvent.click(submit);
    fireEvent.click(submit);
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    await act(async () => {
      work.resolve();
      await work.promise;
    });
  });
});

describe("editor sheet", () => {
  function Harness({
    save = async () => {},
  }: {
    save?: () => unknown | Promise<unknown>;
  }) {
    const [open, setOpen] = React.useState(false);
    const form = useForm<{ name: string }>({
      defaultValues: { name: "Original" },
    });
    return (
      <>
        <button onClick={() => setOpen(true)}>Open editor</button>
        <EditorSheet
          open={open}
          onOpenChange={setOpen}
          title="Edit record"
          description="Change its details."
          form={form}
          fields={[{ kind: "text", name: "name", label: "Name" }]}
          actions={[
            { key: "cancel", label: "Cancel" },
            { key: "save", type: "submit", label: "Save" },
          ]}
          onSubmit={save}
        />
      </>
    );
  }
  it("guards dirty cancel, restores editing focus, then returns focus to the opener", async () => {
    render(<Harness />);
    const opener = screen.getByRole("button", { name: "Open editor" });
    opener.focus();
    fireEvent.click(opener);
    const input = await screen.findByLabelText("Name");
    fireEvent.change(input, { target: { value: "Changed" } });
    const cancel = screen.getByRole("button", { name: "Cancel" });
    cancel.focus();
    fireEvent.click(cancel);
    const discard = await screen.findByRole("dialog", {
      name: "Discard changes?",
    });
    const keep = within(discard).getByRole("button", { name: "Keep editing" });
    await waitFor(() => expect(document.activeElement).toBe(keep));
    fireEvent.click(keep);
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Discard changes?" }),
      ).toBeNull(),
    );
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    fireEvent.click(cancel);
    fireEvent.click(
      await screen.findByRole("button", { name: "Discard changes" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Edit record" })).toBeNull(),
    );
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });
  it("does not start a write after validation finishes in a closed editor session", async () => {
    const validation = deferred<{
      values: { name: string };
      errors: Record<string, never>;
    }>();
    const resolver = vi.fn(() => validation.promise);
    const save = vi.fn();
    function Controlled({ open }: { open: boolean }) {
      const form = useForm<{ name: string }>({
        defaultValues: { name: "Record" },
        resolver,
      });
      return (
        <EditorSheet
          open={open}
          onOpenChange={() => {}}
          title="Edit"
          form={form}
          fields={[{ kind: "text", name: "name", label: "Name" }]}
          actions={[{ key: "save", type: "submit", label: "Save" }]}
          onSubmit={save}
        />
      );
    }
    const { rerender } = render(<Controlled open />);
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));
    await waitFor(() => expect(resolver).toHaveBeenCalled());
    rerender(<Controlled open={false} />);
    await act(async () => {
      validation.resolve({ values: { name: "Record" }, errors: {} });
      await validation.promise;
    });
    expect(save).not.toHaveBeenCalled();
  });
  it("has a bounded form body/footer and refuses escape during saving", async () => {
    const work = deferred<void>();
    const save = vi.fn(() => work.promise);
    render(<Harness save={save} />);
    fireEvent.click(screen.getByRole("button", { name: "Open editor" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit record" });
    expect(
      dialog.querySelector('form[data-fill="true"] [data-slot="sheet-body"]'),
    ).not.toBeNull();
    expect(
      dialog.querySelector('form [data-slot="sheet-footer"]'),
    ).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.getByRole("dialog", { name: "Edit record" })).not.toBeNull();
    expect(
      (screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    await act(async () => {
      work.resolve();
      await work.promise;
    });
  });
});

describe("confirmation", () => {
  it("focuses cancel, keeps a failed operation open, and closes only after successful retry", async () => {
    const onConfirm = vi
      .fn()
      .mockRejectedValueOnce(new Error("private SQL"))
      .mockResolvedValueOnce(undefined);
    const onOpenChange = vi.fn();
    render(
      <ConfirmDialog
        open
        onOpenChange={onOpenChange}
        title="Disable?"
        description="This stops access."
        confirmLabel="Disable"
        onConfirm={onConfirm}
      />,
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Cancel" }),
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Disable" }));
    await screen.findByRole("alert");
    expect(screen.queryByText("private SQL")).toBeNull();
    expect(onOpenChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Disable" }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });
  it("refuses duplicates and dismissal while the write is pending", async () => {
    const work = deferred<void>();
    const onConfirm = vi.fn(() => work.promise);
    const onOpenChange = vi.fn();
    render(
      <ConfirmDialog
        open
        onOpenChange={onOpenChange}
        title="Disable?"
        description="This stops access."
        confirmLabel="Disable"
        onConfirm={onConfirm}
      />,
    );
    const confirm = screen.getByRole("button", { name: "Disable" });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onOpenChange).not.toHaveBeenCalled();
    await act(async () => {
      work.resolve();
      await work.promise;
    });
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledTimes(1));
  });
  it("falls back to the opener when returnFocusRef is detached", async () => {
    function Harness() {
      const [open, setOpen] = React.useState(false);
      const detached = React.useRef<HTMLButtonElement | null>(
        document.createElement("button"),
      );
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open confirmation
          </button>
          <ConfirmDialog
            open={open}
            onOpenChange={setOpen}
            title="Archive?"
            description="Archive the selected record?"
            confirmLabel="Archive"
            returnFocusRef={detached}
            onConfirm={() => {}}
          />
        </>
      );
    }
    render(<Harness />);
    const trigger = screen.getByRole("button", { name: "Open confirmation" });
    trigger.focus();
    fireEvent.click(trigger);
    const cancel = await screen.findByRole("button", { name: "Cancel" });
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    fireEvent.click(cancel);
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Archive?" })).toBeNull(),
    );
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });
  it("an old request cannot close a retargeted confirmation", async () => {
    const work = deferred<void>();
    const onOpenChange = vi.fn();
    const onConfirm = vi.fn(() => work.promise);
    const { rerender } = render(
      <ConfirmDialog
        open
        requestKey="first"
        onOpenChange={onOpenChange}
        title="First"
        description="Confirm first"
        confirmLabel="Confirm"
        onConfirm={onConfirm}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    rerender(
      <ConfirmDialog
        open
        requestKey="second"
        onOpenChange={onOpenChange}
        title="Second"
        description="Confirm second"
        confirmLabel="Confirm"
        onConfirm={onConfirm}
      />,
    );
    await act(async () => {
      work.resolve();
      await work.promise;
    });
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Second" })).not.toBeNull();
  });
});

describe("destructive confirmation", () => {
  const actions = [{ key: "cancel" }, { key: "confirm" }] as const;
  it("renders owner usage and refuses deletion while references exist", () => {
    const onConfirm = vi.fn();
    render(
      <DestructiveConfirmationDialog
        open
        onOpenChange={() => {}}
        title="Delete variable?"
        actions={actions}
        pending={false}
        canConfirm={false}
        confirmLabel="Delete"
        onConfirm={onConfirm}
        usage={{
          referenceCount: 9,
          references: Array.from({ length: 9 }, (_, index) => ({
            id: String(index),
          })),
        }}
        blockedLabel="Used by nine workflows"
        renderReference={(reference) => ({
          key: reference.id,
          label: `Workflow ${reference.id}`,
        })}
      />,
    );
    expect(screen.getByText("Used by nine workflows")).not.toBeNull();
    expect(screen.getByText("Workflow 7")).not.toBeNull();
    expect(screen.queryByText("Workflow 8")).toBeNull();
    const button = screen.getByRole("button", {
      name: "Delete",
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(onConfirm).not.toHaveBeenCalled();
  });
  it("keeps the dialog open and single-flight during an async owner mutation", async () => {
    const work = deferred<void>();
    const onConfirm = vi.fn(() => work.promise);
    const onOpenChange = vi.fn();
    render(
      <DestructiveConfirmationDialog
        open
        onOpenChange={onOpenChange}
        title="Delete variable?"
        actions={actions}
        pending={false}
        canConfirm
        confirmLabel="Delete"
        onConfirm={onConfirm}
      />,
    );
    const button = screen.getByRole("button", { name: "Delete" });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).not.toHaveBeenCalled();
    await act(async () => {
      work.resolve();
      await work.promise;
    });
    expect(onOpenChange).not.toHaveBeenCalled(); // owner closes on committed success
  });
});

// W6 BL-07/08/09 mounted acceptance cases; authored but not executable until
// the complete React/Radix/RHF workspace is installed.
describe("W6 destructive, details and editor follow-on contracts", () => {
  const actions = [{ key: "cancel" }, { key: "delete" }] as const;

  it("blocks deletion while a usage lookup is pending, even if owner permission is true", () => {
    const onConfirm = vi.fn();
    render(
      <DestructiveConfirmationDialog
        open
        onOpenChange={() => {}}
        title="Delete?"
        actions={actions}
        canConfirm
        pending={false}
        usageLoading
        confirmLabel="Delete"
        onConfirm={onConfirm}
      />,
    );
    expect(
      (screen.getByRole("button", { name: "Delete" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("keeps a failed owner deletion open and shows safe feedback on retry", async () => {
    const onConfirm = vi
      .fn()
      .mockRejectedValueOnce(new Error("Private SQL details"))
      .mockResolvedValueOnce(undefined);
    const onOpenChange = vi.fn();
    render(
      <DestructiveConfirmationDialog
        open
        onOpenChange={onOpenChange}
        title="Delete variable?"
        actions={actions}
        canConfirm
        pending={false}
        confirmLabel="Delete variable"
        onConfirm={onConfirm}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete variable" }));
    await screen.findByRole("alert");
    expect(screen.queryByText("Private SQL details")).toBeNull();
    expect(onOpenChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete variable" }));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(onOpenChange).not.toHaveBeenCalled(); // destructive owner closes on committed success
  });

  it("keeps Card/DescriptionList compact density in sync and preserves missing/boolean values", () => {
    const { container, rerender } = render(
      <DetailsBlock
        title="Details"
        density="compact"
        emptyValue="Not provided"
        items={[
          { key: "count", label: "Count", value: 0 },
          { key: "active", label: "Active", value: false },
          { key: "unset", label: "Owner", value: null },
        ]}
      />,
    );
    expect(
      container
        .querySelector('[data-slot="card"]')
        ?.getAttribute("data-density"),
    ).toBe("compact");
    expect(
      container
        .querySelector('[data-slot="description-list"]')
        ?.getAttribute("data-density"),
    ).toBe("compact");
    expect(screen.getByText("0")).not.toBeNull();
    expect(screen.getByText("No")).not.toBeNull();
    expect(screen.getByText("Not provided")).not.toBeNull();
    rerender(
      <DetailsBlock
        title="Details"
        density="relaxed"
        items={[{ key: "count", label: "Count", value: 0 }]}
      />,
    );
    expect(
      container
        .querySelector('[data-slot="card"]')
        ?.getAttribute("data-density"),
    ).toBe("relaxed");
    expect(
      container
        .querySelector('[data-slot="description-list"]')
        ?.getAttribute("data-density"),
    ).toBe("default");
  });

  it("guards editor dismissal while deferred save is pending", async () => {
    const work = deferred<void>();
    const save = vi.fn(() => work.promise);
    function Harness() {
      const [open, setOpen] = React.useState(false);
      const form = useForm<{ name: string }>({
        defaultValues: { name: "Northwind" },
      });
      return (
        <>
          <button onClick={() => setOpen(true)}>Edit pending record</button>
          <EditorSheet
            open={open}
            onOpenChange={setOpen}
            title="Edit record"
            form={form}
            fields={[{ kind: "text", name: "name", label: "Name" }]}
            actions={[
              { key: "cancel", label: "Cancel" },
              { key: "save", type: "submit", label: "Save" },
            ]}
            onSubmit={save}
          />
        </>
      );
    }
    render(<Harness />);
    fireEvent.click(
      screen.getByRole("button", { name: "Edit pending record" }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const sheet = screen.getByRole("dialog", { name: "Edit record" });
    fireEvent.keyDown(sheet, { key: "Escape" });
    expect(screen.getByRole("dialog", { name: "Edit record" })).not.toBeNull();
    expect(
      (screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    await act(async () => {
      work.resolve();
      await work.promise;
    });
  });
});

// W6 BL-10/11/12 mounted behavioural acceptance cases. Authored for the
// installed React/RHF/Plugin SDK workspace; not executable in this source-only checkout.
describe("W6 FormBlock, SettingsBlock and WorkflowField", () => {
  it("preserves registration and current value for an initially hidden field", async () => {
    const submit = vi.fn();
    function Harness() {
      const [visible, setVisible] = React.useState(false);
      const form = useForm<{ name: string; reference: string }>({
        shouldUnregister: true,
        defaultValues: { name: "Northwind", reference: "REF-1042" },
      });
      return (
        <>
          <button onClick={() => setVisible((v) => !v)}>
            Toggle reference
          </button>
          <FormBlock
            form={form}
            fields={[
              { kind: "text", name: "name", label: "Name" },
              {
                kind: "text",
                name: "reference",
                label: "Reference",
                hidden: !visible,
              },
            ]}
            actions={[{ key: "save", type: "submit", label: "Save" }]}
            onSubmit={submit}
          />
        </>
      );
    }
    render(<Harness />);
    expect(screen.queryByRole("textbox", { name: "Reference" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(submit.mock.calls[0]?.[0]).toEqual({
      name: "Northwind",
      reference: "REF-1042",
    });
    fireEvent.click(screen.getByRole("button", { name: "Toggle reference" }));
    fireEvent.change(screen.getByLabelText("Reference"), {
      target: { value: "REF-UPDATED" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Toggle reference" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(2));
    expect(submit.mock.calls[1]?.[0].reference).toBe("REF-UPDATED");
  });

  it("announces independent SettingsBlock pending state on the Card while respecting an owner override", () => {
    function Harness({
      pending,
      ownerBusy,
    }: {
      pending: boolean;
      ownerBusy?: boolean;
    }) {
      const form = useForm<{ enabled: boolean }>({
        defaultValues: { enabled: true },
      });
      return (
        <SettingsBlock
          title="Notifications"
          aria-busy={ownerBusy}
          form={{
            form,
            pending,
            fields: [{ kind: "switch", name: "enabled", label: "Enabled" }],
            actions: [{ key: "save", type: "submit", label: "Save" }],
            onSubmit: () => undefined,
          }}
        />
      );
    }
    const { container, rerender } = render(<Harness pending={false} />);
    expect(
      container.querySelector('[data-slot="card"]')?.getAttribute("aria-busy"),
    ).toBeNull();
    rerender(<Harness pending />);
    expect(
      container.querySelector('[data-slot="card"]')?.getAttribute("aria-busy"),
    ).toBe("true");
    expect(
      (screen.getByRole("button", { name: "Save" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    rerender(<Harness pending ownerBusy={false} />);
    expect(
      container.querySelector('[data-slot="card"]')?.getAttribute("aria-busy"),
    ).toBe("false");
  });

  it("keeps WorkflowField JSON whitespace through a host echo, and applies genuine external replacements", () => {
    function Harness() {
      const [value, setValue] = React.useState<unknown>({ status: "ready" });
      const state = React.useMemo(
        () => ({
          path: "payload",
          label: "Payload",
          schema: { type: "object" as const },
          required: true,
          channel: "config" as const,
          supportsFixed: true,
          supportsExpression: false,
          mode: "fixed" as const,
          configured: true,
          value,
          expression: "",
          sources: [],
          issues: [],
        }),
        [value],
      );
      const fields: import("@plugmatica/plugin-sdk").WorkflowNodeFields = {
        nodeId: "demo",
        readOnly: false,
        labels: DEFAULT_WORKFLOW_FIELD_LABELS,
        list: () => [state],
        get: (path) => (path === "payload" ? state : undefined),
        setLiteral: (_path, next) => setValue(next),
        setMapping: () => undefined,
        clear: () => setValue({}),
        registerAnchor: () => undefined,
      };
      return (
        <>
          <button onClick={() => setValue({ status: "external" })}>
            Host replace
          </button>
          <WorkflowField fields={fields} path="payload" />
        </>
      );
    }
    render(<Harness />);
    const editor = screen.getByRole("textbox", {
      name: "Payload",
    }) as HTMLTextAreaElement;
    const formatted = '{ "status" : "edited" }';
    fireEvent.change(editor, { target: { value: formatted } });
    expect(editor.value).toBe(formatted);
    fireEvent.click(screen.getByRole("button", { name: "Host replace" }));
    expect(editor.value).toBe('{\n  "status": "external"\n}');
  });
});
