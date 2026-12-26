import * as React from "react";
import { EditorSheet } from "@plugmatica/blocks";
import { Button, Stack, Typography } from "@plugmatica/ui-kit";
import { useForm } from "react-hook-form";

type Values = { label: string };

/** The deferred promise is released from inside the Sheet; no network request runs. */
export default function PendingEditorDemo() {
  const [open, setOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [saved, setSaved] = React.useState("No local save yet.");
  const complete = React.useRef<(() => void) | null>(null);
  const form = useForm<Values>({ defaultValues: { label: "Northwind" } });
  return (
    <Stack gap="md" align="stretch">
      <Button
        onClick={() => {
          form.reset({ label: "Northwind" });
          setOpen(true);
        }}
      >
        Open deferred-save editor
      </Button>
      <Typography.Text role="status">{saved}</Typography.Text>
      <EditorSheet<Values>
        extension="customers.pending-editor"
        open={open}
        onOpenChange={setOpen}
        title="Save with pending protection"
        description="Change the label and save. Cancel and Escape are blocked until you complete the local simulation."
        form={form}
        fields={[
          { kind: "text", name: "label", label: "Label", required: true },
        ]}
        actions={[
          { key: "cancel", label: "Cancel" },
          { key: "save", type: "submit", label: "Save" },
        ]}
        extraFields={
          <Button
            type="button"
            variant="outlined"
            disabled={!saving}
            onClick={() => complete.current?.()}
          >
            Complete simulated save
          </Button>
        }
        onSubmit={(values) => {
          setSaving(true);
          return new Promise<void>((resolve) => {
            complete.current = () => {
              complete.current = null;
              setSaved(
                `Saved “${values.label}” locally. No backend was contacted.`,
              );
              form.reset(values);
              setSaving(false);
              setOpen(false);
              resolve();
            };
          });
        }}
      />
    </Stack>
  );
}
