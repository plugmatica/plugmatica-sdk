import assert from "node:assert/strict";
import { defineWorkflowNode } from "./defineWorkflowNode";
import { test } from "vitest";

test("defineWorkflowNode runtime and contract behavior", async () => {
  let loaderCalls = 0;
  const node = defineWorkflowNode({
    nodeType: "plugmatica.test:action:list",
    module: "./nodes/List",
    catalog: {
      titleKey: "workflow.list",
      categoryKey: "workflow.category",
      icon: "FolderOpen",
    },
    editableFields: ["path"],
    loadEditor: async () => {
      loaderCalls++;
      return { default: () => null };
    },
    loadPresentation: async () => {
      loaderCalls++;
      return { default: () => null };
    },
  });
  const t = (key: string) => `translated:${key}`;

  // These are the real Workflow host request shapes: the resolver passes `point`
  // in ExtensionRenderContext, not in the payload. A previously broken helper
  // silently rejected all three facets, leaving Rust fallback display metadata.
  const catalog = { nodeTypes: ["plugmatica.test:action:list"] };
  assert.equal(
    node.visible?.({ point: "catalog", payload: catalog } as never),
    true,
  );
  assert.equal(
    node.visible?.({
      point: "catalog",
      payload: { nodeTypes: ["another.node"] },
    } as never),
    false,
  );
  assert.deepEqual(
    node.contribute({ point: "catalog", payload: catalog, t } as never),
    {
      key: "plugmatica.test:action:list.catalog",
      nodeType: "plugmatica.test:action:list",
      title: "translated:workflow.list",
      category: "translated:workflow.category",
      icon: "FolderOpen",
    },
  );
  assert.equal(
    loaderCalls,
    0,
    "palette must not import editor/presentation chunks",
  );
  for (const point of ["editor", "presentation"] as const) {
    const payload = { nodeType: "plugmatica.test:action:list" };
    assert.equal(node.visible?.({ point, payload } as never), true);
    const contribution = node.contribute({ point, payload, t } as never);
    assert.equal(
      (contribution as { nodeType?: string }).nodeType,
      "plugmatica.test:action:list",
    );
    assert.equal(
      typeof (contribution as { render?: unknown }).render,
      "function",
    );
  }
  assert.equal(
    loaderCalls,
    0,
    "lazy component loader is not run by contribution resolution",
  );
  assert.equal(
    node.visible?.({
      point: "editor",
      payload: { nodeType: "another.node" },
    } as never),
    false,
  );
  assert.throws(
    () =>
      node.contribute({
        point: "editor",
        payload: { nodeType: "another.node" },
        t,
      } as never),
    /cannot contribute/,
  );
  // The caller cannot select a different facet by smuggling `point` in payload.
  assert.equal(
    node.visible?.({
      point: "catalog",
      payload: { ...catalog, point: "editor" },
    } as never),
    true,
  );
  assert.equal(
    node.visible?.({
      point: "unknown",
      payload: { ...catalog, point: "catalog" },
    } as never),
    false,
  );
  assert.throws(
    () =>
      node.contribute({
        point: "unknown",
        payload: { ...catalog, point: "catalog" },
        t,
      } as never),
    /cannot contribute/,
  );
  assert.throws(
    () =>
      defineWorkflowNode({
        nodeType: "plugmatica.test:action:other",
        module: "./Other",
        editor: () => null,
        loadEditor: async () => ({ default: () => null }),
      }),
    /both editor and loadEditor/,
  );

  // Contributed components receive the author's scoped translation function
  // even while mounted below the Workflows host's React context.
  const translated = defineWorkflowNode({
    nodeType: "plugmatica.test:action:translated",
    module: "./nodes/Translated",
    editor: (context) => context.translate?.("workflow.field.name") ?? null,
    presentation: (context) =>
      context.translate?.("workflow.summary.name") ?? null,
  });
  for (const point of ["editor", "presentation"] as const) {
    const rendered = translated.contribute({
      point,
      payload: { nodeType: "plugmatica.test:action:translated" },
      t,
    } as never) as { render(context: object): unknown };
    const element = rendered.render({ readOnly: false }) as {
      component?: unknown;
      props?: { translate?: (key: string) => string };
    };
    assert.equal(typeof element.props?.translate, "function");
    assert.equal(
      element.props?.translate?.("workflow.field.name"),
      "translated:workflow.field.name",
    );
  }
  console.log(
    "Workflow DX4 author-scoped editor/presentation translations verified",
  );
  console.log(
    "Workflow frontend facet selection uses the runtime context point",
  );
});
