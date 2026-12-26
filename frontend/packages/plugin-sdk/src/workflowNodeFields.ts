import type {
  WorkflowGraph,
  WorkflowGraphNode,
  WorkflowNodeAuthoringDescriptor,
  WorkflowNodeDescriptor,
  WorkflowValidationIssue,
} from "@plugmatica/core-sdk";

/** Public, serializable field/source projection supplied by the Workflow host. */
export type WorkflowFieldSchema = Readonly<{
  type?: string | readonly string[];
  title?: string;
  description?: string;
  default?: unknown;
  enum?: readonly unknown[];
  properties?: Record<string, WorkflowFieldSchema>;
  required?: readonly string[];
  [key: string]: unknown;
}>;

export type WorkflowFieldSource = Readonly<{
  expression: string;
  nodeId: string;
  nodeLabel: string;
  fieldPath: string;
  fieldLabel: string;
  type?: string | readonly string[];
  description?: string;
  /** Public schema semantic, when the upstream output declares one. */
  semantic?: string;
  /** A semantic match to this target, computed by the host-owned facade. */
  recommended?: boolean;
  sourceKind: "trigger" | "step" | "variable" | "config" | "error";
  availability: "always" | "conditional";
  presence?: "required" | "optional";
  compatibility: "exact" | "numeric_widening" | "unknown" | "incompatible";
}>;

export type WorkflowFieldValueMode = "unset" | "fixed" | "source" | "formula";
/** Advisory state of an explicit source selection, never execution authorization. */
export type WorkflowFieldReferenceStatus =
  "available" | "conditional" | "optional" | "unverified";
export type WorkflowNodeFieldState = Readonly<{
  path: string;
  label: string;
  schema: WorkflowFieldSchema;
  required: boolean;
  channel: "input" | "config";
  supportsFixed: boolean;
  supportsExpression: boolean;
  mode: WorkflowFieldValueMode;
  /** Configured means a non-empty fixed value or a non-empty mapping, not successful validation. */
  configured: boolean;
  /** A direct upstream reference may become unverified after graph rewiring.
   * Free-form expressions are not treated as broken just because the host
   * cannot catalogue every expression they contain. */
  referenceStatus?: WorkflowFieldReferenceStatus;
  value?: unknown;
  expression: string;
  sources: readonly WorkflowFieldSource[];
  issues: readonly WorkflowValidationIssue[];
}>;

/** Host-localized labels: a third-party plugin needs no Workflows translation keys. */
export type WorkflowFieldLabels = Readonly<{
  choose: string;
  recommended: string;
  fixed: string;
  formula: string;
  clear: string;
  search: string;
  required: string;
  optional: string;
  conditional: string;
  unverified: string;
  empty: string;
  trueLabel: string;
  falseLabel: string;
}>;

export interface WorkflowNodeFields {
  readonly nodeId: string;
  readonly readOnly: boolean;
  readonly labels: WorkflowFieldLabels;
  /** Only authorable leaf paths are exposed; resources and sensitive fields are never listed. */
  list(): readonly WorkflowNodeFieldState[];
  /** Returns undefined rather than exposing unknown, resource or sensitive paths. */
  get(path: string): WorkflowNodeFieldState | undefined;
  /** One host-owned graph patch; switches off an existing mapping. */
  setLiteral(path: string, value: unknown): void;
  /** One host-owned graph patch; switches off a configured literal. */
  setMapping(path: string, expression: string): void;
  /** Remove both representations in one patch. */
  clear(path: string): void;
  /** Associates host validation/focus navigation with a contributed field. */
  registerAnchor(path: string, element: HTMLDivElement | null): void;
}

export const DEFAULT_WORKFLOW_FIELD_LABELS: WorkflowFieldLabels = {
  choose: "Choose a value",
  recommended: "Recommended matching data",
  fixed: "Fixed value",
  formula: "Formula / expression",
  clear: "Clear value",
  search: "Search available values",
  required: "Required",
  optional: "May be unavailable",
  conditional: "Available on some paths",
  unverified:
    "This saved source is not available to this step. Check the upstream node and its connection, then choose an available value.",
  empty: "No compatible values",
  trueLabel: "True",
  falseLabel: "False",
};

export type WorkflowNodeFieldHostOptions = Readonly<{
  node: WorkflowGraphNode;
  descriptor: WorkflowNodeAuthoringDescriptor;
  /** These MUST be effective, resource-pruned host projections, never plugin-supplied schemas. */
  inputSchema?: Record<string, unknown> | null;
  configSchema?: Record<string, unknown> | null;
  sources: readonly WorkflowFieldSource[];
  issues: readonly WorkflowValidationIssue[];
  readOnly: boolean;
  labels?: WorkflowFieldLabels;
  sourceCompatibility?: (
    targetType?: string | readonly string[],
    sourceType?: string | readonly string[],
  ) => WorkflowFieldSource["compatibility"];
  /** Current active node supplied by the host; stale editor callbacks are ignored. */
  currentNode(): WorkflowGraphNode | null;
  /** False once the host switches nodes, versions, or unmounts the editor. */
  isActive(): boolean;
  onChange(patch: Partial<WorkflowGraphNode>): void;
  onRegisterAnchor?: (
    fieldPath: string,
    element: HTMLDivElement | null,
  ) => void;
}>;

const UNSAFE_SEGMENTS = new Set(["__proto__", "prototype", "constructor"]);
const MAX_PATH_DEPTH = 12;
const MAX_LITERAL_BYTES = 64 * 1024;

function immutableJson<T>(value: T): T {
  if (value === undefined || value === null || typeof value !== "object")
    return value;
  const clone = structuredClone(value);
  const visit = (item: unknown): void => {
    if (item === null || typeof item !== "object" || Object.isFrozen(item))
      return;
    Object.freeze(item);
    for (const child of Object.values(item)) visit(child);
  };
  visit(clone);
  return clone;
}
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function segments(path: string): string[] | null {
  if (typeof path !== "string" || path.length > 512) return null;
  const items = path.split(".");
  return items.length > 0 &&
    items.length <= MAX_PATH_DEPTH &&
    items.every(
      (item) =>
        item.length > 0 &&
        item.length <= 128 &&
        !UNSAFE_SEGMENTS.has(item) &&
        !item.includes("[") &&
        !item.includes("]"),
    )
    ? items
    : null;
}
function forbidden(schema: Record<string, unknown>): boolean {
  return (
    schema.readOnly === true ||
    schema.writeOnly === true ||
    schema["x-sensitive"] === true ||
    schema["x-plugmatica-sensitive"] === true ||
    schema["x-plugmatica-secret"] === true ||
    schema["x-plugmatica-hidden"] === true ||
    schema["x-plugmatica-ui"] === "hidden" ||
    (schema["x-plugmatica-generated"] !== undefined &&
      schema["x-plugmatica-generated"] !== false) ||
    Object.hasOwn(schema, "const")
  );
}
function fieldAt(
  schema: unknown,
  parts: readonly string[],
): WorkflowFieldSchema | undefined {
  let current = record(schema) ? schema : null;
  if (!current || forbidden(current)) return undefined;
  for (const part of parts) {
    const properties: Record<string, unknown> | null = record(
      current.properties,
    )
      ? current.properties
      : null;
    if (!properties || !Object.hasOwn(properties, part)) return undefined;
    const child: unknown = properties[part];
    if (!record(child) || forbidden(child)) return undefined;
    current = child;
  }
  return current as WorkflowFieldSchema;
}
function pathIsResource(
  path: string,
  descriptor: WorkflowNodeDescriptor,
): boolean {
  return (descriptor.resourceBindings ?? []).some(
    (binding) =>
      path === binding.configPath ||
      path.startsWith(`${binding.configPath}.`) ||
      binding.configPath.startsWith(`${path}.`),
  );
}
function valueAt(root: unknown, parts: readonly string[]): unknown {
  let current: unknown = root;
  for (const part of parts) {
    if (!record(current) || !Object.hasOwn(current, part)) return undefined;
    current = current[part];
  }
  return current;
}
/** Structural sharing: never mutate the graph, node, config, mappings, or a sibling. */
function updatedValue(
  root: unknown,
  parts: readonly string[],
  nextValue: unknown,
  remove: boolean,
): Record<string, unknown> {
  const before = record(root) ? root : {};
  const result = { ...before };
  const part = parts[0];
  if (parts.length === 1) {
    if (remove) delete result[part];
    else result[part] = nextValue;
  } else {
    const child = updatedValue(before[part], parts.slice(1), nextValue, remove);
    if (remove && !Object.keys(child).length) delete result[part];
    else result[part] = child;
  }
  return result;
}
function literalExpression(expression: string): { value: unknown } | null {
  try {
    const parsed: unknown = JSON.parse(expression);
    if (
      parsed === null ||
      typeof parsed === "string" ||
      typeof parsed === "boolean" ||
      (typeof parsed === "number" && Number.isFinite(parsed))
    ) {
      return { value: parsed };
    }
  } catch {
    /* Formula or incomplete expression. */
  }
  return null;
}
function supportsFixed(
  schema: WorkflowFieldSchema,
  canUseConfig: boolean,
): boolean {
  if (canUseConfig) return true;
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  return types.every(
    (type) =>
      type === undefined ||
      ["string", "number", "integer", "boolean", "null"].includes(type),
  );
}
function typeSupportsValue(
  schema: WorkflowFieldSchema,
  value: unknown,
): boolean {
  const types = Array.isArray(schema.type)
    ? schema.type
    : schema.type
      ? [schema.type]
      : [];
  if (!types.length) return true;
  return types.some(
    (type) =>
      (type === "null" && value === null) ||
      (type === "string" && typeof value === "string") ||
      (type === "boolean" && typeof value === "boolean") ||
      (type === "number" &&
        typeof value === "number" &&
        Number.isFinite(value)) ||
      (type === "integer" &&
        typeof value === "number" &&
        Number.isSafeInteger(value)) ||
      (type === "object" && record(value)) ||
      (type === "array" && Array.isArray(value)),
  );
}
function sameValue(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}
/** A required empty string must not look configured just because it has a fixed mode. */
export function workflowFieldHasValue(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

function normalizedSemantic(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 256) return undefined;
  const trimmed = value.trim().toLowerCase();
  return trimmed || undefined;
}

/**
 * Semantic matching is generic and opt-in. Two explicitly different identities
 * cannot be substituted, even if both JSON properties happen to be strings.
 * Untagged sources remain selectable for explicit formulas or imported values,
 * but are not promoted as recommended matches.
 */
function sourceSemanticRank(target: unknown, source: unknown): 0 | 1 | 2 {
  const requested = normalizedSemantic(target);
  const offered = normalizedSemantic(source);
  if (!requested || !offered) return 1;
  return requested === offered ? 0 : 2;
}
/** A bare Workflow data path, not a function call or expression fragment.
 * An uncatalogued direct path is advisory-only: the backend remains the
 * authority for whether a dynamic JSON path is executable. */
function isDirectWorkflowDataPath(expression: string): boolean {
  return /^\$\.(?:trigger|nodes|steps|variables|config)(?:\.[A-Za-z0-9_-]+)*$/.test(
    expression,
  );
}

function visiblePaths(schema: unknown, prefix = "", depth = 0): string[] {
  if (depth >= MAX_PATH_DEPTH || !record(schema) || forbidden(schema))
    return [];
  const properties = record(schema.properties) ? schema.properties : null;
  if (!properties) return [];
  const result: string[] = [];
  for (const [key, field] of Object.entries(properties)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (!segments(path) || !record(field) || forbidden(field)) continue;
    const descendants = visiblePaths(field, path, depth + 1);
    if (descendants.length) result.push(...descendants);
    else if (!record(field.properties) || !Object.keys(field.properties).length)
      result.push(path);
  }
  return result;
}

/**
 * Constructs a typed, constrained editor facade. The host owns the callback and
 * projections. This helper never evaluates workflow expressions, creates secrets,
 * chooses Connections, or writes to the graph merely because it was rendered.
 */
export function createWorkflowNodeFields(
  options: WorkflowNodeFieldHostOptions,
): WorkflowNodeFields {
  const {
    node,
    descriptor,
    inputSchema,
    configSchema,
    sources,
    issues,
    readOnly,
    onChange,
  } = options;
  const inputDefaults = configSchema?.["x-plugmatica-input-defaults"] === true;
  const paths = new Map<
    string,
    {
      channel: "input" | "config";
      schema: WorkflowFieldSchema;
      required: boolean;
    }
  >();
  for (const [channel, schema] of [
    ["config", configSchema],
    ["input", inputSchema],
  ] as const) {
    const source = record(schema) ? schema : null;
    for (const path of visiblePaths(source)) {
      if (pathIsResource(path, descriptor)) continue;
      const parts = segments(path);
      const field = parts && fieldAt(source, parts);
      if (!field) continue;
      let required = true;
      let parent: Record<string, unknown> = source!;
      for (const part of parts!) {
        required &&=
          Array.isArray(parent.required) && parent.required.includes(part);
        parent =
          record(parent.properties) && record(parent.properties[part])
            ? (parent.properties[part] as Record<string, unknown>)
            : {};
      }
      paths.set(path, { channel, schema: immutableJson(field), required });
    }
  }
  // Input fields take priority over config fields with the same path, so their
  // fixed/mapped modes remain consistent with the backend input binding contract.
  function definition(path: string) {
    return segments(path) ? paths.get(path) : undefined;
  }
  function snapshot(path: string): WorkflowNodeFieldState | undefined {
    const def = definition(path);
    if (!def) return undefined;
    const parts = segments(path)!;
    const current = options.currentNode();
    // A component may render the last snapshot briefly while the host switches.
    const activeNode =
      current?.id === node.id && current?.type === node.type ? current : node;
    const mappings = activeNode.inputMappings ?? {};
    const expression =
      def.channel === "input" ? (mappings[path]?.expression ?? "") : "";
    const configured = valueAt(activeNode.config, parts);
    const literal = literalExpression(expression);
    const requestedSemantic = def.schema["x-plugmatica-semantic"];
    const allowedSources =
      def.channel === "input"
        ? sources
            .map((candidate) => {
              const semanticRank = sourceSemanticRank(
                requestedSemantic,
                candidate.semantic,
              );
              return {
                ...candidate,
                // Conditional branches and optional array/field members are visible,
                // but must never be advertised as a guaranteed one-click match.
                recommended:
                  semanticRank === 0 &&
                  candidate.availability === "always" &&
                  candidate.presence !== "optional",
                // Never suggest an explicitly different semantic just because both
                // fields share a broad JSON type such as "string".
                compatibility:
                  semanticRank === 2
                    ? ("incompatible" as const)
                    : (options.sourceCompatibility?.(
                        def.schema.type,
                        candidate.type,
                      ) ?? candidate.compatibility),
              };
            })
            .filter((candidate) => candidate.compatibility !== "incompatible")
            .sort((a, b) => Number(b.recommended) - Number(a.recommended))
        : [];
    const selectedSource = allowedSources.find(
      (candidate) => candidate.expression === expression.trim(),
    );
    const selected = selectedSource !== undefined;
    const useConfigLiteral = def.channel === "config" || inputDefaults;
    const mode: WorkflowFieldValueMode = expression.trim()
      ? selected
        ? "source"
        : literal
          ? "fixed"
          : "formula"
      : useConfigLiteral && configured !== undefined
        ? "fixed"
        : "unset";
    const value =
      mode === "fixed"
        ? immutableJson(expression.trim() ? literal?.value : configured)
        : undefined;
    const referenceStatus: WorkflowFieldReferenceStatus | undefined =
      selectedSource
        ? selectedSource.availability === "conditional"
          ? "conditional"
          : selectedSource.presence === "optional"
            ? "optional"
            : "available"
        : mode === "formula" && isDirectWorkflowDataPath(expression.trim())
          ? "unverified"
          : undefined;
    const fieldIssues = issues
      .filter(
        (issue) =>
          issue.field === `config.${path}` ||
          issue.field === `inputMappings.${path}`,
      )
      .map((issue) => immutableJson(issue));
    return {
      path,
      schema: def.schema,
      label:
        typeof def.schema.title === "string" && def.schema.title.trim()
          ? def.schema.title.trim()
          : path,
      required: def.required,
      channel: def.channel,
      supportsFixed: supportsFixed(def.schema, useConfigLiteral),
      supportsExpression: def.channel === "input",
      mode,
      configured:
        mode === "fixed"
          ? workflowFieldHasValue(value)
          : mode !== "unset" && referenceStatus !== "unverified",
      referenceStatus,
      value,
      expression,
      sources: allowedSources.map((source) => immutableJson(source)),
      issues: fieldIssues,
    };
  }
  function commit(
    path: string,
    mode: "literal" | "mapping" | "clear",
    value?: unknown,
  ): void {
    const def = definition(path);
    if (!def)
      throw new Error(
        `Workflow field '${path}' is not an editable input or configuration path`,
      );
    if (readOnly || !options.isActive()) return;
    const current = options.currentNode();
    if (!current || current.id !== node.id || current.type !== node.type)
      return;
    const parts = segments(path)!;
    const configured = valueAt(current.config, parts);
    const mappings = current.inputMappings ?? {};
    const oldExpression = mappings[path]?.expression;
    const nextMappings = { ...mappings };
    let configChanged = false;
    let mappingsChanged = false;
    let nextConfig: Record<string, unknown> | undefined;
    if (mode === "literal") {
      if (
        !supportsFixed(def.schema, def.channel === "config" || inputDefaults)
      ) {
        throw new Error(`Workflow field '${path}' does not allow fixed values`);
      }
      if (!typeSupportsValue(def.schema, value))
        throw new Error(`Invalid value type for Workflow field '${path}'`);
      let encoded: string;
      try {
        encoded = JSON.stringify(value);
        if (typeof encoded !== "string" || encoded.length > MAX_LITERAL_BYTES)
          throw new Error("invalid");
      } catch {
        throw new Error(
          `Workflow field '${path}' requires a bounded JSON value`,
        );
      }
      if (def.channel === "config" || inputDefaults) {
        if (!sameValue(configured, value)) {
          nextConfig = updatedValue(
            current.config,
            parts,
            JSON.parse(encoded) as unknown,
            false,
          );
          configChanged = true;
        }
      } else {
        if (configured !== undefined) {
          nextConfig = updatedValue(current.config, parts, undefined, true);
          configChanged = true;
        }
        if (oldExpression !== encoded) {
          nextMappings[path] = { expression: encoded };
          mappingsChanged = true;
        }
      }
      if (
        (def.channel === "config" || inputDefaults) &&
        oldExpression !== undefined
      ) {
        delete nextMappings[path];
        mappingsChanged = true;
      }
    } else {
      if (mode === "mapping") {
        if (def.channel !== "input")
          throw new Error(`Workflow config field '${path}' cannot be mapped`);
        if (typeof value !== "string" || value.length > 32_768)
          throw new Error("Invalid Workflow expression");
        const expression = value.trim();
        if (expression) {
          const source = sources.find(
            (candidate) => candidate.expression === expression,
          );
          if (
            source &&
            (sourceSemanticRank(
              def.schema["x-plugmatica-semantic"],
              source.semantic,
            ) === 2 ||
              (options.sourceCompatibility?.(def.schema.type, source.type) ??
                source.compatibility) === "incompatible")
          ) {
            throw new Error(
              `Incompatible Workflow mapping source for '${path}'`,
            );
          }
          if (oldExpression !== value) {
            nextMappings[path] = { expression: value };
            mappingsChanged = true;
          }
        } else if (oldExpression !== undefined) {
          delete nextMappings[path];
          mappingsChanged = true;
        }
      } else if (oldExpression !== undefined) {
        delete nextMappings[path];
        mappingsChanged = true;
      }
      if (
        configured !== undefined &&
        (mode === "clear" || def.channel === "input")
      ) {
        nextConfig = updatedValue(current.config, parts, undefined, true);
        configChanged = true;
      }
    }
    if (!configChanged && !mappingsChanged) return;
    onChange({
      ...(configChanged ? { config: nextConfig } : {}),
      ...(mappingsChanged ? { inputMappings: nextMappings } : {}),
    });
  }
  return {
    nodeId: node.id,
    readOnly,
    labels: options.labels ?? DEFAULT_WORKFLOW_FIELD_LABELS,
    list: () =>
      [...paths.keys()]
        .map(snapshot)
        .filter((item): item is WorkflowNodeFieldState => item !== undefined),
    get: snapshot,
    setLiteral: (path, value) => commit(path, "literal", value),
    setMapping: (path, expression) => commit(path, "mapping", expression),
    clear: (path) => commit(path, "clear"),
    registerAnchor(path, element) {
      const def = definition(path);
      if (!def) return;
      if (def.channel === "input") {
        options.onRegisterAnchor?.(`inputMappings.${path}`, element);
        if (inputDefaults)
          options.onRegisterAnchor?.(`config.${path}`, element);
      } else {
        options.onRegisterAnchor?.(`config.${path}`, element);
      }
    },
  };
}

/** Pure read helper for plugin React components (updates flow through host context renders). */
export function useWorkflowNodeField(fields: WorkflowNodeFields, path: string) {
  return fields.get(path);
}

/**
 * Read-only, privacy-limited canvas projection. It is intentionally not a field
 * controller: no values, expressions, Connection identifiers, or credentials
 * cross this surface. In particular, a mapped BlobRef is never disclosed.
 */
export type WorkflowNodePresentationField = Readonly<{
  path: string;
  required: boolean;
  mode: "unset" | "fixed" | "mapped";
  /** No literal, expression, or managed-resource value is disclosed by this status. */
  configured: boolean;
}>;

const MAX_PRESENTATION_FIELDS = 24;

/**
 * Upstream reachability for privacy-safe canvas readiness. A node that is
 * present in the graph but no longer connected is not a usable data source.
 * This is advisory only; runtime validation still decides expression semantics.
 */
export function workflowUpstreamNodeIds(
  graph: Pick<WorkflowGraph, "edges" | "nodes">,
  nodeId: string,
): ReadonlySet<string> {
  const parents = new Map<string, string[]>();
  const validIds = new Set(graph.nodes.map((node) => node.id));
  for (const edge of graph.edges) {
    if (!validIds.has(edge.source) || !validIds.has(edge.target)) continue;
    if (!parents.has(edge.target)) parents.set(edge.target, []);
    parents.get(edge.target)!.push(edge.source);
  }
  const result = new Set<string>();
  const queue = [...(parents.get(nodeId) ?? [])];
  for (let index = 0; index < queue.length; index += 1) {
    const candidate = queue[index];
    if (candidate === nodeId || result.has(candidate)) continue;
    result.add(candidate);
    queue.push(...(parents.get(candidate) ?? []));
  }
  return result;
}

function directWorkflowNodeSource(expression: string): string | undefined {
  return /^\$\.nodes\.([A-Za-z0-9_-]+)\.(?:output|error)(?:\.[A-Za-z0-9_-]+)*$/.exec(
    expression,
  )?.[1];
}

export function projectWorkflowNodePresentationFields(
  node: WorkflowGraphNode,
  descriptor: WorkflowNodeDescriptor,
  /** Optional graph-derived predecessor IDs. Never exposed in the projection. */
  upstreamNodeIds?: ReadonlySet<string>,
): readonly WorkflowNodePresentationField[] {
  const schema = record(descriptor.inputSchema) ? descriptor.inputSchema : null;
  if (!schema) return [];
  const inputDefaults =
    descriptor.configSchema?.["x-plugmatica-input-defaults"] === true;
  const mappings = node.inputMappings ?? {};
  const fields: WorkflowNodePresentationField[] = [];
  for (const path of visiblePaths(schema)) {
    if (fields.length >= MAX_PRESENTATION_FIELDS) break;
    if (pathIsResource(path, descriptor)) continue;
    const parts = segments(path);
    const field = parts ? fieldAt(schema, parts) : undefined;
    if (!parts || !field) continue;
    let required = true;
    let current: Record<string, unknown> = schema;
    for (const part of parts) {
      required &&=
        Array.isArray(current.required) && current.required.includes(part);
      current =
        record(current.properties) && record(current.properties[part])
          ? (current.properties[part] as Record<string, unknown>)
          : {};
    }
    const expression = mappings[path]?.expression;
    const trimmed = typeof expression === "string" ? expression.trim() : "";
    const literal = trimmed ? literalExpression(trimmed) : null;
    const configuredLiteral = valueAt(node.config, parts);
    const mode: WorkflowNodePresentationField["mode"] = trimmed
      ? literal
        ? "fixed"
        : "mapped"
      : inputDefaults && configuredLiteral !== undefined
        ? "fixed"
        : "unset";
    const referencedNodeId = trimmed
      ? directWorkflowNodeSource(trimmed)
      : undefined;
    const unreachable =
      upstreamNodeIds !== undefined &&
      referencedNodeId !== undefined &&
      !upstreamNodeIds.has(referencedNodeId);
    const configured =
      !unreachable &&
      (mode === "mapped" ||
        (mode === "fixed" &&
          workflowFieldHasValue(trimmed ? literal?.value : configuredLiteral)));
    fields.push(Object.freeze({ path, required, mode, configured }));
  }
  return Object.freeze(fields);
}
