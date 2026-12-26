import assert from "node:assert/strict";
import ts from "typescript";
import { test } from "vitest";
import {
  jsxTagName,
  readImportedApis,
  resolveExportedTag,
  unwrapExpression,
} from "./astHelpers";

test("compiler AST helpers retain per-pass imports, aliases and wrappers", () => {
  const source = ts.createSourceFile(
    "Example.tsx",
    `
    import { Form as Editor } from "@plugmatica/ui-kit";
    import * as Charts from "@plugmatica/data-viz/charts";
    import { DestructiveConfirmationDialog as Confirm } from "@plugmatica/blocks";
    import { defineActions as actions } from "@plugmatica/plugin-sdk";
    const content = ((<Charts.LineChart /> as unknown)! satisfies unknown);
  `,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const ui = readImportedApis(source, [
    "@plugmatica/ui-kit",
    "@plugmatica/data-viz",
  ]);
  const full = readImportedApis(source, [
    "@plugmatica/ui-kit",
    "@plugmatica/data-viz",
    "@plugmatica/blocks",
  ]);
  const sdk = readImportedApis(source, ["@plugmatica/plugin-sdk"]);
  assert.equal(resolveExportedTag("Editor.Input", ui), "Form.Input");
  assert.equal(resolveExportedTag("Charts.LineChart", ui), "LineChart");
  assert.equal(resolveExportedTag("Confirm", ui), null); // Extracted pass deliberately excludes Blocks.
  assert.equal(
    resolveExportedTag("Confirm", full),
    "DestructiveConfirmationDialog",
  );
  assert.equal(resolveExportedTag("actions", sdk), "defineActions");
  assert.equal(resolveExportedTag(null, full), null);
  const declaration = source.statements.find(ts.isVariableStatement)!
    .declarationList.declarations[0]!;
  const jsx = unwrapExpression(declaration.initializer!);
  assert.ok(ts.isJsxSelfClosingElement(jsx));
  assert.equal(jsxTagName(jsx.tagName), "Charts.LineChart");
});
