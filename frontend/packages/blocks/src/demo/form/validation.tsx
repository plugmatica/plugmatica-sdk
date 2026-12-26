import * as React from "react";
import { FormBlock } from "@plugmatica/blocks";
import { Stack, Typography } from "@plugmatica/ui-kit";
import { useForm } from "react-hook-form";

type Values = { name: string; email: string };

export default function FormValidationDemo() {
  const [saved, setSaved] = React.useState<Values | null>(null);
  const form = useForm<Values>({
    defaultValues: { name: "", email: "" },
  });

  return (
    <Stack gap="md">
      <FormBlock<Values>
        extension="customers.validation"
        form={form}
        fields={[
          {
            kind: "text",
            name: "name",
            label: "Name",
            required: true,
            rules: { required: "Enter a customer name." },
          },
          {
            kind: "text",
            name: "email",
            label: "Billing email",
            required: true,
            rules: {
              required: "Enter a billing email.",
              pattern: {
                value: /^[^@\s]+@[^@\s]+\.[^@\s]+$/,
                message: "Enter a valid email address.",
              },
            },
          },
        ]}
        actions={[{ key: "save", type: "submit", label: "Save customer" }]}
        onSubmit={(values) => setSaved({ ...values })}
      />
      <Typography.Text color="muted">
        {saved
          ? `Validated locally: ${saved.name} (${saved.email})`
          : "Submit to inspect required-field and email validation."}
      </Typography.Text>
    </Stack>
  );
}
