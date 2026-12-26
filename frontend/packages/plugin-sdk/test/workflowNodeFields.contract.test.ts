import { test } from "vitest";
import assert from "node:assert/strict";
import {
  createWorkflowNodeFields,
  projectWorkflowNodePresentationFields,
  workflowUpstreamNodeIds,
} from "../src/workflowNodeFields.ts";

const connector = {
  kind: "connection",
  configPath: "connection",
  compatibleTypes: ["plugmatica.sftp:sftp"],
  required: true,
};
const schema = {
  type: "object",
  required: ["path", "blob"],
  properties: {
    path: { type: "string", title: "Remote file" },
    blob: { type: "string", title: "Blob reference" },
    optionalName: { type: "string" },
    count: { type: "integer" },
    provider: {
      type: "object",
      required: ["nested"],
      properties: { nested: { type: "string" } },
    },
    connection: {
      type: "object",
      properties: { kind: { type: "string" }, id: { type: "string" } },
    },
    secret: { type: "string", writeOnly: true },
    sensitive: { type: "string", "x-plugmatica-sensitive": true },
    generated: { type: "string", "x-plugmatica-generated": "uuid" },
    readonly: { type: "string", readOnly: true },
    constant: { const: "x", type: "string" },
  },
};
const sources = [
  {
    expression: "$.steps.download.blob.blob",
    nodeId: "download",
    nodeLabel: "Download",
    fieldPath: "blob.blob",
    fieldLabel: "Blob ref",
    type: "string",
    sourceKind: "step",
    availability: "always",
    presence: "required",
    compatibility: "exact",
  },
  {
    expression: "$.steps.download.entry.sizeBytes",
    nodeId: "download",
    nodeLabel: "Download",
    fieldPath: "entry.sizeBytes",
    fieldLabel: "Size",
    type: "integer",
    sourceKind: "step",
    availability: "conditional",
    presence: "optional",
    compatibility: "unknown",
  },
];
const descriptor = {
  nodeType: "plugmatica.sftp:action:upload-file",
  contractFingerprint: "fp1",
  resourceBindings: [connector],
};
const node = () => ({
  id: "upload",
  type: descriptor.nodeType,
  config: {
    connection: { kind: "connection", id: "sftp-conn" },
    path: "/from-config",
    other: "keep",
    provider: { nested: "source", other: 9 },
  },
  inputMappings: {
    blob: { expression: "$.steps.download.blob.blob" },
    extra: { expression: "true" },
  },
});
function fixture({
  defaults = true,
  onlyMapping = false,
  readOnly = false,
  testNode = node(),
  extraIssues = [],
  sourceCompatibility = undefined,
} = {}) {
  let latest = testNode;
  let active = true;
  let writes = [];
  const facade = createWorkflowNodeFields({
    node: testNode,
    descriptor,
    inputSchema: schema,
    configSchema: onlyMapping
      ? null
      : { ...schema, "x-plugmatica-input-defaults": defaults },
    sources,
    issues: extraIssues,
    readOnly,
    sourceCompatibility,
    currentNode: () => latest,
    isActive: () => active,
    onChange: (patch) => {
      writes.push(patch);
      latest = { ...latest, ...patch };
    },
  });
  return {
    facade,
    read: () => latest,
    writes: () => writes,
    deactivate: () => {
      active = false;
    },
    setLatest: (value) => {
      latest = value;
    },
  };
}

test("only declared, non-sensitive leaf fields are authorable; resources, reserved paths and generated fields are forbidden", () => {
  const { facade, writes } = fixture();
  const paths = facade.list().map((field) => field.path);
  assert(paths.includes("path"));
  assert(paths.includes("blob"));
  assert(paths.includes("optionalName"));
  assert(paths.includes("provider.nested"));
  for (const field of [
    "connection",
    "connection.id",
    "connection.kind",
    "secret",
    "sensitive",
    "generated",
    "readonly",
    "constant",
    "__proto__.evil",
    "path.__proto__",
    "unregistered",
  ]) {
    assert.equal(facade.get(field), undefined, `not authorable: ${field}`);
    assert.throws(() => facade.setLiteral(field, "spoof"), /not an editable/);
    assert.throws(() => facade.setMapping(field, '"spoof"'), /not an editable/);
  }
  assert.equal(writes().length, 0);
});

test("field listing, snapshots and read mode have zero graph writes", () => {
  const { facade, writes } = fixture();
  assert.equal(facade.nodeId, "upload");
  assert.equal(facade.get("path").mode, "fixed");
  assert.equal(facade.get("path").value, "/from-config");
  assert.equal(facade.get("blob").mode, "source");
  assert.equal(facade.get("optionalName").required, false);
  assert.equal(facade.get("provider.nested").required, false);
  facade.list();
  facade.get("blob");
  assert.equal(writes().length, 0);
});

test("one atomic patch switches fixed -> mapped -> fixed -> unset, keeps connections and unrelated data", () => {
  const { facade, writes, read } = fixture();
  const oldConfig = read().config;
  const oldMappings = read().inputMappings;
  facade.setMapping("path", "$.steps.download.blob.blob");
  assert.equal(writes().length, 1);
  assert.equal(writes()[0].config.path, undefined);
  assert.equal(
    writes()[0].inputMappings.path.expression,
    "$.steps.download.blob.blob",
  );
  assert.equal(read().config.connection.id, "sftp-conn");
  assert.equal(read().config.other, "keep");
  assert.equal(read().inputMappings.extra.expression, "true");
  assert.equal(oldConfig.path, "/from-config");
  assert.equal(oldMappings.path, undefined);
  assert.equal(facade.get("path").mode, "source");
  facade.setLiteral("path", "/new-destination");
  assert.equal(writes().length, 2);
  assert.equal(writes()[1].config.path, "/new-destination");
  assert.equal(writes()[1].inputMappings.path, undefined);
  assert.equal(facade.get("path").mode, "fixed");
  facade.clear("path");
  assert.equal(writes().length, 3);
  assert.equal(read().config.path, undefined);
  assert.equal(read().inputMappings.path, undefined);
  facade.clear("path");
  assert.equal(writes().length, 3, "no-op clear must not emit a second patch");
});

test("mapping-only inputs use backend JSON literal expressions; can become formula and unset without graph config writes", () => {
  const { facade, read, writes } = fixture({ onlyMapping: true });
  facade.setLiteral("optionalName", "abc");
  assert.equal(writes().length, 1);
  assert.equal(read().inputMappings.optionalName.expression, '"abc"');
  assert.equal(read().config.optionalName, undefined);
  assert.equal(facade.get("optionalName").mode, "fixed");
  facade.setMapping("optionalName", 'concat($.trigger.name, ".txt")');
  assert.equal(facade.get("optionalName").mode, "formula");
  assert.equal(writes().length, 2);
  facade.clear("optionalName");
  assert.equal(facade.get("optionalName").mode, "unset");
  assert.equal(writes().length, 3);
});

test("nested path updates preserve siblings, reject unsupported literal type and dangerous values", () => {
  const { facade, read, writes } = fixture();
  facade.setLiteral("provider.nested", "other-value");
  assert.equal(read().config.provider.nested, "other-value");
  assert.equal(read().config.provider.other, 9);
  assert.equal(writes().length, 1);
  assert.throws(
    () => facade.setLiteral("count", "not a number"),
    /Invalid value type/,
  );
  assert.throws(
    () => facade.setLiteral("optionalName", { nested: "object" }),
    /Invalid value type/,
  );
  assert.throws(
    () => facade.setLiteral("optionalName", undefined),
    /Invalid value type|bounded JSON/,
  );
  assert.throws(
    () => facade.setLiteral("optionalName", "a".repeat(100_000)),
    /Invalid value type|bounded JSON/,
  );
  assert.equal(writes().length, 1);
});

test("source availability and type compatibility are host-provided; incompatible selections are rejected", () => {
  const { facade, writes } = fixture({
    sourceCompatibility: (target, source) => {
      if (target === "string" && source === "integer") return "incompatible";
      return "exact";
    },
  });
  assert.equal(facade.get("blob").sources.length, 1);
  assert.equal(facade.get("count").sources.length, 2);
  assert.equal(facade.get("count").sources[1].availability, "conditional");
  assert.equal(facade.get("count").sources[1].presence, "optional");
  assert.throws(
    () => facade.setMapping("blob", "$.steps.download.entry.sizeBytes"),
    /Incompatible/,
  );
  assert.equal(writes().length, 0);
});

test("config-only paths cannot be mapped, server issues are field-local and anchors connect to host validation focus", () => {
  const issue = {
    code: "required",
    message: "Need token",
    field: "config.token",
    severity: "error",
  };
  let target;
  const f = fixture();
  const facade = createWorkflowNodeFields({
    node: f.read(),
    descriptor,
    inputSchema: null,
    configSchema: { properties: { token: { type: "string" } } },
    sources,
    issues: [issue],
    readOnly: false,
    currentNode: f.read,
    isActive: () => true,
    onChange: () => {},
    onRegisterAnchor: (path, element) => {
      target = path;
      assert.equal(element, null);
    },
  });
  assert.equal(facade.get("token").channel, "config");
  assert.deepEqual(facade.get("token").issues, [issue]);
  assert.throws(
    () => facade.setMapping("token", "$.steps.download.blob.blob"),
    /cannot be mapped/,
  );
  facade.registerAnchor("token", null);
  assert.equal(target, "config.token");
});

test("readonly, unmounted and switched node scopes cannot commit stale edits", () => {
  const readonly = fixture({ readOnly: true });
  readonly.facade.setLiteral("path", "/ignore");
  assert.equal(readonly.writes().length, 0);
  const f = fixture();
  f.setLatest({ ...f.read(), id: "new-node" });
  f.facade.setMapping("blob", "true");
  assert.equal(f.writes().length, 0);
  f.setLatest(node());
  f.deactivate();
  f.facade.setLiteral("blob", "should-not-write");
  assert.equal(f.writes().length, 0);
});

test("render/selection do not auto-map or trigger validation; explicit same value is idempotent", () => {
  const f = fixture();
  f.facade.list();
  f.facade.get("path");
  f.facade.setLiteral("path", "/from-config");
  f.facade.setMapping("blob", "$.steps.download.blob.blob");
  assert.equal(f.writes().length, 0);
});

test("schema, value, sources and validation snapshots cannot mutate the graph or editable policy", () => {
  const issues = [
    {
      severity: "warning",
      field: "config.path",
      code: "notice",
      message: "Server issue",
    },
  ];
  const f = fixture({ extraIssues: issues });
  const path = f.facade.get("path");
  assert(Object.isFrozen(path.schema));
  assert(Object.isFrozen(path.sources[0]));
  assert(Object.isFrozen(path.issues[0]));
  assert.throws(() => {
    path.schema.type = "object";
  }, /read only|Cannot assign/);
  assert.throws(() => {
    path.sources[0].expression = "forged";
  }, /read only|Cannot assign/);
  assert.throws(() => {
    path.issues[0].message = "forged";
  }, /read only|Cannot assign/);
  assert.equal(issues[0].message, "Server issue");
  assert.equal(f.facade.get("path").schema.type, "string");
  const literal = { a: { b: "before" } };
  const configFacade = createWorkflowNodeFields({
    node: { id: "n", type: descriptor.nodeType, config: { settings: literal } },
    descriptor,
    inputSchema: null,
    configSchema: { properties: { settings: { type: "object" } } },
    sources: [],
    issues: [],
    readOnly: false,
    currentNode: () => ({
      id: "n",
      type: descriptor.nodeType,
      config: { settings: literal },
    }),
    isActive: () => true,
    onChange: () => {},
  });
  const snapshot = configFacade.get("settings");
  assert(Object.isFrozen(snapshot.value));
  assert(Object.isFrozen(snapshot.value.a));
  assert.throws(() => {
    snapshot.value.a.b = "mutated";
  }, /read only|Cannot assign/);
  assert.equal(literal.a.b, "before");
});

test("read-only canvas projection reports fixed/mapped/missing without exposing a BlobRef or managed Connection", async () => {
  const { projectWorkflowNodePresentationFields } =
    await import("../src/workflowNodeFields.ts");
  const backend = { ...descriptor, inputSchema: schema, configSchema: null };
  const inputNode = {
    id: "upload",
    type: descriptor.nodeType,
    config: { connection: { kind: "connection", id: "SECRET-CONNECTION-PID" } },
    inputMappings: {
      path: { expression: '"/out/report.csv"' },
      blob: { expression: "$.nodes.download.output.blob.blob" },
      optionalName: { expression: 'coalesce($.trigger.output.name, "backup")' },
      secret: { expression: '"SECRET-DO-NOT-RENDER"' },
    },
  };
  const before = JSON.stringify(inputNode);
  const projected = projectWorkflowNodePresentationFields(inputNode, backend);
  assert.equal(JSON.stringify(inputNode), before, "projection is pure");
  const byPath = Object.fromEntries(
    projected.map((field) => [field.path, field]),
  );
  assert.deepEqual(byPath.path, {
    path: "path",
    required: true,
    mode: "fixed",
    configured: true,
  });
  assert.deepEqual(byPath.blob, {
    path: "blob",
    required: true,
    mode: "mapped",
    configured: true,
  });
  assert.deepEqual(byPath.optionalName, {
    path: "optionalName",
    required: false,
    mode: "mapped",
    configured: true,
  });
  assert.deepEqual(byPath.count, {
    path: "count",
    required: false,
    mode: "unset",
    configured: false,
  });
  for (const blocked of [
    "connection",
    "connection.id",
    "connection.kind",
    "secret",
    "sensitive",
    "generated",
    "readonly",
    "constant",
  ]) {
    assert.equal(byPath[blocked], undefined, `blocked field ${blocked}`);
  }
  assert(Object.isFrozen(projected));
  assert(projected.every(Object.isFrozen));
  const serialized = JSON.stringify(projected);
  for (const secret of [
    "/out/report.csv",
    "SECRET-CONNECTION-PID",
    "SECRET-DO-NOT-RENDER",
    "$.nodes.download",
  ]) {
    assert(!serialized.includes(secret), `must not expose ${secret}`);
  }
});

test("canvas projection handles config defaults, optional nested fields and missing contracts", async () => {
  const { projectWorkflowNodePresentationFields } =
    await import("../src/workflowNodeFields.ts");
  const withDefaults = {
    ...descriptor,
    inputSchema: schema,
    configSchema: { "x-plugmatica-input-defaults": true },
  };
  const original = node();
  const byPath = Object.fromEntries(
    projectWorkflowNodePresentationFields(original, withDefaults).map(
      (field) => [field.path, field],
    ),
  );
  assert.equal(byPath.path.mode, "fixed");
  assert.equal(byPath.blob.mode, "mapped");
  assert.equal(byPath["provider.nested"].required, false);
  assert.equal(byPath["provider.nested"].mode, "fixed");
  assert.deepEqual(
    projectWorkflowNodePresentationFields(original, {
      ...descriptor,
      inputSchema: null,
    }),
    [],
  );
  const manyFields = {
    ...descriptor,
    inputSchema: {
      type: "object",
      properties: Object.fromEntries(
        Array.from({ length: 100 }, (_, i) => [
          `field${i}`,
          { type: "string" },
        ]),
      ),
    },
  };
  assert.equal(
    projectWorkflowNodePresentationFields(original, manyFields).length,
    24,
  );
});

test("semantic BlobRef input prioritizes matching Download output without auto-writing graph data", () => {
  const semanticSchema = {
    ...schema,
    properties: {
      ...schema.properties,
      blob: {
        ...schema.properties.blob,
        "x-plugmatica-semantic": "plugmatica.blob-ref",
      },
    },
  };
  const downloadBlob = { ...sources[0], semantic: "plugmatica.blob-ref" };
  const unrelatedText = {
    ...sources[0],
    expression: "$.nodes.other.output.path",
    fieldLabel: "Remote file path",
    fieldPath: "entry.path",
  };
  const wrongSemantic = {
    ...sources[0],
    expression: "$.nodes.other.output.id",
    fieldLabel: "Customer ID",
    semantic: "plugmatica.customer-id",
  };
  let current = node();
  const writes = [];
  const field = createWorkflowNodeFields({
    node: current,
    descriptor,
    inputSchema: semanticSchema,
    configSchema: { ...semanticSchema, "x-plugmatica-input-defaults": true },
    sources: [unrelatedText, wrongSemantic, downloadBlob],
    issues: [],
    readOnly: false,
    currentNode: () => current,
    isActive: () => true,
    onChange: (patch) => {
      writes.push(patch);
      current = { ...current, ...patch };
    },
  });
  const choices = field.get("blob").sources;
  assert.deepEqual(
    choices.map((candidate) => candidate.expression),
    [downloadBlob.expression, unrelatedText.expression],
  );
  assert.deepEqual(
    choices.map((candidate) => candidate.recommended),
    [true, false],
  );
  assert.equal(
    writes.length,
    0,
    "rendering recommendations must never modify a draft",
  );
  assert.throws(
    () => field.setMapping("blob", wrongSemantic.expression),
    /Incompatible/,
  );
  assert.equal(writes.length, 0);
  field.setMapping("blob", downloadBlob.expression);
  assert.equal(writes.length, 0, "reselecting the saved source is idempotent");
  field.setMapping("blob", unrelatedText.expression);
  assert.equal(
    writes.length,
    1,
    "untagged values remain available for explicit advanced mappings",
  );
  assert.equal(current.config.connection.id, "sftp-conn");
  assert.equal(current.inputMappings.blob.expression, unrelatedText.expression);
});

test("configured status distinguishes empty fixed values, mapped values and blank expressions", () => {
  const input = node();
  input.config.path = "   ";
  input.inputMappings.blob = { expression: '""' };
  const instance = fixture({ testNode: input });
  assert.equal(instance.facade.get("path").mode, "fixed");
  assert.equal(instance.facade.get("path").configured, false);
  assert.equal(instance.facade.get("blob").mode, "fixed");
  assert.equal(instance.facade.get("blob").configured, false);
  instance.facade.setLiteral("path", "/documents");
  assert.equal(instance.facade.get("path").configured, true);
  instance.facade.setMapping("blob", sources[0].expression);
  assert.equal(instance.facade.get("blob").configured, true);
  const exposed = JSON.stringify(
    projectWorkflowNodePresentationFields(instance.read(), {
      ...descriptor,
      inputSchema: schema,
      configSchema: { "x-plugmatica-input-defaults": true },
    }),
  );
  assert.doesNotMatch(exposed, /documents|sftp-conn|nodes\.download/);
});

test("upstream reference status distinguishes verified, conditional, optional and disconnected mappings without writes", () => {
  const expression = "$.nodes.download.output.blob.blob";
  const blobSchema = {
    ...schema,
    properties: {
      ...schema.properties,
      blob: { type: "string", "x-plugmatica-semantic": "plugmatica.blob-ref" },
    },
  };
  const src = { ...sources[0], expression, semantic: "plugmatica.blob-ref" };
  const draft = { ...node(), inputMappings: { blob: { expression } } };
  let edits = 0;
  const fields = (catalogue) =>
    createWorkflowNodeFields({
      node: draft,
      descriptor,
      inputSchema: blobSchema,
      configSchema: { ...blobSchema, "x-plugmatica-input-defaults": true },
      sources: catalogue,
      issues: [],
      readOnly: false,
      currentNode: () => draft,
      isActive: () => true,
      onChange: () => {
        edits++;
      },
    });
  const always = fields([src]).get("blob");
  assert.equal(always.mode, "source");
  assert.equal(always.referenceStatus, "available");
  assert.equal(always.configured, true);
  assert.equal(always.sources[0].recommended, true);

  const conditional = fields([{ ...src, availability: "conditional" }]).get(
    "blob",
  );
  assert.equal(conditional.referenceStatus, "conditional");
  assert.equal(
    conditional.configured,
    true,
    "a risky mapping is saved, although not guaranteed",
  );
  assert.equal(
    conditional.sources[0].recommended,
    false,
    "do not one-click promote conditional data",
  );

  const optional = fields([{ ...src, presence: "optional" }]).get("blob");
  assert.equal(optional.referenceStatus, "optional");
  assert.equal(optional.sources[0].recommended, false);

  const unavailable = fields([]).get("blob");
  assert.equal(
    unavailable.mode,
    "formula",
    "uncatalogued direct reference stays editable as a formula",
  );
  assert.equal(unavailable.referenceStatus, "unverified");
  assert.equal(
    unavailable.configured,
    false,
    "orphaned upstream reference is not counted as ready",
  );
  assert.equal(
    edits,
    0,
    "inspection never repairs or deletes stored expressions",
  );
  assert.equal(draft.inputMappings.blob.expression, expression);
  assert.equal(draft.config.connection.id, "sftp-conn");

  const changedSemantic = fields([
    { ...src, semantic: "plugmatica.customer-id" },
  ]).get("blob");
  assert.equal(
    changedSemantic.referenceStatus,
    "unverified",
    "contract drift is not treated as ready",
  );
  assert.equal(changedSemantic.sources.length, 0);
  assert.equal(edits, 0);
});

test("non-catalogued formulas and JSON literals stay configured without false broken-reference warnings", () => {
  const expressions = [
    [
      'concat($.nodes.download.output.name, ".txt")',
      "formula",
      true,
      undefined,
    ],
    ['"/destination.csv"', "fixed", true, undefined],
    ["true", "fixed", true, undefined],
    ["$.variables.dynamic_name", "formula", false, "unverified"],
    ["$.trigger.payload.uncatalogued", "formula", false, "unverified"],
  ];
  for (const [expression, mode, configured, referenceStatus] of expressions) {
    const f = fixture({
      testNode: {
        ...node(),
        inputMappings: {
          ...node().inputMappings,
          optionalName: { expression },
        },
      },
    });
    const result = f.facade.get("optionalName");
    assert.equal(result.mode, mode, expression);
    assert.equal(result.configured, configured, expression);
    assert.equal(result.referenceStatus, referenceStatus, expression);
    assert.equal(f.writes().length, 0);
  }
});

test("unverified source can be explicitly repaired with one atomic mapping patch and preserved connection", () => {
  const broken = {
    ...node(),
    inputMappings: {
      blob: { expression: "$.nodes.removed.output.blob.blob" },
    },
  };
  const f = fixture({ testNode: broken });
  assert.equal(f.facade.get("blob").referenceStatus, "unverified");
  f.facade.setMapping("blob", sources[0].expression);
  assert.equal(f.writes().length, 1);
  assert.equal(f.facade.get("blob").referenceStatus, "available");
  assert.equal(f.facade.get("blob").configured, true);
  assert.deepEqual(f.read().config.connection, broken.config.connection);
  assert.deepEqual(
    broken.inputMappings,
    { blob: { expression: "$.nodes.removed.output.blob.blob" } },
    "original graph is unchanged",
  );
  const restored = JSON.parse(JSON.stringify(f.read()));
  assert.equal(restored.inputMappings.blob.expression, sources[0].expression);
});

test("canvas marks removed, disconnected and unreachable mapped nodes as not ready without disclosing the expression", () => {
  const download = {
    id: "download",
    type: "plugmatica.sftp:action:download-file",
  };
  const upload = {
    ...node(),
    inputMappings: {
      blob: { expression: "$.nodes.download.output.blob.blob" },
    },
  };
  const presentationDescriptor = {
    ...descriptor,
    inputSchema: schema,
    configSchema: { "x-plugmatica-input-defaults": true },
  };
  const graph = (nodes, edges) => ({ nodes, edges });
  const link = { source: "download", target: "upload" };
  const verify = (g) =>
    projectWorkflowNodePresentationFields(
      upload,
      presentationDescriptor,
      workflowUpstreamNodeIds(g, upload.id),
    );
  const connected = Object.fromEntries(
    verify(graph([download, upload], [link])).map((item) => [item.path, item]),
  );
  assert.equal(connected.blob.configured, true);
  assert.equal(connected.blob.mode, "mapped");
  const disconnected = Object.fromEntries(
    verify(graph([download, upload], [])).map((item) => [item.path, item]),
  );
  assert.equal(
    disconnected.blob.mode,
    "mapped",
    "persisted mapping is never erased automatically",
  );
  assert.equal(disconnected.blob.configured, false);
  assert.equal(
    disconnected.path.configured,
    true,
    "unrelated fixed inputs remain ready",
  );
  const removed = verify(graph([upload], [link]));
  assert.equal(
    removed.find((item) => item.path === "blob").configured,
    false,
    "dangling graph edges may not revive a deleted producer",
  );
  const restored = verify(graph([download, upload], [link]));
  assert.equal(restored.find((item) => item.path === "blob").configured, true);
  for (const status of [
    connected,
    disconnected,
    Object.fromEntries(removed.map((item) => [item.path, item])),
  ]) {
    const publicData = JSON.stringify(status);
    assert(!publicData.includes("$.nodes.download"));
    assert(!publicData.includes("sftp-conn"));
    assert(!publicData.includes("/from-config"));
  }
});

test("graph predecessor collection is cycle-safe and ignores dangling edges", () => {
  const nodes = ["one", "two", "three"].map((id) => ({ id }));
  const edges = [
    { source: "one", target: "two" },
    { source: "two", target: "three" },
    { source: "three", target: "two" },
    { source: "missing", target: "three" },
  ];
  assert.deepEqual(
    [...workflowUpstreamNodeIds({ nodes, edges }, "three")].sort(),
    ["one", "two"],
  );
});
