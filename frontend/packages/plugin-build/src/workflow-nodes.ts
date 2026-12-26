import type { ScanIssue } from "./types";
import type { CompiledSdkDefinition } from "./compiler/types";

/**
 * Fail closed at package assembly, using the actual compiled Rust descriptor.
 * These checks never invent another executable frontend schema.
 */
export function validateWorkflowNodeDefinitions(options: {
  pluginKey: string;
  definitions: readonly CompiledSdkDefinition[];
  backendDescriptor?: Record<string, unknown>;
  localeMessages?: Record<string, unknown>;
}): ScanIssue[] {
  const issues: ScanIssue[] = [];
  const nodes = options.definitions.filter(
    (item) => item.helper === "defineWorkflowNode" && item.workflowNode,
  );
  if (!nodes.length) return issues;
  const backend = options.backendDescriptor;
  if (!backend) {
    for (const definition of nodes)
      report(
        issues,
        definition,
        "workflow_node_backend_descriptor_required",
        `Workflow UI '${definition.workflowNode!.nodeType}' cannot be packaged without its compiled Rust backend/descriptor.json.`,
        "Compile the backend with plugin-describe, then run plugin-build; React cannot register an executable Workflow action.",
      );
    return issues;
  }
  const backendNodes = Array.isArray(backend.workflowNodes)
    ? backend.workflowNodes
    : [];
  const byType = new Map<string, Record<string, unknown>>();
  for (const item of backendNodes) {
    if (record(item) && typeof item.nodeType === "string")
      byType.set(item.nodeType, item);
  }
  for (const definition of nodes) {
    const declared = definition.workflowNode!;
    if (!declared.nodeType.startsWith(`${options.pluginKey}:action:`)) {
      report(
        issues,
        definition,
        "workflow_node_foreign_owner",
        `Frontend Workflow node '${declared.nodeType}' is not owned by '${options.pluginKey}'.`,
        "Only extend this plugin's own compiled backend WorkflowAction; no direct plugin-to-plugin UI ownership.",
      );
      continue;
    }
    const action = byType.get(declared.nodeType);
    if (!action || action.kind !== "action") {
      report(
        issues,
        definition,
        "workflow_node_missing_backend_action",
        `Frontend nodeType '${declared.nodeType}' has no matching executable action in the compiled backend descriptor for '${options.pluginKey}'.`,
        "Fix nodeType or add the action in your own Rust PluginRegistry and regenerate backend/descriptor.json.",
      );
      continue;
    }
    if (
      declared.contractVersion !== undefined &&
      declared.contractVersion !== action.contractVersion
    ) {
      report(
        issues,
        definition,
        "workflow_node_contract_version_mismatch",
        `Frontend node '${declared.nodeType}' requires backend contractVersion ${declared.contractVersion}; compiled Rust action declares ${String(action.contractVersion)}.`,
        "Update the frontend assertion or the Rust contract, then regenerate the backend descriptor.",
      );
    }
    for (const path of declared.editableFields) {
      const bindings = Array.isArray(action.resourceBindings)
        ? action.resourceBindings
        : [];
      const protectedBinding = bindings.find(
        (binding) =>
          record(binding) &&
          typeof binding.configPath === "string" &&
          (path === binding.configPath ||
            path.startsWith(`${binding.configPath}.`) ||
            binding.configPath.startsWith(`${path}.`)),
      );
      if (
        protectedBinding ||
        path === "connection" ||
        path.startsWith("connection.")
      ) {
        report(
          issues,
          definition,
          "workflow_node_resource_field",
          `Workflow node '${declared.nodeType}' editableFields contains protected managed resource path '${path}'.`,
          "Remove this field; the Workflow host owns the Connection picker and secrets.",
        );
        continue;
      }
      if (
        !allowedLeaf(action.inputSchema, path) &&
        !allowedLeaf(action.configSchema, path)
      ) {
        report(
          issues,
          definition,
          "workflow_node_unknown_or_protected_field",
          `Workflow node '${declared.nodeType}' editableFields path '${path}' is not an editable leaf in its compiled input/config schema.`,
          "Choose a declared non-secret, non-generated leaf path from the Rust WorkflowAction input/config schema.",
        );
      }
    }
    if (declared.catalogKeys.length && !options.localeMessages) {
      report(
        issues,
        definition,
        "workflow_node_locale_required",
        `Workflow node '${declared.nodeType}' requires an owner-local default locale en-GB catalog.`,
        "Add frontend/i18n/en-GB.json with the translated catalog message keys.",
      );
    }
    for (const key of declared.catalogKeys) {
      if (
        options.localeMessages &&
        (typeof options.localeMessages[key] !== "string" ||
          !String(options.localeMessages[key]).trim())
      ) {
        report(
          issues,
          definition,
          "workflow_node_catalog_message_missing",
          `Workflow node '${declared.nodeType}' references missing/empty owner-local i18n message '${key}' in en-GB.`,
          `Add '${key}' to frontend/i18n/en-GB.json with a non-empty translation.`,
        );
      }
    }
  }
  return issues;
}

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function prohibited(schema: Record<string, unknown>): boolean {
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

function allowedLeaf(schema: unknown, path: string): boolean {
  if (!record(schema) || prohibited(schema)) return false;
  let current: Record<string, unknown> = schema;
  const segments = path.split(".");
  if (segments.length > 12 || path.length > 512) return false;
  for (const segment of segments) {
    if (!segment || ["__proto__", "prototype", "constructor"].includes(segment))
      return false;
    const props = current.properties;
    if (!record(props) || !Object.hasOwn(props, segment)) return false;
    const child = props[segment];
    if (!record(child) || prohibited(child)) return false;
    current = child;
  }
  const types = Array.isArray(current.type) ? current.type : [current.type];
  return (
    !record(current.properties) &&
    !types.includes("object") &&
    !types.includes("array")
  );
}

function report(
  issues: ScanIssue[],
  definition: CompiledSdkDefinition,
  code: string,
  message: string,
  suggestion: string,
): void {
  issues.push({
    severity: "error",
    code,
    message,
    file: definition.source.file,
    line: definition.source.range?.line ?? 1,
    column: definition.source.range?.column ?? 1,
    ...(definition.source.snippet
      ? { snippet: definition.source.snippet }
      : {}),
    suggestion,
  });
}
