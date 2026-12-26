import * as React from "react";
import { EditorSheet } from "@plugmatica/blocks";
import { Button, Stack, Typography } from "@plugmatica/ui-kit";
import { useForm } from "react-hook-form";

type Values = { name: string; enabled: boolean };

export default function BasicEditorSheetDemo() {
  const [open, setOpen] = React.useState(false);
  const [saved, setSaved] = React.useState<Values>({
    name: "Northwind",
    enabled: true,
  });
  const form = useForm<Values>({
    defaultValues: { name: "Northwind", enabled: true },
  });

  return (
    <Stack gap="md">
      <Typography.Text role="status">
        Saved locally: {saved.name} — {saved.enabled ? "enabled" : "disabled"}
      </Typography.Text>
      <Button
        onClick={() => {
          form.reset(saved);
          setOpen(true);
        }}
      >
        Edit customer
      </Button>
      <EditorSheet<Values>
        extension="customers.editor"
        open={open}
        onOpenChange={setOpen}
        title="Edit customer"
        description="Update the customer without leaving the collection."
        form={form}
        fields={[
          { kind: "text", name: "name", label: "Name", required: true },
          { kind: "switch", name: "enabled", label: "Enabled" },
        ]}
        actions={[
          { key: "cancel", label: "Cancel" },
          { key: "save", type: "submit", label: "Save customer" },
        ]}
        onSubmit={(values) => {
          setSaved(values);
          form.reset(values);
          setOpen(false);
        }}
      />
    </Stack>
  );
}
