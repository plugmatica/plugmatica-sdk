import { test as vitestTest } from "vitest";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ts from "typescript";
import { compilePluginSource } from "./analyze";
import { transformCompiledSource } from "./transform";

vitestTest("compiler — blocks contracts", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pm-blocks-"));
  let assertions = 0;
  function compile(code: string) {
    fs.writeFileSync(path.join(root, "Page.tsx"), code);
    return compilePluginSource(root);
  }
  function valid(code: string) {
    const result = compile(code);
    assert.deepEqual(
      result.issues.filter((issue) => issue.severity === "error"),
      [],
    );
    const file = result.files[0]!;
    const transformed = transformCompiledSource(file.sourceText, file);
    const parse = ts.createSourceFile(
      "compiled.tsx",
      transformed,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    assert.equal(
      (parse as ts.SourceFile & { parseDiagnostics: readonly unknown[] })
        .parseDiagnostics.length,
      0,
    );
    assertions++;
    return { result, transformed, keys: result.nodes.map((node) => node.key) };
  }
  try {
    const page = valid(`
    import { CollectionPage as Records } from "@plugmatica/blocks";
    const columns = [{ accessorKey: "name", header: t("name") }];
    export default () => <Records extension="records.page"
      header={{ title: t("title"), actions: [{ key: "create", label: t("create") }] }}
      table={{ ...resource, columns, data: [], getRowId: row => row.id,
        rowActions: [{ key: "edit", onSelect: row => edit(row) }] }} />;
  `);
    for (const key of [
      "records.page",
      "records.page.header",
      "records.page.header.create",
      "records.page.table",
      "records.page.table.name",
      "records.page.table.row.edit",
    ]) {
      assert.ok(page.keys.includes(key), key);
    }
    assert.match(
      page.transformed,
      /__pmExtension: \{ key: "records\.page\.header"/,
    );
    assert.match(
      page.transformed,
      /__pmExtension: \{ key: "records\.page\.table"/,
    );
    assert.match(
      page.transformed,
      /__pmExtension: \{ key: "records\.page\.table\.row\.edit"/,
    );

    const form = valid(`
    import * as Blocks from "@plugmatica/blocks";
    const fields = [
      { kind: "text", name: "name", extension: "legacy.name", label: t("name"), required: true },
      { kind: "select", name: "status", label: t("status"), hidden: !canManage, options: [] },
      { kind: "number", name: "amount", label: t("amount") },
    ];
    export default () => <Blocks.EditorSheet extension="records.form" form={form} open
      fields={fields} actions={[
        { key: "cancel", label: t("cancel") },
        { key: "submit", type: "submit", extension: "legacy.save", label: t("save") },
      ]} onSubmit={save} />;
  `);
    for (const key of [
      "records.form",
      "legacy.name",
      "records.form.status",
      "records.form.amount",
      "records.form.cancel",
      "legacy.save",
    ])
      assert.ok(form.keys.includes(key), key);
    assert.match(
      form.transformed,
      /__pmExtension: \{ key: "legacy\.name", surface: "field"/,
    );
    assert.match(
      form.transformed,
      /__pmExtension: \{ key: "legacy\.save", surface: "action"/,
    );

    valid(`import { SettingsBlock } from "@plugmatica/blocks";
    export default () => <SettingsBlock extension="settings.card" title="Settings"
      form={{ form, fields: [{ kind: "switch", name: "enabled", label: "Enabled" }],
        actions: [{ key: "save", type: "submit", label: "Save" }], onSubmit: save }} />;`);
    valid(`import { DetailsBlock, ConfirmDialog } from "@plugmatica/blocks";
    export default () => <><DetailsBlock extension="details.card" items={[]} />
      <ConfirmDialog extension="records.delete" open title="Delete" description="Permanent" confirmLabel="Delete" onConfirm={remove} /></>;`);

    const destructive =
      valid(`import { DestructiveConfirmationDialog } from "@plugmatica/blocks";
    export default () => <DestructiveConfirmationDialog extension="workflows.variables.delete"
      open onOpenChange={setOpen} title="Delete" confirmLabel="Delete"
      actions={[{key:"cancel"},{key:"confirm"}]} canConfirm pending={false} onConfirm={remove} />;`);
    for (const key of [
      "workflows.variables.delete",
      "workflows.variables.delete.cancel",
      "workflows.variables.delete.confirm",
    ])
      assert.ok(
        destructive.keys.includes(key),
        `Missing dialog contract: ${key}`,
      );
    assert.ok(
      destructive.result.nodes.some(
        (node) =>
          node.key === "workflows.variables.delete" &&
          node.surface === "dialog",
      ),
    );

    const errorCase = (code: string, expected: string) => {
      assert.ok(
        compile(code).issues.some((issue) => issue.code === expected),
        expected,
      );
      assertions++;
    };
    const fieldsFixture = (
      fields: string,
    ) => `import { FormBlock } from "@plugmatica/blocks";
    export default () => <FormBlock extension="record.form" form={form} fields={${fields}} actions={[]} onSubmit={save} />;`;
    errorCase(fieldsFixture("createFields()"), "dynamic_block_fields");
    errorCase(
      fieldsFixture('[{ kind: "text", name: runtimeName, label: "Name" }]'),
      "dynamic_field_identity",
    );
    errorCase(
      fieldsFixture(
        '[{ kind: "text", name: "name", label: "Name" }, {kind: "text", name: "name", label: "Again", hidden: true}]',
      ),
      "duplicate_block_field",
    );
    errorCase(
      fieldsFixture('[{ kind: "unsupported", name: "name", label: "Name" }]'),
      "unsupported_block_field",
    );
    errorCase(
      fieldsFixture(
        '[{ ...config, kind: "text", name: "name", label: "Name" }]',
      ),
      "spread_block_field",
    );
    errorCase(
      `import { CollectionPage } from "@plugmatica/blocks";
    export default () => <CollectionPage extension="page" header={getHeader()} table={table} />;`,
      "dynamic_block_configuration",
    );
    errorCase(
      `import { CollectionPage } from "@plugmatica/blocks";
    export default () => <CollectionPage extension="page" header={{title:"List"}}
      table={{columns: [{accessorKey:"id"}], ...state}} />;`,
      "block_spread_overrides_contract",
    );
    errorCase(
      `import { FormBlock } from "@plugmatica/blocks";
    const fields = [{kind:"text",name:"name",label:"Name"}];
    export default () => <><FormBlock extension="one.form" fields={fields} actions={[]}/>
      <FormBlock extension="two.form" fields={fields} actions={[]}/></>;`,
      "block_definition_shared_between_owners",
    );
    errorCase(
      `import { FormBlock } from "@plugmatica/blocks";
    export default () => <FormBlock extension="form" fields={[]} actions={[{key:t("save"),label:"Save"}]} />;`,
      "invalid_structured_action_identity",
    );

    const empty = valid(`import { CollectionBlock } from "@plugmatica/blocks";
    export default () => <CollectionBlock extension="records.table" data={[]} columns={[{accessorKey:"id"}]} getRowId={row=>row.id}
      empty={{ title: "Empty", primaryAction: {key:"create-first",label:"Create"}, secondaryAction: {key:"import",label:"Import"} }} />;`);
    assert.ok(empty.keys.includes("records.table.create-first"));
    assert.ok(empty.keys.includes("records.table.import"));
    assert.match(
      empty.transformed,
      /__pmExtension: \{ key: "records\.table\.create-first", surface: "action"/,
    );
    const layout = valid(`import { FormBlock } from "@plugmatica/blocks";
    export default () => <FormBlock extension="edit.form" fields={[{kind:"text",name:"name",label:"Name"}]}
      fieldLayout={{extension:"legacy.layout",layout:"auto-fit",minItemWidth:240}} actions={[]} />;`);
    assert.ok(layout.keys.includes("legacy.layout"));
    assert.ok(layout.keys.includes("edit.form.name"));
    errorCase(
      `import { CollectionBlock } from "@plugmatica/blocks";
    export default () => <CollectionBlock extension="table" {...state} columns={[]} />;`,
      "block_spread_overrides_contract",
    );
    // Unrelated existing PageHeader factories retain the baseline compiler behaviour.
    valid(`import { PageHeader } from "@plugmatica/ui-kit";
    export default () => <PageHeader extension="header" actions={makeActions()} />;`);

    errorCase(
      `import { Page } from "@plugmatica/ui-kit"; import { FormBlock } from "@plugmatica/blocks";
    function Editor() { return <FormBlock form={form} fields={[{kind:"text",name:"name",label:"Name"}]} actions={[]} onSubmit={save} />; }
    export default () => <Page extension="page"><Editor /></Page>;`,
      "unscoped_block_owner",
    );
    const extracted =
      valid(`import { Page } from "@plugmatica/ui-kit"; import { FormBlock } from "@plugmatica/blocks";
    function Editor() { return <FormBlock extension="records.editor" form={form}
      fields={[{kind:"text",name:"name",label:"Name"}]} actions={[{key:"save",type:"submit",label:"Save"}]} onSubmit={save} />; }
    export default () => <Page extension="page"><Editor /></Page>;`);
    assert.ok(extracted.keys.includes("records.editor.name"));
    assert.ok(extracted.keys.includes("records.editor.save"));

    // An unrelated component with the same display name is never a block contract.
    const foreign = compile(`import { FormBlock } from "other-library";
    export default () => <FormBlock extension="not.ours" fields={[]} />;`);
    assert.equal(foreign.nodes.length, 0);
    assert.ok(
      foreign.issues.some(
        (issue) => issue.code === "unresolved_extension_component",
      ),
    );
    console.log(
      `Blocks compiler contracts passed (${assertions + 1} scenarios).`,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
