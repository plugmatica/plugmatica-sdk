import * as React from "react";
import { EditorSheet } from "@plugmatica/blocks";
import { Button } from "@plugmatica/ui-kit";
import { useForm } from "react-hook-form";

type Values = { name: string };

export default function DirtyEditorSheetDemo() {
  const [open, setOpen] = React.useState(false);
  const form = useForm<Values>({ defaultValues: { name: "Northwind" } });

  const openEditor = () => {
    form.reset({ name: "Northwind" });
    setOpen(true);
  };

  return (
    <>
      <Button onClick={openEditor}>Try guarded dismissal</Button>
      <EditorSheet<Values>
        extension="customers.dirty-editor"
        open={open}
        onOpenChange={setOpen}
        title="Edit customer"
        description="Change the name, then use Cancel, Escape, or the close button."
        form={form}
        fields={[{ kind: "text", name: "name", label: "Name", required: true }]}
        actions={[
          { key: "cancel", label: "Cancel" },
          { key: "save", type: "submit", label: "Save" },
        ]}
        onSubmit={(values) => {
          form.reset(values);
          setOpen(false);
        }}
      />
    </>
  );
}
