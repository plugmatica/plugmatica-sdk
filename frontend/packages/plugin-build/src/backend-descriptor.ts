import fs from "node:fs";
import path from "node:path";

/**
 * Physical metadata columns owned by Plugmatica's relational managed-entity
 * store. Plugin entity and augmentation fields must never normalize onto one
 * of these names.
 */
export const RESERVED_MANAGED_ENTITY_COLUMNS = [
  "scope_kind",
  "scope_key",
  "pid",
  "revision",
  "schema_version",
  "created_by",
  "updated_by",
] as const;

const reservedManagedEntityColumns = new Set<string>(
  RESERVED_MANAGED_ENTITY_COLUMNS,
);

/**
 * Describes one build-time backend descriptor validation issue.
 */
export type BackendDescriptorIssue = {
  /**
   * Stable diagnostic code.
   */
  code: "reserved_managed_entity_field";
  /**
   * Entity/descriptor location associated with the issue.
   */
  location: string;
  /**
   * Plugin field associated with the issue.
   */
  field: string;
  /**
   * One-based source column when available.
   */
  column: string;
  /**
   * Author-facing diagnostic message.
   */
  message: string;
};

/**
 * Error thrown when a backend descriptor fails Plugmatica build-time validation.
 */
export class BackendDescriptorValidationError extends Error {
  /**
   * Validation or audit issues.
   */
  readonly issues: readonly BackendDescriptorIssue[];

  constructor(issues: readonly BackendDescriptorIssue[]) {
    super(issues.map((issue) => issue.message).join("\n"));
    this.name = "BackendDescriptorValidationError";
    this.issues = issues;
  }
}

/**
 * Validate the managed-storage-sensitive portion of a compiled backend
 * descriptor. The Rust `plugin-describe` tool remains the authoritative
 * backend descriptor gate; this validator lets JS build/publish pipelines fail
 * before packaging when they already have descriptor.json available.
 *
 * @param descriptor - Backend descriptor value to validate.
 * @returns Validation issues; empty when the descriptor is valid.
 */
export function validateBackendDescriptor(
  descriptor: unknown,
): BackendDescriptorIssue[] {
  if (!isRecord(descriptor)) {
    throw new Error("backend descriptor must be a JSON object");
  }

  const issues: BackendDescriptorIssue[] = [];
  collectFieldIssues(descriptor.entities, "entities", issues);
  collectFieldIssues(
    descriptor.entityAugmentations,
    "entityAugmentations",
    issues,
  );
  return issues;
}

/**
 * Assert that a backend descriptor satisfies Plugmatica build-time validation rules.
 *
 * @param descriptor - Backend descriptor value to validate.
 */
export function assertValidBackendDescriptor(descriptor: unknown): void {
  const issues = validateBackendDescriptor(descriptor);
  if (issues.length > 0) {
    throw new BackendDescriptorValidationError(issues);
  }
}

/**
 * Read and validate a backend descriptor JSON file.
 *
 * @param descriptorPath - Path to the backend descriptor JSON file.
 * @returns Validation issues read from the descriptor file; empty when valid.
 */
export function validateBackendDescriptorFile(
  descriptorPath: string,
): BackendDescriptorIssue[] {
  const resolved = path.resolve(descriptorPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`backend descriptor does not exist: ${resolved}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(resolved, "utf8"));
  } catch (error) {
    throw new Error(
      `backend descriptor ${resolved} is not valid JSON: ${errorMessage(error)}`,
    );
  }

  return validateBackendDescriptor(parsed);
}

/**
 * Assert that a backend descriptor JSON file satisfies Plugmatica build-time validation rules.
 *
 * @param descriptorPath - Path to the backend descriptor JSON file.
 */
export function assertValidBackendDescriptorFile(descriptorPath: string): void {
  const issues = validateBackendDescriptorFile(descriptorPath);
  if (issues.length > 0) {
    throw new BackendDescriptorValidationError(issues);
  }
}

/**
 * Normalize a field or entity name to the managed-storage identifier form used by the host.
 *
 * @param value - Unknown or string value to normalize or parse.
 * @returns Normalized managed-storage identifier.
 */
export function managedStorageIdentifier(value: string): string {
  const chars = Array.from(value.trim());
  let output = "";
  let previousWasSeparator = true;

  for (let index = 0; index < chars.length; index += 1) {
    const character = chars[index] ?? "";
    if (/[A-Za-z0-9]/.test(character)) {
      const previous = index > 0 ? chars[index - 1] : undefined;
      const next = chars[index + 1];
      const camelBoundary =
        /[A-Z]/.test(character) &&
        (Boolean(previous && /[a-z0-9]/.test(previous)) ||
          Boolean(
            previous && /[A-Z]/.test(previous) && next && /[a-z]/.test(next),
          ));

      if (camelBoundary && !previousWasSeparator && output.length > 0) {
        output += "_";
      }

      output += character.toLowerCase();
      previousWasSeparator = false;
      continue;
    }

    if (!previousWasSeparator && output.length > 0) {
      output += "_";
      previousWasSeparator = true;
    }
  }

  return output.replace(/_+$/u, "");
}

/**
 * Resolve whether a plugin field maps to a host-reserved managed-storage column.
 *
 * @param fieldName - Plugin field name to check.
 * @returns Reserved host column name, or undefined when the field is allowed.
 */
export function reservedManagedColumnForField(
  fieldName: string,
): string | undefined {
  const normalized = managedStorageIdentifier(fieldName);
  return reservedManagedEntityColumns.has(normalized) ? normalized : undefined;
}

function collectFieldIssues(
  value: unknown,
  collectionName: "entities" | "entityAugmentations",
  issues: BackendDescriptorIssue[],
): void {
  if (value == null) return;
  if (!Array.isArray(value)) {
    throw new Error(`backend descriptor ${collectionName} must be an array`);
  }

  value.forEach((entry, entryIndex) => {
    if (!isRecord(entry)) return;
    const ownerKey =
      typeof entry.key === "string" ? entry.key.trim() : "<unknown>";
    if (!Array.isArray(entry.fields)) return;

    entry.fields.forEach((field, fieldIndex) => {
      if (!isRecord(field) || typeof field.name !== "string") return;
      const fieldName = field.name.trim();
      if (!fieldName) return;
      const column = reservedManagedColumnForField(fieldName);
      if (!column) return;

      const location = `${collectionName}[${entryIndex}].fields[${fieldIndex}].name`;
      const ownerLabel =
        collectionName === "entities"
          ? "backend entity"
          : "backend entity augmentation";
      issues.push({
        code: "reserved_managed_entity_field",
        location,
        field: fieldName,
        column,
        message:
          `${ownerLabel} '${ownerKey}' field '${fieldName}' maps to reserved host ` +
          `managed-storage column '${column}'; choose a plugin-owned field name (${location}).`,
      });
    });
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
