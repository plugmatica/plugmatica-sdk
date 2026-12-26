import * as React from "react";
import { EditorSheet } from "@plugmatica/blocks";
import { Button } from "@plugmatica/ui-kit";
import { useForm } from "react-hook-form";

type Values = { name: string; simulateFailure: boolean };

export default function EditorFailureDemo() {
  const [open, setOpen] = React.useState(false);
  const form = useForm<Values>({
    defaultValues: { name: "Northwind", simulateFailure: true },
  });

  const openEditor = () => {
    form.reset({ name: "Northwind", simulateFailure: true });
    setOpen(true);
  };

  return (
    <>
      <Button onClick={openEditor}>Open failure example</Button>
      <EditorSheet<Values>
        extension="customers.failure-editor"
        open={open}
        onOpenChange={setOpen}
        title="Edit customer"
        description="The first save can be forced to fail without exposing server details."
        form={form}
        fields={[
          { kind: "text", name: "name", label: "Name", required: true },
          {
            kind: "switch",
            name: "simulateFailure",
            label: "Simulate save failure",
          },
        ]}
        actions={[
          { key: "cancel", label: "Cancel" },
          { key: "save", type: "submit", label: "Save customer" },
        ]}
        onSubmit={async (values) => {
          if (values.simulateFailure) {
            throw new Error(
              "Private transport detail that should not be rendered",
            );
          }
          form.reset(values);
          setOpen(false);
        }}
      />
    </>
  );
}
