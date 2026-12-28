import * as React from "react";
import type { UseFormReturn } from "react-hook-form";
import {
  CollectionBlock,
  EditorSheet,
  FormBlock,
  type FieldDefinition,
} from "../src";

type Values = { name: string; enabled: boolean; status: string };
declare const form: UseFormReturn<Values>;
const fields = [
  { kind: "text", name: "name", label: "Name", required: true },
  { kind: "switch", name: "enabled", label: "Enabled" },
  {
    kind: "select",
    name: "status",
    label: "Status",
    options: [{ value: "draft", label: "Draft" }],
  },
] satisfies FieldDefinition<Values>[];
<FormBlock
  form={form}
  fields={fields}
  actions={[{ key: "save", type: "submit", label: "Save" }]}
  onSubmit={() => {}}
/>;
<EditorSheet
  form={form}
  open
  onOpenChange={() => {}}
  title="Edit"
  fields={fields}
  actions={[]}
  onSubmit={() => {}}
/>;
const invalidName: FieldDefinition<Values> = {
  kind: "text",
  // @ts-expect-error Unknown field paths are not allowed by the values model.
  name: "typo",
  label: "Name",
};
// @ts-expect-error Ordinary fields require visible labels.
const missingLabel: FieldDefinition<Values> = { kind: "text", name: "name" };
const invalidKind: FieldDefinition<Values> = {
  // @ts-expect-error Unsupported controls do not become untyped builder data.
  kind: "custom-runtime-code",
  name: "name",
  label: "Name",
};
// @ts-expect-error A collection must declare stable row identity.
<CollectionBlock data={[{ id: "one" }]} columns={[{ accessorKey: "id" }]} />;
void invalidName;
void missingLabel;
void invalidKind;
