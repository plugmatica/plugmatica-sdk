import {
  EXTENSION_TARGET_PACKAGE_SUBPATH,
  EXTENSION_TARGET_REFERENCE_VERSION,
  compatibleExtensionContractRequirement,
  isStandardExtensionSurface,
  type CurrentExtensionContract,
  type ExtensionTargetReference,
  type ExtensionTargetToken,
  type PluginKey,
} from "@plugmatica/core-sdk";
import fs from "node:fs";
import path from "node:path";

/**
 * Inputs used to generate typed extension-target modules for a plugin contract.
 */
export type GenerateExtensionTargetsOptions = {
  /**
   * Plugin key.
   */
  pluginKey: PluginKey;
  /**
   * Plugin version when available.
   */
  pluginVersion: string;
  /**
   * Normalized current extension contract.
   */
  contract: CurrentExtensionContract;
  /** Optional output directory. When omitted, generation stays in-memory. */
  outputDir?: string;
  /** Plugin package root, used to emit a mergeable package-export fragment. */
  packageRoot?: string;
};

/**
 * Generated typed extension-target module, declarations, docs, and optional package export metadata.
 */
export type GeneratedExtensionTargetArtifacts = {
  /**
   * Generated localization or extension namespace.
   */
  namespace: string;
  /**
   * Generated extension target reference.
   */
  reference: ExtensionTargetReference;
  /**
   * Generated source module path.
   */
  sourceModule: string;
  /**
   * Generated target module source.
   */
  moduleSource: string;
  /**
   * Generated TypeScript declaration source.
   */
  declarationSource: string;
  /**
   * Generated Markdown documentation.
   */
  documentation: string;
  /**
   * Optional package export entry for generated targets.
   */
  packageExport?: {
    subpath: typeof EXTENSION_TARGET_PACKAGE_SUBPATH;
    value: {
      types: string;
      import: string;
      default: string;
    };
  };
  /**
   * Generated or written files associated with the result.
   */
  files?: {
    source: string;
    module: string;
    declarations: string;
    reference: string;
    documentation: string;
    packageExport?: string;
  };
};

type NamespaceNode = {
  children: Map<string, NamespaceNode>;
  leaf?: ExtensionTargetToken;
};

/**
 * Generate typed extension-target source, declarations, documentation, and optional package files.
 *
 * @param options - Options controlling the operation.
 * @returns Generated target source/declarations/docs and written file metadata.
 */
export function generateExtensionTargets(
  options: GenerateExtensionTargetsOptions,
): GeneratedExtensionTargetArtifacts {
  const pluginKey = requireText(options.pluginKey, "pluginKey");
  const pluginVersion = requireText(options.pluginVersion, "pluginVersion");
  const namespace = extensionNamespaceName(pluginKey);
  const reference = createExtensionTargetReference({
    pluginKey,
    pluginVersion,
    contract: options.contract,
  });
  const tree = buildNamespaceTree(reference, namespace);
  const sourceModule = renderJavaScriptNamespace(namespace, tree, true);
  const moduleSource = renderJavaScriptNamespace(namespace, tree, false);
  const declarationSource = renderDeclarationModule(namespace, tree);
  const documentation = renderTargetDocumentation(namespace, reference);

  const result: GeneratedExtensionTargetArtifacts = {
    namespace,
    reference,
    sourceModule,
    moduleSource,
    declarationSource,
    documentation,
  };

  if (options.outputDir) {
    const outputDir = path.resolve(options.outputDir);
    fs.mkdirSync(outputDir, { recursive: true });
    const packageExport = options.packageRoot
      ? createPackageExport(path.resolve(options.packageRoot), outputDir)
      : undefined;
    const files: GeneratedExtensionTargetArtifacts["files"] = {
      source: path.join(outputDir, "index.ts"),
      module: path.join(outputDir, "index.mjs"),
      declarations: path.join(outputDir, "index.d.ts"),
      reference: path.join(outputDir, "reference.json"),
      documentation: path.join(outputDir, "README.md"),
      ...(packageExport
        ? { packageExport: path.join(outputDir, "package-export.json") }
        : {}),
    };
    fs.writeFileSync(files.source, sourceModule);
    fs.writeFileSync(files.module, moduleSource);
    fs.writeFileSync(files.declarations, declarationSource);
    fs.writeFileSync(
      files.reference,
      `${JSON.stringify(reference, null, 2)}\n`,
    );
    fs.writeFileSync(files.documentation, documentation);
    if (packageExport && files.packageExport) {
      fs.writeFileSync(
        files.packageExport,
        `${JSON.stringify(packageExport, null, 2)}\n`,
      );
      result.packageExport = packageExport;
    }
    result.files = files;
  }

  return result;
}

function createPackageExport(
  packageRoot: string,
  outputDir: string,
): NonNullable<GeneratedExtensionTargetArtifacts["packageExport"]> | undefined {
  const relative = path
    .relative(packageRoot, outputDir)
    .split(path.sep)
    .join("/");
  if (
    !relative ||
    relative === "." ||
    relative.startsWith("../") ||
    path.isAbsolute(relative)
  ) {
    // External staging directories are valid, but cannot be expressed as a
    // package-root-relative export fragment. The target artifacts themselves
    // are still emitted normally.
    return undefined;
  }
  const prefix = `./${relative}`;
  return {
    subpath: EXTENSION_TARGET_PACKAGE_SUBPATH,
    value: {
      types: `${prefix}/index.d.ts`,
      import: `${prefix}/index.mjs`,
      default: `${prefix}/index.mjs`,
    },
  };
}

/**
 * Create the serializable target-reference model for a plugin extension contract.
 *
 * @param input - Input used to create an extension target reference.
 * @returns Serializable extension target reference.
 */
export function createExtensionTargetReference(input: {
  pluginKey: PluginKey;
  pluginVersion: string;
  contract: CurrentExtensionContract;
}): ExtensionTargetReference {
  const ui: ExtensionTargetReference["targets"]["ui"] = input.contract.surfaces
    .flatMap((surface) =>
      surface.points.map((point) => ({
        __pmTarget: "ui" as const,
        plugin: input.pluginKey,
        pluginVersion: input.pluginVersion,
        surface: surface.surface,
        key: surface.key,
        point: point.key,
        ...(point.ownerAnchors && point.ownerAnchors.length > 0
          ? { ownerAnchors: [...point.ownerAnchors] }
          : {}),
        ...(point.ownerAnchorsComplete ? { ownerAnchorsComplete: true } : {}),
        contract: compatibleExtensionContractRequirement(
          surface.contract,
          surface.surface,
        ),
      })),
    )
    .sort(compareTargetTokens);

  const operations: ExtensionTargetReference["targets"]["operations"] =
    input.contract.surfaces
      .flatMap((surface) =>
        surface.operations.map((operation) => ({
          __pmTarget: "operation" as const,
          plugin: input.pluginKey,
          pluginVersion: input.pluginVersion,
          surface: surface.surface,
          key: surface.key,
          operation,
          contract: compatibleExtensionContractRequirement(
            surface.contract,
            surface.surface,
          ),
        })),
      )
      .sort(compareTargetTokens);

  const events: ExtensionTargetReference["targets"]["events"] =
    input.contract.events
      .map((event) => ({
        __pmTarget: "event" as const,
        plugin: input.pluginKey,
        pluginVersion: input.pluginVersion,
        event: event.key,
        contract: compatibleExtensionContractRequirement(event.contract),
      }))
      .sort(compareTargetTokens);

  const providers: ExtensionTargetReference["targets"]["providers"] =
    input.contract.providers
      .map((provider) => ({
        __pmTarget: "provider" as const,
        plugin: input.pluginKey,
        pluginVersion: input.pluginVersion,
        provider: provider.key,
        contract: compatibleExtensionContractRequirement(provider.contract),
      }))
      .sort(compareTargetTokens);

  return {
    formatVersion: EXTENSION_TARGET_REFERENCE_VERSION,
    plugin: { key: input.pluginKey, version: input.pluginVersion },
    generatedFrom: "current-extension-contract",
    packageSubpath: EXTENSION_TARGET_PACKAGE_SUBPATH,
    targets: { ui, operations, events, providers },
  };
}

/**
 * Derive the stable generated extension namespace identifier for a plugin key.
 *
 * @param pluginKey - Plugin key used for local i18n namespacing.
 * @returns Stable generated TypeScript namespace name.
 */
export function extensionNamespaceName(pluginKey: string): string {
  const semantic = pluginKey.split(".").filter(Boolean).at(-1) ?? pluginKey;
  return safeIdentifier(semantic, "extension namespace");
}

function buildNamespaceTree(
  reference: ExtensionTargetReference,
  namespace: string,
): NamespaceNode {
  const root = node();
  // The generated module, declaration, and documentation all resolve target
  // paths through the same canonical projection.
  for (const target of allTargets(reference)) {
    const { owner, family, member } = targetPathParts(target);
    addLeaf(root, [...owner, family, ...member], target);
  }

  // Force full identifier validation while building so generated TS never
  // silently renames ambiguous paths.
  validateIdentifiers(root, namespace);
  return root;
}

function allTargets(
  reference: ExtensionTargetReference,
): ExtensionTargetToken[] {
  return [
    ...reference.targets.ui,
    ...reference.targets.operations,
    ...reference.targets.events,
    ...reference.targets.providers,
  ];
}

/** Keep namespace family segments separate from user-supplied semantic segments. */
function targetPathParts(target: ExtensionTargetToken): {
  owner: string[];
  family: "$points" | "$operations" | "$events" | "$providers";
  member: string[];
} {
  if (target.resolution === "capability")
    throw new Error(
      "Capability selectors are consumer-authored and do not have provider package access paths.",
    );
  const semanticRoot = target.plugin.split(".").filter(Boolean).at(-1) ?? "";
  if (target.__pmTarget === "ui" || target.__pmTarget === "operation") {
    return {
      owner: stripSemanticRoot(target.key.split("."), semanticRoot),
      family: target.__pmTarget === "ui" ? "$points" : "$operations",
      member: (target.__pmTarget === "ui"
        ? target.point
        : target.operation
      ).split("."),
    };
  }
  return {
    owner: [],
    family: target.__pmTarget === "event" ? "$events" : "$providers",
    member: stripSemanticRoot(
      (target.__pmTarget === "event" ? target.event : target.provider).split(
        ".",
      ),
      semanticRoot,
    ),
  };
}

function node(): NamespaceNode {
  return { children: new Map() };
}

function addLeaf(
  root: NamespaceNode,
  rawPath: string[],
  target: ExtensionTargetToken,
): void {
  if (rawPath.length === 0) {
    throw new Error(
      `Cannot generate target path for ${target.__pmTarget} target.`,
    );
  }
  let current = root;
  for (const segment of rawPath) {
    const property = segment.startsWith("$")
      ? segment
      : safeIdentifier(segment, "target path");
    if (current.leaf && tokenPropertyNames(current.leaf).has(property)) {
      throw new Error(
        `Typed target namespace collision: '${property}' conflicts with target metadata on ` +
          `'${targetIdentity(current.leaf)}'.`,
      );
    }
    let child = current.children.get(property);
    if (!child) {
      child = node();
      current.children.set(property, child);
    }
    current = child;
  }
  if (current.leaf) {
    throw new Error(
      `Typed target namespace collision while generating '${targetIdentity(target)}'. ` +
        "Rename the conflicting semantic public key/point; Plugmatica will not invent hashed target names.",
    );
  }
  const reserved = tokenPropertyNames(target);
  const conflictingChild = [...current.children.keys()].find((key) =>
    reserved.has(key),
  );
  if (conflictingChild) {
    throw new Error(
      `Typed target namespace collision: existing child '${conflictingChild}' conflicts with target metadata on ` +
        `'${targetIdentity(target)}'.`,
    );
  }
  current.leaf = target;
}

function tokenPropertyNames(target: ExtensionTargetToken): ReadonlySet<string> {
  const names = new Set([
    "__pmTarget",
    "plugin",
    "pluginVersion",
    "resolution",
    "required",
    "contract",
  ]);
  if (target.__pmTarget === "ui") {
    names.add("surface");
    names.add("key");
    names.add("point");
    names.add("ownerAnchors");
    names.add("ownerAnchorsComplete");
    names.add("__contribution");
  } else if (target.__pmTarget === "operation") {
    names.add("surface");
    names.add("key");
    names.add("operation");
  } else if (target.__pmTarget === "event") {
    names.add("event");
  } else {
    names.add("provider");
  }
  return names;
}

function validateIdentifiers(root: NamespaceNode, namespace: string): void {
  safeIdentifier(namespace, "extension namespace");
  const walk = (current: NamespaceNode) => {
    const seen = new Map<string, string>();
    for (const [property, child] of current.children) {
      const canonical = property.toLowerCase();
      const prior = seen.get(canonical);
      if (prior && prior !== property) {
        throw new Error(
          `Typed target namespace collision between '${prior}' and '${property}'.`,
        );
      }
      seen.set(canonical, property);
      walk(child);
    }
  };
  walk(root);
}

/** Emit the same target namespace as TS author source or as runtime ESM. */
function renderJavaScriptNamespace(
  namespace: string,
  root: NamespaceNode,
  asConst: boolean,
): string {
  return (
    "// Generated by @plugmatica/plugin-build from the Current Extension Contract.\n" +
    "// Do not edit: regenerate from plugin source.\n" +
    `export const ${namespace} = ${renderNamespaceNode(root, 0, "runtime")}${asConst ? " as const" : ""};\n`
  );
}

type NamespaceRenderMode = "runtime" | "declaration";

/** One sorted namespace traversal, with distinct runtime and literal-type emitters. */
function renderNamespaceNode(
  current: NamespaceNode,
  depth: number,
  mode: NamespaceRenderMode,
): string {
  const children = [...current.children.entries()].sort(([a], [b]) =>
    a.localeCompare(b),
  );
  if (current.leaf && children.length === 0) {
    return mode === "runtime"
      ? JSON.stringify(current.leaf)
      : literalType(current.leaf, depth);
  }
  if (!current.leaf && children.length === 0) return "{}";

  const indent = "  ".repeat(depth);
  const childIndent = "  ".repeat(depth + 1);
  const entries: string[] = [];
  if (current.leaf) {
    if (mode === "runtime") {
      for (const [key, value] of Object.entries(current.leaf)) {
        entries.push(
          `${childIndent}${propertyKey(key)}: ${JSON.stringify(value)}`,
        );
      }
    } else {
      for (const [key, value] of literalTypeEntries(current.leaf)) {
        entries.push(`${childIndent}readonly ${key}: ${value};`);
      }
    }
  }
  for (const [key, child] of children) {
    const value = renderNamespaceNode(child, depth + 1, mode);
    entries.push(
      mode === "runtime"
        ? `${childIndent}${propertyKey(key)}: ${value}`
        : `${childIndent}readonly ${propertyKey(key)}: ${value};`,
    );
  }
  return mode === "runtime"
    ? `\n${indent}{\n${entries.join(",\n")}\n${indent}}`
    : `{\n${entries.join("\n")}\n${indent}}`;
}

function renderDeclarationModule(
  namespace: string,
  root: NamespaceNode,
): string {
  return (
    "// Generated by @plugmatica/plugin-build from the Current Extension Contract.\n" +
    "// Exact literal types power autocomplete and make removed targets fail TypeScript builds.\n" +
    `export declare const ${namespace}: ${renderNamespaceNode(root, 0, "declaration")};\n`
  );
}

function literalType(target: ExtensionTargetToken, depth: number): string {
  const indent = "  ".repeat(depth);
  const child = "  ".repeat(depth + 1);
  return `{
${literalTypeEntries(target)
  .map(([key, value]) => `${child}readonly ${key}: ${value};`)
  .join("\n")}
${indent}}`;
}

function literalTypeEntries(
  target: ExtensionTargetToken,
): Array<[string, string]> {
  if (target.resolution === "capability")
    throw new Error(
      "Generated provider target modules cannot contain unresolved capability selectors.",
    );
  const entries: Array<[string, string]> = [
    ["__pmTarget", JSON.stringify(target.__pmTarget)],
    ["plugin", JSON.stringify(target.plugin)],
    ["pluginVersion", JSON.stringify(target.pluginVersion)],
  ];
  if (target.__pmTarget === "ui") {
    entries.push(
      ["surface", JSON.stringify(target.surface)],
      ["key", JSON.stringify(target.key)],
      ["point", JSON.stringify(target.point)],
    );
    if (target.ownerAnchors) {
      entries.push([
        "ownerAnchors",
        `readonly [${target.ownerAnchors.map((anchor) => JSON.stringify(anchor)).join(", ")}]`,
      ]);
    }
    if (target.ownerAnchorsComplete) {
      entries.push(["ownerAnchorsComplete", "true"]);
    }
    if (isStandardExtensionSurface(target.surface)) {
      entries.push([
        "__contribution?",
        `import("@plugmatica/core-sdk").StandardContributionFor<${JSON.stringify(
          target.surface,
        )}, ${JSON.stringify(target.point)}>`,
      ]);
    }
  } else if (target.__pmTarget === "operation") {
    entries.push(
      ["surface", JSON.stringify(target.surface)],
      ["key", JSON.stringify(target.key)],
      ["operation", JSON.stringify(target.operation)],
    );
  } else if (target.__pmTarget === "event") {
    entries.push(["event", JSON.stringify(target.event)]);
  } else {
    entries.push(["provider", JSON.stringify(target.provider)]);
  }
  entries.push([
    "contract",
    `{ readonly id: ${JSON.stringify(target.contract.id)}; readonly version: ${JSON.stringify(target.contract.version)} }`,
  ]);
  return entries;
}

function renderTargetDocumentation(
  namespace: string,
  reference: ExtensionTargetReference,
): string {
  const rows = allTargets(reference).map((target) => {
    const contract = `\`${target.contract.id}@${target.contract.version}\``;
    const access = `\`${targetAccessPath(namespace, target)}\``;
    if (target.__pmTarget === "ui") {
      const anchors = target.ownerAnchors?.length
        ? `; anchors: ${target.ownerAnchors.map((anchor) => `\`${anchor}\``).join(", ")}${target.ownerAnchorsComplete ? " (complete)" : " (partial)"}`
        : "";
      return `| UI | ${access} | \`${target.surface}:${target.key}\` → \`${target.point}\`${anchors} | ${contract} |`;
    }
    if (target.__pmTarget === "operation") {
      return `| Operation | ${access} | \`${target.surface}:${target.key}\` → \`${target.operation}\` | ${contract} |`;
    }
    if (target.__pmTarget === "event") {
      return `| Event | ${access} | \`${target.event}\` | ${contract} |`;
    }
    return `| Provider | ${access} | \`${target.provider}\` | ${contract} |`;
  });

  return (
    `# ${reference.plugin.key} extension targets\n\n` +
    `Generated from the Current Extension Contract for **${reference.plugin.key}@${reference.plugin.version}**. ` +
    `This file and the TypeScript target module share the same generated reference data.\n\n` +
    `Canonical package subpath: \`${reference.packageSubpath}\`. Manifest generation also emits a package-export fragment for packaging tooling.\n\n` +
    `Import the generated namespace from the plugin package's \`./extensions\` export and pass a token directly to ` +
    `\`defineExtension()\`, \`defineOperationHook()\`, \`defineEventHandler()\`, or \`defineProvider()\`.\n\n` +
    `| Kind | Typed target | Public target | Required contract |\n| --- | --- | --- | --- |\n` +
    `${rows.join("\n") || "| — | — | No public extension targets | — |"}\n`
  );
}

/**
 * Render the generated property-access path for an extension target token.
 *
 * @param namespace - Shared localization namespace.
 * @param target - Extension target token to render.
 * @returns Generated property-access path for the target.
 */
export function targetAccessPath(
  namespace: string,
  target: ExtensionTargetToken,
): string {
  const { owner, family, member } = targetPathParts(target);
  return [
    namespace,
    ...owner.map((segment) => safeIdentifier(segment, "target path")),
    family,
    ...member.map((segment) => safeIdentifier(segment, "target path")),
  ].join(".");
}

function stripSemanticRoot(parts: string[], semanticRoot: string): string[] {
  return parts[0] === semanticRoot ? parts.slice(1) : parts;
}

function safeIdentifier(value: string, context: string): string {
  const raw = requireText(value, context);
  const words = raw.split(/[^A-Za-z0-9]+/).filter(Boolean);
  if (words.length === 0)
    throw new Error(
      `Cannot derive TypeScript identifier for ${context} '${value}'.`,
    );
  let candidate = words
    .map((word, index) => {
      if (index === 0) return word.charAt(0).toLowerCase() + word.slice(1);
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join("");
  if (!/^[A-Za-z_$]/.test(candidate)) candidate = `_${candidate}`;
  candidate = candidate.replace(/[^A-Za-z0-9_$]/g, "");
  if (!candidate)
    throw new Error(
      `Cannot derive TypeScript identifier for ${context} '${value}'.`,
    );
  return candidate;
}

function propertyKey(value: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(value)
    ? value
    : JSON.stringify(value);
}

function compareTargetTokens(
  left: ExtensionTargetToken,
  right: ExtensionTargetToken,
): number {
  return targetIdentity(left).localeCompare(targetIdentity(right));
}

function targetIdentity(target: ExtensionTargetToken): string {
  if (target.__pmTarget === "ui") {
    return `ui:${target.surface}:${target.key}:${target.point}`;
  }
  if (target.__pmTarget === "operation") {
    return `operation:${target.surface}:${target.key}:${target.operation}`;
  }
  if (target.__pmTarget === "event") return `event:${target.event}`;
  return `provider:${target.provider}`;
}

function requireText(value: string, field: string): string {
  const normalized = value.trim();
  if (!normalized) throw new Error(`${field} must be a non-empty string.`);
  return normalized;
}
