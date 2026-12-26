import * as React from "react";
import { FormBlock } from "@plugmatica/blocks";
import { Stack, Typography } from "@plugmatica/ui-kit";
import { useForm } from "react-hook-form";

type Values = {
  name: string;
  status: string;
  notes: string;
  enabled: boolean;
};

export default function BasicFormDemo() {
  const [saved, setSaved] = React.useState<Values | null>(null);
  const form = useForm<Values>({
    defaultValues: {
      name: "Northwind",
      status: "active",
      notes: "",
      enabled: true,
    },
  });

  return (
    <Stack gap="md">
      <FormBlock<Values>
        extension="customers.form"
        form={form}
        fields={[
          { kind: "text", name: "name", label: "Name", required: true },
          {
            kind: "select",
            name: "status",
            label: "Status",
            options: [
              { value: "active", label: "Active" },
              { value: "paused", label: "Paused" },
            ],
          },
          { kind: "textarea", name: "notes", label: "Notes", rows: 3 },
          { kind: "switch", name: "enabled", label: "Enabled" },
        ]}
        actions={[
          { key: "reset", type: "reset", label: "Reset" },
          { key: "save", type: "submit", label: "Save customer" },
        ]}
        onSubmit={(values) => {
          setSaved({ ...values });
          form.reset(values);
        }}
      />
      <Typography.Text color="muted">
        {saved
          ? `Saved locally: ${saved.name} (${saved.status}), ${saved.enabled ? "enabled" : "disabled"}`
          : "Submit to preview the saved customer."}
      </Typography.Text>
    </Stack>
  );
}
