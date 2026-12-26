import * as React from "react";
import { useForm } from "react-hook-form";
import { Stack, Typography } from "@plugmatica/ui-kit";
import { CollectionPage } from "../components/CollectionPage";
import { EditorSheet } from "../components/EditorSheet";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { DetailsBlock } from "../components/DetailsBlock";
import { SettingsBlock } from "../components/SettingsBlock";

type Row = { id: string; name: string; enabled: boolean };
type Values = { name: string; enabled: boolean; simulateFailure: boolean };
const defaults: Values = { name: "", enabled: true, simulateFailure: false };

/** Isolated, local-data docs preview. No backend or plugin implementation imports. */
export function CollectionEditorDemo() {
  const [rows, setRows] = React.useState<Row[]>([
    { id: "alpha", name: "Northwind", enabled: true },
    { id: "beta", name: "Contoso", enabled: true },
  ]);
  const [selection, setSelection] = React.useState<Row | null>(null);
  const [editing, setEditing] = React.useState<Row | null>(null);
  const [open, setOpen] = React.useState(false);
  const [target, setTarget] = React.useState<Row | null>(null);
  const nextId = React.useRef(1);
  const form = useForm<Values>({ defaultValues: defaults });
  const start = (record: Row | null) => {
    if (open) return;
    setEditing(record);
    form.reset(
      record
        ? { name: record.name, enabled: record.enabled, simulateFailure: false }
        : defaults,
    );
    setOpen(true);
  };
  return (
    <CollectionPage<Row>
      extension="examples.blocks.collection"
      header={{
        title: "Customer directory",
        description: "Local preview: edits are not persisted.",
        actions: [
          { key: "create", label: "Create customer", color: "primary" },
        ],
        onAction: () => start(null),
      }}
      table={{
        data: rows,
        columns: [
          { accessorKey: "name", header: "Name" },
          {
            accessorKey: "enabled",
            header: "Enabled",
            cell: ({ row }) => (row.original.enabled ? "Yes" : "No"),
          },
        ],
        getRowId: (row) => row.id,
        hidePagination: true,
        rowActionsMode: "menu",
        rowActions: [
          { key: "open", onSelect: setSelection },
          { key: "edit", onSelect: (record) => start(record) },
          {
            key: "disable",
            hidden: (record) => !record.enabled,
            onSelect: setTarget,
          },
          {
            key: "enable",
            hidden: (record) => record.enabled,
            onSelect: (record) =>
              setRows((current) =>
                current.map((row) =>
                  row.id === record.id ? { ...row, enabled: true } : row,
                ),
              ),
          },
        ],
        empty: {
          title: "No customers",
          description: "Create the first customer to start.",
        },
      }}
      afterTable={
        <>
          {selection ? (
            <DetailsBlock
              extension="examples.blocks.summary"
              title="Selected customer"
              items={[
                {
                  key: "name",
                  label: "Name",
                  value: rows.find((row) => row.id === selection.id)?.name,
                },
                {
                  key: "enabled",
                  label: "Enabled",
                  value: rows.find((row) => row.id === selection.id)?.enabled,
                },
              ]}
            />
          ) : null}
          <EditorSheet<Values>
            extension="examples.blocks.editor"
            open={open}
            onOpenChange={setOpen}
            title={editing ? "Edit customer" : "Create customer"}
            description="Changes are local to this documentation preview."
            form={form}
            fields={[
              { kind: "text", name: "name", label: "Name", required: true },
              { kind: "switch", name: "enabled", label: "Enabled" },
              {
                kind: "switch",
                name: "simulateFailure",
                label: "Simulate save failure (demo only)",
              },
            ]}
            actions={[
              { key: "cancel", label: "Cancel" },
              { key: "save", type: "submit", label: "Save customer" },
            ]}
            onSubmit={async (values) => {
              if (values.simulateFailure)
                throw new Error("Simulated private transport details");
              const record: Row = {
                name: values.name,
                enabled: values.enabled,
                id: editing?.id ?? `new-${nextId.current++}`,
              };
              setRows((current) =>
                editing
                  ? current.map((row) => (row.id === editing.id ? record : row))
                  : [...current, record],
              );
              form.reset(values);
              setOpen(false);
            }}
          />
          <ConfirmDialog
            extension="examples.blocks.disable"
            requestKey={target?.id}
            open={target !== null}
            onOpenChange={(next) => {
              if (!next) setTarget(null);
            }}
            title="Disable customer?"
            description={`Disable ${target?.name ?? "this customer"}? You can enable it again later.`}
            confirmLabel="Disable customer"
            color="destructive"
            onConfirm={() => {
              if (!target) throw new Error("No selected customer");
              setRows((current) =>
                current.map((row) =>
                  row.id === target.id ? { ...row, enabled: false } : row,
                ),
              );
            }}
          />
        </>
      }
    />
  );
}

type Preferences = { enabled: boolean; frequency: string };
export function SettingsDemo() {
  const [saved, setSaved] = React.useState<Preferences>({
    enabled: true,
    frequency: "weekly",
  });
  const form = useForm<Preferences>({ defaultValues: saved });
  return (
    <Stack gap="md">
      <SettingsBlock<Preferences>
        extension="examples.blocks.preferences"
        title="Digest preferences"
        description="A standalone settings section with its own transaction."
        form={{
          form,
          fields: [
            { kind: "switch", name: "enabled", label: "Enable digest" },
            {
              kind: "select",
              name: "frequency",
              label: "Frequency",
              options: [
                { value: "daily", label: "Daily" },
                { value: "weekly", label: "Weekly" },
              ],
            },
          ],
          actions: [
            { key: "reset", label: "Reset" },
            { key: "save", type: "submit", label: "Save preferences" },
          ],
          onAction: (action) => {
            if (action.key === "reset") form.reset(saved);
          },
          onSubmit: (values) => {
            setSaved(values);
            form.reset(values);
          },
        }}
      />
      <Typography.Text>
        Saved: {saved.enabled ? saved.frequency : "disabled"}
      </Typography.Text>
    </Stack>
  );
}
