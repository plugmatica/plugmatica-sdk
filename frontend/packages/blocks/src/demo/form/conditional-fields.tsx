import * as React from "react";
import { FormBlock } from "@plugmatica/blocks";
import { Button, Stack, Typography } from "@plugmatica/ui-kit";
import { useForm } from "react-hook-form";

type Values = { name: string; internalReference: string };

/** Hiding a field does not throw away its registered value. */
export default function ConditionalFieldsDemo() {
  const [showInternal, setShowInternal] = React.useState(false);
  const [submitted, setSubmitted] = React.useState<Values | null>(null);
  const form = useForm<Values>({
    defaultValues: { name: "Northwind", internalReference: "REF-1042" },
  });

  return (
    <Stack gap="md">
      <Button
        type="button"
        variant="outlined"
        onClick={() => setShowInternal((v) => !v)}
      >
        {showInternal ? "Hide internal reference" : "Show internal reference"}
      </Button>
      <FormBlock<Values>
        extension="examples.forms.conditional"
        form={form}
        fields={[
          {
            kind: "text",
            name: "name",
            label: "Customer name",
            required: true,
          },
          {
            kind: "text",
            name: "internalReference",
            label: "Internal reference",
            hidden: !showInternal,
          },
        ]}
        actions={[
          { key: "save", type: "submit", label: "Preview submitted values" },
        ]}
        onSubmit={(values) => setSubmitted({ ...values })}
      />
      <Typography.Text color="muted">
        {submitted
          ? `Submitted: ${JSON.stringify(submitted)}`
          : "Show, edit, and hide the reference, then submit to inspect the payload."}
      </Typography.Text>
    </Stack>
  );
}
