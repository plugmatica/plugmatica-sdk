import { test as vitestTest } from "vitest";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { compilePluginSource } from "./analyze";
import { transformCompiledSource } from "./transform";

vitestTest("compiler — rowActions contracts", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pm-row-actions-"));
  const source = (actions: string) => `
import { DataTable } from "@plugmatica/ui-kit";
export default function Rows() {
  const columns = [{ accessorKey: "id", header: "ID" }];
  return <DataTable extension="records.table" columns={columns} data={[]}
    rowActions={${actions}} />;
}`;
  const compile = (actions: string) => {
    fs.writeFileSync(path.join(root, "Rows.tsx"), source(actions));
    return compilePluginSource(root);
  };
  try {
    const result = compile(`[
    { key: "open", onSelect: (row) => open(row.id) },
    { key: "edit", extension: "records.legacy.edit", hidden: (row) => !row.editable, onSelect: () => {} },
  ]`);
    assert.equal(
      result.issues.filter((issue) => issue.severity === "error").length,
      0,
    );
    const actions = result.nodes.filter((node) => node.surface === "action");
    assert.deepEqual(actions.map((node) => node.key).sort(), [
      "records.legacy.edit",
      "records.table.row.open",
    ]);
    assert.ok(
      actions.every(
        (node) => node.emitsSurface && node.runtime?.operation === "click",
      ),
    );
    const file = result.files[0]!;
    const transformed = transformCompiledSource(file.sourceText, file);
    assert.match(
      transformed,
      /__pmExtension: \{ key: "records\.table\.row\.open"/,
    );
    assert.match(transformed, /__pmExtension: \{ key: "records\.legacy\.edit"/);

    const local = source("commands").replace(
      "const columns =",
      'const commands = [{ key: "delete", onSelect: () => {} }]; const columns =',
    );
    fs.writeFileSync(path.join(root, "Rows.tsx"), local);
    assert.ok(
      compilePluginSource(root).nodes.some(
        (node) => node.key === "records.table.row.delete",
      ),
    );

    assert.ok(
      compile(
        `[{ key: state ? "enable" : "disable", onSelect: () => {} }]`,
      ).issues.some((i) => i.code === "dynamic_row_action_identity"),
    );
    assert.ok(
      compile(
        `[{ key: "edit", extension: t("edit"), onSelect: () => {} }]`,
      ).issues.some((i) => i.code === "dynamic_row_action_identity"),
    );
    assert.ok(
      compile(
        `[{ key: "edit", onSelect: () => {} }, { key: "edit", onSelect: () => {} }]`,
      ).issues.some((i) => i.code === "duplicate_row_action_key"),
    );
    assert.ok(
      compile("createActions()").issues.some(
        (i) => i.code === "dynamic_row_actions",
      ),
    );
    assert.equal(
      compile("[]").nodes.filter((node) => node.surface === "action").length,
      0,
    );
    // An existing explicit action must not disappear just because its parent
    // table has a pre-existing unresolved-scope diagnostic.
    fs.writeFileSync(
      path.join(root, "Rows.tsx"),
      source(`[
    { key: "open", extension: "workflows.runs.open", onSelect: () => {} },
  ]`).replace('extension="records.table"', ""),
    );
    const unresolvedParent = compilePluginSource(root);
    assert.ok(
      unresolvedParent.nodes.some((node) => node.key === "workflows.runs.open"),
    );
    fs.writeFileSync(
      path.join(root, "Rows.tsx"),
      source(`[{ key: "edit", onSelect: () => {} }]`).replace(
        'extension="records.table"',
        "",
      ),
    );
    assert.ok(
      compilePluginSource(root).issues.some(
        (issue) => issue.code === "unscoped_row_action",
      ),
    );

    fs.writeFileSync(
      path.join(root, "Rows.tsx"),
      `
    import { DataTable } from "@plugmatica/ui-kit";
    const actions = [{ key: "edit", onSelect: () => {} }];
    const columns = [{ accessorKey: "id" }];
    export default () => <><DataTable extension="one.table" data={[]} columns={columns} rowActions={actions}/>
      <DataTable extension="two.table" data={[]} columns={columns} rowActions={actions}/></>;
  `,
    );
    assert.ok(
      compilePluginSource(root).issues.some(
        (issue) => issue.code === "row_actions_shared_between_tables",
      ),
    );

    fs.writeFileSync(
      path.join(root, "Rows.tsx"),
      source(`[{ key: "edit", onSelect: () => {} }]`).replace(
        " />;",
        "></DataTable>;",
      ),
    );
    const paired = compilePluginSource(root);
    assert.match(
      transformCompiledSource(paired.files[0]!.sourceText, paired.files[0]!),
      /__pmExtension: \{ key: "records\.table\.row\.edit"/,
    );
    console.log("Declarative row action compiler contracts passed.");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
