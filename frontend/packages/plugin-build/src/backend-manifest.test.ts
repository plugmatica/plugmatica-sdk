import assert from "node:assert/strict";
import { test } from "vitest";
import {
  assertBackendManifestProjection,
  assertWorkflowLocalizationCatalog,
  projectBackendManifest,
  synthesizeWorkflowEventTriggers,
  workflowActionContractFingerprint,
  workflowEventContractFingerprint,
} from "./backend-manifest.mjs";

const source = {
  key: "plugmatica.sftp",
  backend: { entryPoint: "backend/plugin.wasm" },
};
function descriptor(): any {
  const value = {
    commands: [
      {
        key: "sftp.list",
        handler: "sftp.list",
        access: { visibility: "internal", requiredScope: "sftp.read" },
      },
    ],
    connectionTypes: [
      {
        key: "plugmatica.sftp:sftp",
        title: "SFTP",
        transport: "sftp",
        configSchema: {
          type: "object",
          properties: {
            host: { type: "string" },
            username: { type: "string" },
            hostKeySha256: { type: "string" },
          },
          required: ["host", "username"],
        },
        secretSchema: {
          type: "object",
          properties: { password: { type: "string" } },
        },
        healthTest: { command: "sftp.health", label: "Test SFTP connection" },
      },
    ],
    workflowNodes: [
      {
        nodeType: "plugmatica.sftp:action:list-directory",
        title: "List SFTP directory",
        category: "File transfer",
        kind: "action",
        configSchema: { type: "object" },
        inputSchema: { type: "object" },
        outputSchema: { type: "object" },
        requiredScopes: ["sftp.read"],
        executor: { kind: "command", command: "sftp.list" },
        idempotency: "at_most_once",
        retryPolicy: {
          maxAttempts: 1,
          initialBackoffSeconds: 1,
          maxBackoffSeconds: 1,
        },
        contractVersion: 1,
        contractFingerprint: "",
        resourceBindings: [
          {
            kind: "connection",
            configPath: "connection",
            compatibleTypes: ["plugmatica.sftp:sftp"],
          },
        ],
      },
    ],
  };
  value.workflowNodes[0].contractFingerprint =
    workflowActionContractFingerprint(value.workflowNodes[0]);
  return value;
}
function event(): any {
  const value = {
    key: "file.created",
    access: { visibility: "public", capability: null, requiredScope: null },
    title: "File created",
    description: "A file was created",
    payloadSchema: { type: "object" },
    contractVersion: 2,
    contractFingerprint: "",
    workflow: {
      triggerable: true,
      publishable: false,
      requiredScopes: ["files.read", "files.read"],
    },
  };
  value.contractFingerprint = workflowEventContractFingerprint(value);
  return value;
}
function refreshActionFingerprint(input: ReturnType<typeof descriptor>) {
  input.workflowNodes[0].contractFingerprint =
    workflowActionContractFingerprint(input.workflowNodes[0]);
}

test("backend-only projection retains the exact connection and action contracts", () => {
  const input = descriptor();
  const before = structuredClone(input);
  const projection = projectBackendManifest(source, input);
  assert.deepEqual(projection.connectionTypes, input.connectionTypes);
  assert.deepEqual(projection.configurationVariables, []);
  assert.deepEqual(projection.workflowNodes, input.workflowNodes);
  assert.deepEqual(input, before);
  assert.equal(Object.hasOwn(source, "connectionTypes"), false);
  assert.equal(
    (
      projection.connectionTypes[0].configSchema as { required: string[] }
    ).required.includes("hostKeySha256"),
    false,
  );
  assertBackendManifestProjection({ ...source, ...projection }, input);
});

test("backend-only owned event triggers keep the event's identity and fingerprint", () => {
  const input = { ...descriptor(), events: [event()] };
  const projection = projectBackendManifest(source, input);
  const trigger = projection.workflowNodes[1];
  assert.equal(trigger.nodeType, "plugmatica.sftp:trigger:event.file.created");
  assert.equal(trigger.contractFingerprint, event().contractFingerprint);
  assert.equal(trigger.contractVersion, 2);
  assert.deepEqual(trigger.outputSchema, event().payloadSchema);
  assert.deepEqual(trigger.requiredScopes, ["files.read"]);
  assert.equal((trigger.trigger as { event: string }).event, "file.created");
});

test("unmarked events do not become triggers", () => {
  const input = event();
  input.workflow.triggerable = false;
  assert.deepEqual(
    synthesizeWorkflowEventTriggers(source.key, { events: [input] }),
    [],
  );
});

test("empty backend catalogues are valid", () => {
  assert.deepEqual(projectBackendManifest(source, {}), {
    connectionTypes: [],
    workflowNodes: [],
    configurationVariables: [],
  });
  assertBackendManifestProjection(
    { ...source, ...projectBackendManifest(source, {}) },
    {},
  );
});

for (const field of [
  "connectionTypes",
  "workflowNodes",
  "configurationVariables",
]) {
  test(`source manifests cannot hand-author ${field}`, () => {
    assert.throws(
      () => projectBackendManifest({ ...source, [field]: [] }, descriptor()),
      /must not author/,
    );
  });
  test(`a package missing ${field} is rejected rather than repaired`, () => {
    const input = descriptor();
    const manifest: Record<string, unknown> = {
      ...source,
      ...projectBackendManifest(source, input),
    };
    delete manifest[field];
    assert.throws(
      () => assertBackendManifestProjection(manifest, input),
      /must exactly match/,
    );
    assert.equal(Object.hasOwn(manifest, field), false);
  });
  for (const value of [null, {}, [null]]) {
    test(`malformed ${field}: ${JSON.stringify(value)} is rejected`, () => {
      assert.throws(
        () =>
          projectBackendManifest(source, { ...descriptor(), [field]: value }),
        /must (be an array|contain objects)/,
      );
    });
  }
}

test("foreign connection ownership is rejected", () => {
  const input = descriptor();
  input.connectionTypes[0].key = "plugmatica.reference-guest:sftp";
  assert.throws(
    () => projectBackendManifest(source, input),
    /must be owned by 'plugmatica.sftp'/,
  );
});
test("foreign workflow node ownership is rejected", () => {
  const input = descriptor();
  input.workflowNodes[0].nodeType =
    "plugmatica.reference-guest:action:list-directory";
  refreshActionFingerprint(input);
  assert.throws(
    () => projectBackendManifest(source, input),
    /must be owned by 'plugmatica.sftp'/,
  );
});
test("workflow action backing targets must exist", () => {
  const input = descriptor();
  input.workflowNodes[0].executor.command = "sftp.missing";
  refreshActionFingerprint(input);
  assert.throws(
    () => projectBackendManifest(source, input),
    /unknown backend command/,
  );
});
test("job-backed workflow actions use the same authoritative path", () => {
  const input = descriptor();
  input.jobs = [
    {
      key: "sftp.index",
      handler: "sftp.index",
      access: { visibility: "internal", requiredScope: "sftp.read" },
    },
  ];
  input.workflowNodes[0].executor = { kind: "job", job: "sftp.index" };
  refreshActionFingerprint(input);
  assert.doesNotThrow(() => projectBackendManifest(source, input));
});
test("workflow action permissions include the backing operation scope", () => {
  const input = descriptor();
  input.workflowNodes[0].requiredScopes = [];
  refreshActionFingerprint(input);
  assert.throws(
    () => projectBackendManifest(source, input),
    /must declare required scope 'sftp.read'/,
  );
});
test("at-most-once workflow actions cannot opt into retries", () => {
  const input = descriptor();
  input.workflowNodes[0].retryPolicy.maxAttempts = 2;
  refreshActionFingerprint(input);
  assert.throws(
    () => projectBackendManifest(source, input),
    /at-most-once execution/,
  );
});
test("workflow action executable fingerprints are verified", () => {
  const input = descriptor();
  input.workflowNodes[0].outputSchema = {
    type: "object",
    properties: { changed: { type: "boolean" } },
  };
  assert.throws(
    () => projectBackendManifest(source, input),
    /contractFingerprint does not match its executable contract/,
  );
});
test("workflow actions require palette presentation metadata", () => {
  const input = descriptor();
  input.workflowNodes[0].category = "";
  assert.throws(
    () => projectBackendManifest(source, input),
    /category must be a non-empty string/,
  );
});
test("duplicate connection types are rejected", () => {
  const input = descriptor();
  input.connectionTypes.push(structuredClone(input.connectionTypes[0]));
  assert.throws(
    () => projectBackendManifest(source, input),
    /duplicate connection type/,
  );
});
test("case-insensitive duplicate workflow identities are rejected", () => {
  const input = descriptor();
  input.workflowNodes.push({
    ...input.workflowNodes[0],
    nodeType: "plugmatica.sftp:action:LIST-DIRECTORY",
  });
  assert.throws(
    () => projectBackendManifest(source, input),
    /duplicate workflow node/,
  );
});
test("manual event triggers are rejected", () => {
  const input = descriptor();
  input.workflowNodes[0].trigger = { kind: "event", event: "file.created" };
  assert.throws(
    () => projectBackendManifest(source, input),
    /manually declares an event trigger/,
  );
});
test("collisions between explicit and synthesized nodes are rejected", () => {
  const input = descriptor();
  input.events = [event()];
  input.workflowNodes[0].nodeType =
    "plugmatica.sftp:trigger:event.file.created";
  assert.throws(
    () => projectBackendManifest(source, input),
    /duplicate workflow node/,
  );
});
test("changed connection schemas cannot slip into an assembled package", () => {
  const input = descriptor();
  const manifest = structuredClone({
    ...source,
    ...projectBackendManifest(source, input),
  });
  (
    manifest.connectionTypes[0].configSchema as { required: string[] }
  ).required.push("hostKeySha256");
  assert.throws(
    () => assertBackendManifestProjection(manifest, input),
    /connectionTypes must exactly match/,
  );
});
test("declared runtime resource bindings are not treated as implementation imports", () => {
  const input = descriptor();
  input.workflowNodes[0].resourceBindings[0].compatibleTypes = [
    "acme.provider:sftp",
  ];
  refreshActionFingerprint(input);
  assert.doesNotThrow(() => projectBackendManifest(source, input));
});
for (const [field, value, message] of [
  ["contractVersion", 0, /integer >= 1/],
  ["contractFingerprint", "invalid", /SHA-256/],
  ["payloadSchema", null, /JSON Schema/],
  [
    "workflow",
    { triggerable: true, requiredScopes: [""] },
    /non-empty strings/,
  ],
] as const)
  test(`invalid trigger ${field} is rejected`, () => {
    assert.throws(
      () =>
        projectBackendManifest(source, {
          events: [{ ...event(), [field]: value }],
        }),
      message,
    );
  });

test("workflow localization keys are presentation-only and must exist in the owner catalogue", () => {
  const input = descriptor();
  input.workflowNodes[0].titleKey = "workflow.action.list.title";
  input.workflowNodes[0].descriptionKey = "workflow.action.list.description";
  input.workflowNodes[0].categoryKey = "workflow.category.files";
  input.workflowNodes[0].inputSchema["x-plugmatica-title-key"] =
    "workflow.field.path";
  const original = input.workflowNodes[0].contractFingerprint;
  refreshActionFingerprint(input);
  assert.equal(input.workflowNodes[0].contractFingerprint, original);
  const manifest = {
    ...source,
    i18n: { namespace: source.key },
    ...projectBackendManifest(source, input),
  };
  assert.doesNotThrow(() =>
    assertWorkflowLocalizationCatalog(manifest, {
      "workflow.action.list.title": "List directory",
      "workflow.action.list.description": "List a directory.",
      "workflow.category.files": "Files",
      "workflow.field.path": "Remote path",
    }),
  );
  assert.throws(
    () => assertWorkflowLocalizationCatalog(manifest, {}),
    /missing default-locale message/,
  );
});

test("event presentation changes do not change workflow event fingerprints", () => {
  const original = event();
  const changed = {
    ...original,
    title: "Localized title fallback",
    titleKey: "workflow.event.fileCreated.title",
    description: "Localized description fallback",
    descriptionKey: "workflow.event.fileCreated.description",
  };
  assert.equal(
    workflowEventContractFingerprint(original),
    workflowEventContractFingerprint(changed),
  );
});

test("plugin variable declarations are package owned and cannot reduce their protection in metadata", () => {
  const input = descriptor();
  input.configurationVariables = [
    {
      key: "plugmatica.sftp:integration.api-key",
      title: "API Key",
      valueType: "string",
      protection: "secret",
      required: true,
    },
  ];
  const projected = projectBackendManifest(source, input);
  assert.deepEqual(
    projected.configurationVariables,
    input.configurationVariables,
  );
  assert.throws(
    () =>
      assertBackendManifestProjection(
        {
          ...source,
          ...projected,
          configurationVariables: [
            { ...projected.configurationVariables[0], protection: "ordinary" },
          ],
        },
        input,
      ),
    /must exactly match/,
  );
  for (const field of [
    { key: "other.plugin:api-key" },
    { valueType: "unknown" },
    { protection: "maybe" },
  ]) {
    assert.throws(
      () =>
        projectBackendManifest(source, {
          ...input,
          configurationVariables: [
            { ...input.configurationVariables[0], ...field },
          ],
        }),
      /configuration variable/,
    );
  }
});
