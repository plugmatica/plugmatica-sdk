/**
 * Descriptor-owned manifest fields, shared by the repository builder and the
 * public plugin-build lifecycle. This module intentionally has no npm/runtime
 * dependencies so backend-only packages do not need a frontend toolchain.
 */
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

const workflowSchemaPresentationKeys = [
  "title",
  "description",
  "$comment",
  "examples",
  "x-plugmatica-placeholder",
  "x-plugmatica-semantic",
  "x-plugmatica-suggestions",
  "x-plugmatica-ui",
  "x-plugmatica-title-key",
  "x-plugmatica-description-key",
];

function executableWorkflowSchema(schema) {
  const value = structuredClone(schema ?? null);
  const visit = (candidate) => {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate))
      return;
    for (const key of workflowSchemaPresentationKeys) delete candidate[key];
    for (const key of [
      "properties",
      "patternProperties",
      "dependentSchemas",
      "$defs",
      "definitions",
    ]) {
      if (candidate[key] && typeof candidate[key] === "object")
        for (const child of Object.values(candidate[key])) visit(child);
    }
    for (const key of [
      "additionalProperties",
      "contains",
      "else",
      "if",
      "not",
      "propertyNames",
      "then",
    ])
      visit(candidate[key]);
    const items = candidate.items;
    if (Array.isArray(items)) items.forEach(visit);
    else visit(items);
    for (const key of ["allOf", "anyOf", "oneOf", "prefixItems"])
      if (Array.isArray(candidate[key])) candidate[key].forEach(visit);
  };
  visit(value);
  return value;
}

/** Compute the protocol-owned executable action digest during JS packaging. */
export function workflowActionContractFingerprint(node) {
  const contract = {
    nodeType: node.nodeType,
    kind: node.kind,
    configSchema: executableWorkflowSchema(node.configSchema),
    inputSchema: executableWorkflowSchema(node.inputSchema),
    outputSchema: executableWorkflowSchema(node.outputSchema),
    requiredScopes: node.requiredScopes ?? [],
    resourceBindings: node.resourceBindings ?? [],
    executor: node.executor ?? null,
    trigger: node.trigger ?? null,
    idempotency: node.idempotency ?? "at_most_once",
    retryPolicy: node.retryPolicy ?? {
      maxAttempts: 3,
      initialBackoffSeconds: 1,
      maxBackoffSeconds: 300,
    },
    contractVersion: node.contractVersion ?? 1,
  };
  return createHash("sha256").update(JSON.stringify(contract)).digest("hex");
}

/** Compute the protocol-owned executable event-contract digest during JS packaging. */
export function workflowEventContractFingerprint(event) {
  const contract = {
    key: event.key,
    access: event.access ?? {
      visibility: "public",
      capability: null,
      requiredScope: null,
    },
    payloadSchema: executableWorkflowSchema(event.payloadSchema),
    contractVersion: event.contractVersion ?? 1,
    workflow: {
      triggerable: event.workflow?.triggerable ?? false,
      publishable: event.workflow?.publishable ?? false,
      requiredScopes: event.workflow?.requiredScopes ?? [],
    },
  };
  return createHash("sha256").update(JSON.stringify(contract)).digest("hex");
}

function requiredString(value, label) {
  if (typeof value !== "string" || !value.trim())
    throw new Error(`${label} must be a non-empty string`);
  return value.trim();
}

function optionalLocalMessageKey(value, label) {
  if (value === undefined || value === null) return undefined;
  if (
    typeof value !== "string" ||
    !value ||
    value !== value.trim() ||
    value.length > 160 ||
    value.includes(":") ||
    !/^[A-Za-z0-9._-]+$/.test(value)
  )
    throw new Error(
      `${label} must be an owner-local i18n key up to 160 characters`,
    );
  return value;
}

function records(value, label) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error(`${label} must be an array`);
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item))
      throw new Error(`${label} must contain objects`);
  }
  return value;
}

function validateExplicitWorkflowAction(pluginKey, node, descriptor) {
  const nodeType = requiredString(
    node.nodeType,
    "backend descriptor workflow node.nodeType",
  );
  if (nodeType !== nodeType.toLowerCase())
    throw new Error(
      `backend workflow node '${nodeType}' must use its canonical lowercase identity`,
    );
  if (node.kind !== "action")
    throw new Error(
      `backend workflow node '${nodeType}' must be an action; event triggers are derived from owned events`,
    );
  requiredString(node.title, `backend workflow node '${nodeType}'.title`);
  requiredString(node.category, `backend workflow node '${nodeType}'.category`);
  optionalLocalMessageKey(
    node.titleKey,
    `backend workflow node '${nodeType}'.titleKey`,
  );
  optionalLocalMessageKey(
    node.descriptionKey,
    `backend workflow node '${nodeType}'.descriptionKey`,
  );
  optionalLocalMessageKey(
    node.categoryKey,
    `backend workflow node '${nodeType}'.categoryKey`,
  );
  const contractVersion = node.contractVersion;
  if (!Number.isInteger(contractVersion) || contractVersion < 1)
    throw new Error(
      `backend workflow node '${nodeType}'.contractVersion must be an integer >= 1`,
    );
  const fingerprint = requiredString(
    node.contractFingerprint,
    `backend workflow node '${nodeType}'.contractFingerprint`,
  );
  if (!/^[a-fA-F0-9]{64}$/.test(fingerprint))
    throw new Error(
      `backend workflow node '${nodeType}'.contractFingerprint must be a SHA-256 hex digest`,
    );
  if (fingerprint !== workflowActionContractFingerprint(node))
    throw new Error(
      `backend workflow node '${nodeType}'.contractFingerprint does not match its executable contract`,
    );
  const requiredScopes = node.requiredScopes ?? [];
  if (
    !Array.isArray(requiredScopes) ||
    !requiredScopes.every(
      (scope) => typeof scope === "string" && scope === scope.trim() && scope,
    )
  )
    throw new Error(
      `backend workflow node '${nodeType}'.requiredScopes must contain trimmed non-empty strings`,
    );
  if (new Set(requiredScopes).size !== requiredScopes.length)
    throw new Error(
      `backend workflow node '${nodeType}'.requiredScopes must not contain duplicates`,
    );

  const executorKind = node.executor?.kind;
  const operationField =
    executorKind === "command"
      ? "command"
      : executorKind === "job"
        ? "job"
        : null;
  if (!operationField)
    throw new Error(
      `backend workflow node '${nodeType}' must use an owning-plugin command or job executor`,
    );
  const operation = requiredString(
    node.executor[operationField],
    `backend workflow node '${nodeType}'.executor.${operationField}`,
  );
  const targets = records(
    descriptor[executorKind === "command" ? "commands" : "jobs"],
    `backend descriptor ${executorKind}s`,
  );
  const target = targets.find((candidate) => candidate.key === operation);
  if (!target)
    throw new Error(
      `backend workflow node '${nodeType}' references unknown backend ${executorKind} '${operation}'`,
    );
  const backingScope = target.access?.requiredScope;
  if (
    typeof backingScope === "string" &&
    backingScope.trim() &&
    !requiredScopes.includes(backingScope)
  )
    throw new Error(
      `backend workflow node '${nodeType}' must declare required scope '${backingScope}' from backend ${executorKind} '${operation}'`,
    );
  if (
    node.idempotency === "at_most_once" &&
    node.retryPolicy?.maxAttempts !== 1
  )
    throw new Error(
      `backend workflow node '${nodeType}' with at-most-once execution must set retryPolicy.maxAttempts to 1`,
    );

  if (!nodeType.startsWith(`${pluginKey}:action:`))
    throw new Error(
      `backend workflow node '${nodeType}' must use '${pluginKey}:action:<key>' identity`,
    );
}

export function synthesizeWorkflowEventTriggers(pluginKey, backendDescriptor) {
  return records(backendDescriptor.events, "backend descriptor events").flatMap(
    (event) => {
      if (event.workflow?.triggerable !== true) return [];
      const eventKey = requiredString(
        event.key,
        "backend descriptor event.key",
      );
      const title = requiredString(
        event.title,
        `backend descriptor event '${eventKey}'.title`,
      );
      const contractVersion = event.contractVersion;
      if (!Number.isInteger(contractVersion) || contractVersion < 1)
        throw new Error(
          `backend descriptor event '${eventKey}'.contractVersion must be an integer >= 1`,
        );
      const eventFingerprint = requiredString(
        event.contractFingerprint,
        `backend descriptor event '${eventKey}'.contractFingerprint`,
      );
      if (!/^[a-fA-F0-9]{64}$/.test(eventFingerprint))
        throw new Error(
          `backend descriptor event '${eventKey}'.contractFingerprint must be a SHA-256 hex digest`,
        );
      if (
        !event.payloadSchema ||
        typeof event.payloadSchema !== "object" ||
        Array.isArray(event.payloadSchema)
      )
        throw new Error(
          `backend descriptor event '${eventKey}'.payloadSchema must be a JSON Schema object`,
        );
      const requiredScopes = event.workflow?.requiredScopes ?? [];
      if (
        !Array.isArray(requiredScopes) ||
        !requiredScopes.every(
          (scope) => typeof scope === "string" && scope.trim(),
        )
      )
        throw new Error(
          `backend descriptor event '${eventKey}'.workflow.requiredScopes must be an array of non-empty strings`,
        );
      if (eventFingerprint !== workflowEventContractFingerprint(event))
        throw new Error(
          `backend descriptor event '${eventKey}'.contractFingerprint does not match its typed event contract`,
        );
      return [
        {
          nodeType: `${pluginKey}:trigger:event.${eventKey.toLowerCase()}`,
          title,
          ...(event.titleKey
            ? {
                titleKey: optionalLocalMessageKey(
                  event.titleKey,
                  `backend descriptor event '${eventKey}'.titleKey`,
                ),
              }
            : {}),
          description:
            typeof event.description === "string" ? event.description : "",
          ...(event.descriptionKey
            ? {
                descriptionKey: optionalLocalMessageKey(
                  event.descriptionKey,
                  `backend descriptor event '${eventKey}'.descriptionKey`,
                ),
              }
            : {}),
          category: "Triggers",
          icon: "Zap",
          kind: "trigger",
          configSchema: { type: "object", additionalProperties: false },
          inputSchema: null,
          outputSchema: event.payloadSchema,
          requiredScopes: [
            ...new Set(requiredScopes.map((scope) => scope.trim())),
          ].sort(),
          trigger: { kind: "event", event: eventKey },
          idempotency: "at_most_once",
          contractVersion,
          // Pin the owned event's fingerprint directly, as required by the runtime.
          contractFingerprint: eventFingerprint,
          deprecated: false,
        },
      ];
    },
  );
}

export function assertBackendProjectionSourceOwnership(source) {
  if (Object.hasOwn(source, "connectionTypes"))
    throw new Error(
      "manifest.source.json must not author connectionTypes when a backend descriptor is present; declare them through PluginRegistry.connection_type(...).",
    );
  if (Object.hasOwn(source, "configurationVariables"))
    throw new Error(
      "manifest.source.json must not author configurationVariables; declare them through PluginRegistry.configuration_variable(...).",
    );
  if (Object.hasOwn(source, "workflowNodes"))
    throw new Error(
      "manifest.source.json must not author workflowNodes when a backend descriptor is present; declare actions through PluginRegistry and event triggers through owned event workflow policy.",
    );
}

function backendProjection(pluginKey, descriptor) {
  pluginKey = requiredString(pluginKey, "manifest.key");
  if (
    !descriptor ||
    typeof descriptor !== "object" ||
    Array.isArray(descriptor)
  )
    throw new Error("backend descriptor must be an object");
  const configurationVariables = records(
    descriptor.configurationVariables,
    "backend descriptor configurationVariables",
  );
  const variableKeys = new Set();
  for (const variable of configurationVariables) {
    const key = requiredString(
      variable.key,
      "backend descriptor configuration variable.key",
    );
    const local = key.startsWith(`${pluginKey}:`)
      ? key.slice(pluginKey.length + 1)
      : "";
    if (
      !local ||
      local.includes(":") ||
      key.length > 200 ||
      !/^[a-z0-9._:-]+$/.test(key) ||
      local.startsWith(".") ||
      local.endsWith(".")
    )
      throw new Error(
        `backend configuration variable '${key}' must be owned by '${pluginKey}' using a canonical lowercase key`,
      );
    if (variableKeys.has(key))
      throw new Error(
        `backend descriptor contains duplicate configuration variable '${key}'`,
      );
    variableKeys.add(key);
    requiredString(
      variable.title,
      `backend configuration variable '${key}'.title`,
    );
    if (
      variable.title.length > 160 ||
      (variable.description ?? "").length > 1024
    )
      throw new Error(
        `backend configuration variable '${key}' metadata is too long`,
      );
    if (
      !["string", "url", "number", "boolean", "json"].includes(
        variable.valueType,
      )
    )
      throw new Error(
        `backend configuration variable '${key}' has invalid valueType`,
      );
    if (!["secret", "ordinary"].includes(variable.protection))
      throw new Error(
        `backend configuration variable '${key}' has invalid protection`,
      );
    if (
      variable.required !== undefined &&
      typeof variable.required !== "boolean"
    )
      throw new Error(
        `backend configuration variable '${key}' required must be boolean`,
      );
  }
  const connectionTypes = records(
    descriptor.connectionTypes,
    "backend descriptor connectionTypes",
  );
  const explicitNodes = records(
    descriptor.workflowNodes,
    "backend descriptor workflowNodes",
  );
  const generatedTriggers = synthesizeWorkflowEventTriggers(
    pluginKey,
    descriptor,
  );
  const workflowNodes = [...explicitNodes, ...generatedTriggers];
  const connectionKeys = new Set();
  for (const connection of connectionTypes) {
    const key = requiredString(
      connection.key,
      "backend descriptor connection type.key",
    );
    if (!key.startsWith(`${pluginKey}:`) || key.length === pluginKey.length + 1)
      throw new Error(
        `backend connection type '${key}' must be owned by '${pluginKey}'`,
      );
    if (connectionKeys.has(key))
      throw new Error(
        `backend descriptor contains duplicate connection type '${key}'`,
      );
    connectionKeys.add(key);
  }
  const nodeTypes = new Set();
  for (const node of workflowNodes) {
    const nodeType = requiredString(
      node.nodeType,
      "backend descriptor workflow node.nodeType",
    ).toLowerCase();
    if (nodeTypes.has(nodeType))
      throw new Error(
        `backend descriptor generates duplicate workflow node type '${nodeType}'`,
      );
    nodeTypes.add(nodeType);
  }
  nodeTypes.clear();
  for (const node of workflowNodes) {
    const nodeType = requiredString(
      node.nodeType,
      "backend descriptor workflow node.nodeType",
    );
    if (
      !nodeType.startsWith(`${pluginKey}:`) ||
      nodeType.length === pluginKey.length + 1
    )
      throw new Error(
        `backend workflow node '${nodeType}' must be owned by '${pluginKey}'`,
      );
    const identity = nodeType.toLowerCase();
    if (nodeTypes.has(identity))
      throw new Error(
        `backend descriptor generates duplicate workflow node type '${identity}'`,
      );
    nodeTypes.add(identity);
    if (node.trigger?.kind === "event" && !generatedTriggers.includes(node))
      throw new Error(
        `backend descriptor workflow node '${identity}' manually declares an event trigger; mark the owned event workflow.triggerable instead.`,
      );
    if (!generatedTriggers.includes(node))
      validateExplicitWorkflowAction(pluginKey, node, descriptor);
  }
  return { connectionTypes, workflowNodes, configurationVariables };
}

function collectSchemaLocalizationKeys(schema, out) {
  if (!schema || typeof schema !== "object") return;
  if (Array.isArray(schema)) {
    for (const item of schema) collectSchemaLocalizationKeys(item, out);
    return;
  }
  for (const field of [
    "x-plugmatica-title-key",
    "x-plugmatica-description-key",
  ]) {
    if (schema[field] !== undefined)
      out.add(
        optionalLocalMessageKey(schema[field], `workflow schema ${field}`),
      );
  }
  for (const value of Object.values(schema))
    collectSchemaLocalizationKeys(value, out);
}

/**
 * Return every owner-local i18n key referenced by generated workflow-node metadata.
 */
export function workflowLocalizationKeys(manifest) {
  const keys = new Set();
  for (const node of records(
    manifest.workflowNodes,
    "manifest workflowNodes",
  )) {
    for (const [field, value] of [
      ["titleKey", node.titleKey],
      ["descriptionKey", node.descriptionKey],
      ["categoryKey", node.categoryKey],
    ]) {
      if (value !== undefined && value !== null)
        keys.add(
          optionalLocalMessageKey(
            value,
            `workflow node '${node.nodeType ?? "unknown"}'.${field}`,
          ),
        );
    }
    for (const schema of [
      node.configSchema,
      node.inputSchema,
      node.outputSchema,
    ])
      collectSchemaLocalizationKeys(schema, keys);
    const fields = node.summary?.fields;
    if (Array.isArray(fields)) {
      for (const field of fields) {
        if (field?.labelKey !== undefined && field?.labelKey !== null)
          keys.add(
            optionalLocalMessageKey(
              field.labelKey,
              `workflow node '${node.nodeType ?? "unknown"}'.summary.labelKey`,
            ),
          );
      }
    }
  }
  return [...keys].filter(Boolean).sort();
}

/**
 * Ensure source-less workflow presentation references exist in the plugin's
 * default locale catalogue before a package can be published.
 */
export function assertWorkflowLocalizationCatalog(manifest, messages) {
  const keys = workflowLocalizationKeys(manifest);
  if (keys.length === 0) return;
  if (!manifest.i18n || manifest.i18n.namespace !== manifest.key)
    throw new Error(
      `plugin '${manifest.key}' contributes localized workflow nodes but does not own an i18n catalogue`,
    );
  if (!messages || typeof messages !== "object" || Array.isArray(messages))
    throw new Error(
      `plugin '${manifest.key}' default i18n catalogue is invalid`,
    );
  const missing = keys.filter(
    (key) => typeof messages[key] !== "string" || messages[key].length === 0,
  );
  if (missing.length > 0)
    throw new Error(
      `plugin '${manifest.key}' workflow localization references missing default-locale message(s): ${missing.join(", ")}`,
    );
}

/** Project from this plugin's descriptor, never another plugin's source. */
export function projectBackendManifest(source, descriptor) {
  assertBackendProjectionSourceOwnership(source);
  return backendProjection(source.key, descriptor);
}

/** Reject incomplete/stale packages; do not repair them during installation. */
export function assertBackendManifestProjection(manifest, descriptor) {
  const expected = backendProjection(manifest.key, descriptor);
  for (const field of [
    "connectionTypes",
    "workflowNodes",
    "configurationVariables",
  ]) {
    if (!Object.hasOwn(manifest, field))
      throw new Error(
        `manifest ${field} must exactly match the backend descriptor projection for '${manifest.key}'; rebuild the plugin package.`,
      );
    const actual = records(manifest[field], `manifest ${field}`);
    if (!isDeepStrictEqual(actual, expected[field]))
      throw new Error(
        `manifest ${field} must exactly match the backend descriptor projection for '${manifest.key}'; rebuild the plugin package.`,
      );
  }
}
