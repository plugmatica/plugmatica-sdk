import {
  createCurrentExtensionContract,
  isStandardExtensionContractId,
  isStandardExtensionSurface,
  standardExtensionSurfaces,
  standardSurfaceContractRequirement,
  validateStandardSurfaceDefinition,
  type CurrentExtensionContract,
  type PluginExtensionContribution,
  type PluginExtensionSurface,
  type StandardExtensionSurfaceName,
} from "@plugmatica/core-sdk";

import type { PluginCompilerResult } from "./compiler";
import type { PluginManifestLike } from "./types";

/**
 * Materialises the complete frontend manifest from the intentionally concise
 * source manifest plus compiler IR. This is the single ownership boundary used
 * by packaging and compatibility snapshots.
 *
 * @param sourceManifest - Authored plugin source manifest.
 * @param compilerResult - Compiler result.
 * @returns Generated manifest projection with compiler-owned frontend metadata.
 */
export function materializeGeneratedFrontendManifest<
  T extends PluginManifestLike,
>(
  sourceManifest: T,
  compilerResult: Pick<PluginCompilerResult, "surfaces" | "contributions">,
): T {
  validateSourceManifestOwnership(sourceManifest);
  const merged = mergeGeneratedContributions(
    mergeGeneratedSurfaces(sourceManifest, compilerResult.surfaces),
    compilerResult.contributions,
  );
  const frontend = merged.frontend;
  if (!frontend) return merged;

  return {
    ...merged,
    frontend: {
      ...frontend,
      extensionSurfaces: frontend.extensionSurfaces ?? [],
      extensionEvents: frontend.extensionEvents ?? [],
      extensionProviders: frontend.extensionProviders ?? [],
      extensions: frontend.extensions ?? [],
    },
  } as T;
}

/**
 * Source manifests may describe custom/advanced protocol surfaces, but standard
 * semantic UI-kit surfaces are compiler-owned. Keeping one authority prevents
 * manifest.source.json from becoming a second handwritten React model.
 *
 * @param manifest - Plugin manifest projection to inspect or validate.
 */
export function validateSourceManifestOwnership(
  manifest: PluginManifestLike,
): void {
  for (const surface of manifest.frontend?.extensionSurfaces ?? []) {
    if (
      surface.surface !== "custom" &&
      isStandardExtensionSurface(surface.surface)
    ) {
      throw new Error(
        `Plugmatica already owns the compiler-owned standard '${surface.surface}' contract; '${surface.key}' should not copy it into manifest.source.json. ` +
          "Remove the manual surface and declare the normal semantic UI-kit component in React. " +
          "Use surface 'custom' only for a genuinely non-standard protocol.",
      );
    }
  }
}

/**
 * Merge compiler-generated extension surfaces into a manifest projection without duplicating identities.
 *
 * @param manifest - Plugin manifest projection to inspect or validate.
 * @param generated - Compiler-generated contract records to merge.
 * @returns Manifest projection with generated surfaces merged.
 */
export function mergeGeneratedSurfaces<T extends PluginManifestLike>(
  manifest: T,
  generated: PluginExtensionSurface[],
): T {
  const normalized = normalizeStandardSurfaceContracts(manifest);
  const frontend = normalized.frontend;
  if (!frontend) {
    if (generated.length > 0) {
      throw new Error(
        "Generated frontend surfaces require a frontend manifest block.",
      );
    }
    return normalized;
  }

  const manual = frontend.extensionSurfaces ?? [];
  const identities = new Set(generated.map(identity));
  for (const surface of manual) {
    if (identities.has(identity(surface))) {
      throw new Error(
        `Manual extension surface '${identity(surface)}' duplicates a generated UI-kit surface. Remove the manual declaration.`,
      );
    }
  }

  return {
    ...normalized,
    frontend: {
      ...frontend,
      extensionSurfaces: [...manual, ...generated],
    },
  } as T;
}

/**
 * Merge compiler-generated extension contributions into a manifest projection without duplicating identities.
 *
 * @param manifest - Plugin manifest projection to inspect or validate.
 * @param generated - Compiler-generated contract records to merge.
 * @returns Manifest projection with generated contributions merged.
 */
export function mergeGeneratedContributions<T extends PluginManifestLike>(
  manifest: T,
  generated: readonly PluginExtensionContribution[],
): T {
  if (generated.length === 0) return manifest;
  const frontend = manifest.frontend;
  if (!frontend) {
    throw new Error(
      "Generated frontend contributions require a frontend manifest block.",
    );
  }

  const manual = frontend.extensions ?? [];
  const identities = new Set(manual.map((extension) => extension.key));
  for (const extension of generated) {
    if (identities.has(extension.key)) {
      throw new Error(
        `Generated contribution '${extension.key}' duplicates a manual frontend.extensions declaration. ` +
          "Keep the target definition in source or the raw manifest declaration, not both.",
      );
    }
    identities.add(extension.key);
  }

  return normalizeStandardSurfaceContracts({
    ...manifest,
    frontend: {
      ...frontend,
      extensions: [...manual, ...generated],
    },
  } as T);
}

/**
 * Enforce the standard surface vocabulary while preserving `custom` as the
 * explicit escape hatch. This operates only on manifest protocol metadata; it
 * never participates in public instance-key derivation.
 *
 * Standard UI/operation contributions may omit `contract` in source. The build
 * output receives the canonical requirement automatically so authors targeting
 * Tabs/Form/Table/etc. do not have to copy Plugmatica protocol ids by hand.
 *
 * @param manifest - Plugin manifest projection to inspect or validate.
 * @returns Manifest projection using current standard surface contracts.
 */
export function normalizeStandardSurfaceContracts<T extends PluginManifestLike>(
  manifest: T,
): T {
  const frontend = manifest.frontend;
  if (!frontend) return manifest;

  const extensionSurfaces = (frontend.extensionSurfaces ?? []).map(
    (surface) => {
      validateManualSurface(surface);
      return surface;
    },
  );

  const rawExtensions = Array.isArray(frontend.extensions)
    ? frontend.extensions
    : undefined;
  const extensions = rawExtensions?.map((extension, index) =>
    normalizeContribution(extension, index),
  );

  return {
    ...manifest,
    frontend: {
      ...frontend,
      extensionSurfaces,
      ...(extensions ? { extensions } : {}),
    },
  } as T;
}

/**
 * Builds the ABI-only Current Extension Contract from the current manifest.
 * Historical baselines are deliberately not accepted here; they belong to the
 * compatibility layer and cannot influence current identity generation.
 *
 * @param manifest - Plugin manifest projection to inspect or validate.
 * @returns Current normalized extension contract represented by the manifest.
 */
export function currentExtensionContractFromManifest(
  manifest: PluginManifestLike,
): CurrentExtensionContract {
  const frontend = manifest.frontend;
  return createCurrentExtensionContract({
    surfaces: frontend?.extensionSurfaces ?? [],
    events: frontend?.extensionEvents ?? [],
    providers: frontend?.extensionProviders ?? [],
  });
}

function validateManualSurface(surface: PluginExtensionSurface): void {
  if (surface.surface === "custom") {
    if (isStandardExtensionContractId(surface.contract.id)) {
      throw new Error(
        `Custom surface '${surface.key}' uses reserved standard contract id '${surface.contract.id}'. ` +
          `Use the matching standard surface family or choose a genuinely custom contract id.`,
      );
    }
    const copiedStandard = findCopiedStandardContract(surface);
    if (copiedStandard) {
      throw new Error(
        `Custom surface '${surface.key}' duplicates the points/operations of Plugmatica's standard '${copiedStandard}' contract. ` +
          `Use the semantic ${standardExtensionSurfaces[copiedStandard].component} component instead of publishing a manual copy. ` +
          "Custom contracts are only for genuinely non-standard behaviour.",
      );
    }
    return;
  }

  if (!isStandardExtensionSurface(surface.surface)) {
    throw new Error(
      `Surface '${surface.key}' uses unknown standard surface family '${surface.surface}'.`,
    );
  }

  const issues = validateStandardSurfaceDefinition(surface);
  if (issues.length > 0) {
    throw new Error(
      `Manual standard surface '${surface.surface}:${surface.key}' does not match the canonical Plugmatica contract:\n` +
        issues.map((issue) => `- ${issue.message}`).join("\n"),
    );
  }
}

function normalizeContribution(value: unknown, index: number): unknown {
  if (!isRecord(value)) return value;
  if (value.kind !== "ui" && value.kind !== "operation_hook") return value;
  if (!isRecord(value.target)) return value;

  const surfaceValue = value.target.surface;
  if (typeof surfaceValue !== "string" || surfaceValue === "custom")
    return value;
  if (!isStandardExtensionSurface(surfaceValue)) return value;

  const standard = standardExtensionSurfaces[surfaceValue];
  if (value.kind === "ui") {
    const point = value.target.point;
    if (
      typeof point !== "string" ||
      !standard.points.some((candidate) => candidate.key === point)
    ) {
      throw new Error(
        `frontend.extensions[${index}] targets unknown point '${String(point)}' on standard surface ` +
          `'${surfaceValue}'. Supported points: ${standard.points.map((item) => item.key).join(", ")}.`,
      );
    }
  } else {
    const operation = value.target.operation;
    if (
      typeof operation !== "string" ||
      !standard.operations.some((candidate) => candidate === operation)
    ) {
      throw new Error(
        `frontend.extensions[${index}] targets unknown operation '${String(operation)}' on standard surface ` +
          `'${surfaceValue}'. Supported operations: ${standard.operations.join(", ") || "(none)"}.`,
      );
    }
  }

  const canonicalRequirement = standardSurfaceContractRequirement(
    surfaceValue as StandardExtensionSurfaceName,
  );
  const contract = value.contract;
  if (contract === undefined || contract === null) {
    return { ...value, contract: canonicalRequirement };
  }
  if (!isRecord(contract)) {
    throw new Error(
      `frontend.extensions[${index}].contract must be an object.`,
    );
  }
  if (contract.id !== canonicalRequirement.id) {
    throw new Error(
      `frontend.extensions[${index}] targets standard surface '${surfaceValue}' but declares contract ` +
        `'${String(contract.id)}'. Standard '${surfaceValue}' targets must use '${canonicalRequirement.id}'.`,
    );
  }
  if (typeof contract.version !== "string" || !contract.version.trim()) {
    throw new Error(
      `frontend.extensions[${index}].contract.version must be a non-empty compatibility range.`,
    );
  }

  return value;
}

function findCopiedStandardContract(
  surface: PluginExtensionSurface,
): StandardExtensionSurfaceName | null {
  const candidatePoints = surface.points
    .map((point) => `${point.key}:${point.multiple ? "many" : "one"}`)
    .sort();
  const candidateOperations = [...surface.operations].sort();

  for (const [name, standard] of Object.entries(standardExtensionSurfaces)) {
    const standardPoints = standard.points
      .map((point) => `${point.key}:${point.multiple ? "many" : "one"}`)
      .sort();
    const standardOperations = [...standard.operations].sort();
    if (
      candidatePoints.length === standardPoints.length &&
      candidateOperations.length === standardOperations.length &&
      candidatePoints.every(
        (value, index) => value === standardPoints[index],
      ) &&
      candidateOperations.every(
        (value, index) => value === standardOperations[index],
      )
    ) {
      return name as StandardExtensionSurfaceName;
    }
  }
  return null;
}

function identity(surface: PluginExtensionSurface): string {
  return `${surface.surface}:${surface.key}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
