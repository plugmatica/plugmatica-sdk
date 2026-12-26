import type { PluginManagedResourceApi } from "@plugmatica/plugin-sdk";
import type { ConnectionPickerCompatibility } from "./connectionPickerModel";

type ConnectionProfile = Awaited<
  ReturnType<PluginManagedResourceApi["getConnection"]>
>;
type ConnectionType = Awaited<
  ReturnType<PluginManagedResourceApi["listConnectionTypes"]>
>[number];

/** Secret values live only in a transient editor draft. Never hydrate them from a profile. */
export type ConnectionEditorDraft = {
  resourceType: string;
  profileKey: string;
  config: Record<string, unknown>;
  secretValues: Record<string, string>;
  enabled: boolean;
};

type JsonProperty = {
  type?: string | string[];
  const?: unknown;
  default?: unknown;
  properties?: Record<string, JsonProperty>;
  enum?: unknown[];
  "x-plugmatica-presets"?: unknown;
  "x-plugmatica-ui"?: string;
};

function propertyKind(property: JsonProperty): string | undefined {
  const types = Array.isArray(property.type) ? property.type : [property.type];
  return (
    types.find((type) => type && type !== "null") ??
    (property.properties ? "object" : undefined)
  );
}

/**
 * Optional provider-owned dependent defaults for an enum field. The schema
 * extension is a map from enum value -> sibling field values. It is deliberately
 * limited to declared, non-constant, non-hidden configuration properties;
 * neither secrets nor arbitrary paths can be changed by a preset.
 *
 * Example: dataCenter: { enum: ["us", "eu"],
 *   "x-plugmatica-presets": { eu: { resourceOrigin: "https://mail.eu.example.invalid" } } }
 *
 * This is an authoring convenience, not a trust boundary: the host and owning
 * plugin still validate the saved Connection and authorise outbound requests.
 */
function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function safeFieldName(key: string): boolean {
  return key !== "__proto__" && key !== "prototype" && key !== "constructor";
}

function compatiblePresetValue(
  property: JsonProperty,
  value: unknown,
): boolean {
  const declaredTypes = Array.isArray(property.type)
    ? property.type
    : [property.type];
  if (declaredTypes.some((type) => type != null)) {
    const valid = declaredTypes.some((type) => {
      switch (type) {
        case "string":
          return typeof value === "string";
        case "integer":
          return typeof value === "number" && Number.isSafeInteger(value);
        case "number":
          return typeof value === "number" && Number.isFinite(value);
        case "boolean":
          return typeof value === "boolean";
        case "array":
          return Array.isArray(value);
        case "object":
          return record(value) !== null;
        case "null":
          return value === null;
        default:
          return false;
      }
    });
    if (!valid) return false;
  }
  return (
    !property.enum || property.enum.some((option) => Object.is(option, value))
  );
}

export function connectionConfigHasPreset(
  schema: Record<string, unknown>,
  field: string,
): boolean {
  if (!safeFieldName(field)) return false;
  const properties = record(schema.properties);
  const controlling =
    properties &&
    Object.prototype.hasOwnProperty.call(properties, field) &&
    record(properties[field]);
  return Boolean(
    controlling &&
    Array.isArray(controlling.enum) &&
    record(controlling["x-plugmatica-presets"]),
  );
}

export function applyConnectionConfigPreset(
  schema: Record<string, unknown>,
  config: Record<string, unknown>,
  field: string,
  selected: unknown,
): Record<string, unknown> {
  const result = { ...config };
  if (!safeFieldName(field)) return result;
  result[field] = selected;
  const properties = record(schema.properties);
  const controlling = properties && record(properties[field]);
  const presets = controlling && record(controlling["x-plugmatica-presets"]);
  if (
    !properties ||
    !controlling ||
    !presets ||
    !Array.isArray(controlling.enum) ||
    !controlling.enum.some((value) => value === selected) ||
    (typeof selected !== "string" &&
      typeof selected !== "number" &&
      typeof selected !== "boolean")
  ) {
    return result;
  }
  const chosen = Object.prototype.hasOwnProperty.call(presets, String(selected))
    ? record(presets[String(selected)])
    : null;
  if (!chosen) return result;
  for (const [key, presetValue] of Object.entries(chosen)) {
    if (
      !safeFieldName(key) ||
      key === field ||
      !Object.prototype.hasOwnProperty.call(properties, key)
    )
      continue;
    const target = record(properties[key]) as JsonProperty | null;
    if (
      !target ||
      Object.prototype.hasOwnProperty.call(target, "const") ||
      target["x-plugmatica-ui"] === "hidden" ||
      !compatiblePresetValue(target, presetValue)
    )
      continue;
    result[key] = structuredClone(presetValue);
  }
  return result;
}

/** One default-value implementation for the Settings page and contextual picker. */
export function defaultConnectionConfig(
  schema: Record<string, unknown>,
): Record<string, unknown> {
  let result: Record<string, unknown> = {};
  const properties = (schema as JsonProperty).properties ?? {};
  for (const [key, property] of Object.entries(properties)) {
    if (!safeFieldName(key) || !record(property)) continue;
    if (Object.prototype.hasOwnProperty.call(property, "const")) {
      result[key] = structuredClone(property.const);
    } else if (Object.prototype.hasOwnProperty.call(property, "default")) {
      result[key] = structuredClone(property.default);
    } else if (propertyKind(property) === "object") {
      const nested = defaultConnectionConfig(property);
      if (Object.keys(nested).length) result[key] = nested;
    }
  }
  // A newly created Connection must start with the provider's selected
  // (default) preset, even if an endpoint default was authored separately.
  for (const key of Object.keys(properties)) {
    if (
      Object.prototype.hasOwnProperty.call(result, key) &&
      connectionConfigHasPreset(schema, key)
    ) {
      result = applyConnectionConfigPreset(schema, result, key, result[key]);
    }
  }
  return result;
}

export function createConnectionDraft(
  type: ConnectionType | null,
): ConnectionEditorDraft {
  return {
    resourceType: type?.key ?? "",
    profileKey: "",
    config: type ? defaultConnectionConfig(type.configSchema) : {},
    secretValues: {},
    enabled: true,
  };
}

export function editConnectionDraft(
  profile: ConnectionProfile,
): ConnectionEditorDraft {
  return {
    resourceType: profile.resourceType,
    profileKey: profile.profileKey,
    config: structuredClone(profile.config),
    // Only profile.secretMetadata is returned by the server: never fabricate values.
    secretValues: {},
    enabled: profile.enabled,
  };
}

export function connectionAuthoringTypes(
  types: readonly ConnectionType[],
  {
    compatibleTypes = [],
    compatibleCapabilities = [],
  }: ConnectionPickerCompatibility = {},
): ConnectionType[] {
  const counts = new Map<string, number>();
  for (const type of types)
    counts.set(type.key, (counts.get(type.key) ?? 0) + 1);
  // Never let an ambiguous provider identity drive a credential editor.
  return types.filter(
    (type) =>
      counts.get(type.key) === 1 &&
      (!compatibleTypes.length || compatibleTypes.includes(type.key)) &&
      compatibleCapabilities.every((capability) =>
        type.capabilities.includes(capability),
      ),
  );
}

/** Optional host:port UX for any descriptor with host + port fields; no transport/plugin special cases. */
export function splitConnectionHostPort(
  value: string,
): { host: string; port: number } | null {
  const trimmed = value.trim();
  const bracketed = trimmed.match(/^\[([^\]]+)]:(\d{1,5})$/);
  const simple = trimmed.match(/^([^:]+):(\d{1,5})$/);
  const parts = bracketed ?? simple;
  if (!parts || !parts[1].trim()) return null;
  const port = Number(parts[2]);
  return port >= 1 && port <= 65535 ? { host: parts[1].trim(), port } : null;
}

/** Required secret-schema keys absent from both the host's metadata and this transient draft.
 * Do not accept placeholders as proof a secret has been configured. */
export function missingRequiredConnectionSecrets(
  schema: Record<string, unknown> | null | undefined,
  storedKeys: Iterable<string>,
  values: Readonly<Record<string, string>>,
): string[] {
  const required = schema?.required;
  if (!Array.isArray(required)) return [];
  const stored = new Set(storedKeys);
  return required.filter(
    (key): key is string =>
      typeof key === "string" && !stored.has(key) && !values[key]?.length,
  );
}

/** A write-only, host-authorised save operation shared by Settings and the picker. */
export async function saveConnectionDraft(
  api: Pick<
    PluginManagedResourceApi,
    "upsertConnection" | "setConnectionSecret"
  >,
  draft: ConnectionEditorDraft,
): Promise<ConnectionProfile> {
  const resourceType = draft.resourceType.trim();
  const separator = resourceType.indexOf(":");
  if (
    separator <= 0 ||
    separator === resourceType.length - 1 ||
    !draft.profileKey.trim()
  ) {
    throw new Error("Connection name and type are required.");
  }
  const ownerPlugin = resourceType.slice(0, separator);
  let saved = await api.upsertConnection({
    ownerPlugin,
    profileKey: draft.profileKey.trim(),
    resourceType,
    config: draft.config,
    enabled: draft.enabled,
  });
  for (const [key, value] of Object.entries(draft.secretValues)) {
    if (value.length)
      saved = await api.setConnectionSecret(saved.pid, key, value);
  }
  return saved;
}
