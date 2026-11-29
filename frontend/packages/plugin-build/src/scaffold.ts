import {
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { PLUGMATICA_FRONTEND_POLICY } from "./platformPolicy";

/** Stable public starter metadata packaged with `@plugmatica/plugin-build`. */
export type PluginTemplate = {
  id: string;
  name: string;
  description: string;
  category: string;
  facets: string[];
  tags: string[];
  files: string[];
  templateParameters: PluginTemplateParameter[];
};

/** Parameter required to materialize a portable starter. */
export type PluginTemplateParameter = {
  name: string;
  token: string;
  required?: boolean;
  default?: string;
  description: string;
};

/** Options used to materialise a new plugin package from a canonical starter. */
export type PluginScaffoldOptions = {
  /** Destination directory for the new plugin package. */
  directory: string;
  /** Canonical starter ID, for example `frontend-minimal` or `backend-capabilities`. */
  template?: string;
  /** Stable Plugmatica plugin key. Defaults to an `example.*` key derived from the directory name. */
  pluginKey?: string;
  /** Human-readable plugin name written to the source manifest. */
  name?: string;
  /** Plugin description written to the source manifest. */
  description?: string;
  /** Plugin author written to the source manifest. */
  author?: string;
  /** Module Federation module name for frontend-bearing starters. */
  moduleName?: string;
  /** Public UI surface type consumed by the capability-resolved extension starter. */
  targetSurface?: string;
  /** Public semantic surface key consumed by the capability-resolved extension starter. */
  targetKey?: string;
  /** Public extension point consumed by the capability-resolved extension starter. */
  targetPoint?: string;
  /** Versioned public UI contract identifier consumed by the extension starter. */
  targetContractId?: string;
  /** Compatible public UI contract version range. */
  targetContractVersion?: string;
  /** Public provider capability key consumed by the provider/event starter. */
  providerKey?: string;
  /** Versioned public provider contract identifier. */
  providerContractId?: string;
  /** Compatible public provider contract version range. */
  providerContractVersion?: string;
  /** Public event capability key consumed by the provider/event starter. */
  eventKey?: string;
  /** Versioned public event contract identifier. */
  eventContractId?: string;
  /** Compatible public event contract version range. */
  eventContractVersion?: string;
  /** Additional template parameters for programmatic consumers. */
  templateValues?: Record<string, string>;
  /** Replace an existing destination directory instead of refusing to overwrite it. */
  force?: boolean;
};

type PluginTemplateCatalog = {
  schemaVersion: number;
  starters: PluginTemplate[];
};

const TEMPLATE_ROOT = fileURLToPath(new URL("../templates/", import.meta.url));
const TEMPLATE_CATALOG = resolve(TEMPLATE_ROOT, "starter-projection.json");

/**
 * Return the canonical starter catalogue packaged with `@plugmatica/plugin-build`.
 *
 * The catalogue is generated from the verified repository examples and is safe
 * to expose to CLI/IDE/AI consumers.
 */
export async function listPluginTemplates(): Promise<PluginTemplate[]> {
  const catalog = await readTemplateCatalog();
  return catalog.starters.map((starter) => ({
    ...starter,
    facets: [...starter.facets],
    tags: [...starter.tags],
    files: [...starter.files],
    templateParameters: starter.templateParameters.map((parameter) => ({
      ...parameter,
    })),
  }));
}

/**
 * Creates a new Plugmatica plugin package from a canonical verified starter.
 *
 * Repository examples are projected into portable public templates at release
 * time. This function only resolves the selected template, substitutes required
 * parameters, personalizes package identity and materializes the files.
 *
 * @example
 * ```ts
 * await createPluginScaffold({
 *   directory: "./orders",
 *   template: "full-stack-minimal",
 *   pluginKey: "acme.orders",
 * });
 * ```
 */
export async function createPluginScaffold(options: PluginScaffoldOptions) {
  assertSupportedNode();
  assertSupportedPackageManager();

  const root = resolve(options.directory);
  const catalog = await readTemplateCatalog();
  const templateId = options.template ?? "frontend-minimal";
  const template = catalog.starters.find(
    (candidate) => candidate.id === templateId,
  );
  if (!template) {
    throw new Error(
      `Unknown Plugmatica template '${templateId}'. Run 'plugmatica templates' to list supported starters.`,
    );
  }

  const pluginKey =
    options.pluginKey ??
    `example.${basename(root).replace(/[^a-zA-Z0-9.-]/g, "-")}`;
  const name = options.name ?? pluginKey;
  const parameters = resolveTemplateParameters(template, options);

  await prepareDestination(root, options.force === true);

  const templateRoot = resolve(TEMPLATE_ROOT, template.id);
  const materialized = new Map<string, string>();
  for (const relativePath of template.files) {
    const source = resolve(templateRoot, relativePath);
    assertPathInside(
      templateRoot,
      source,
      `Template file '${relativePath}' escapes its template root.`,
    );
    const raw = await readFile(source, "utf8");
    materialized.set(
      relativePath,
      substituteTemplateParameters(raw, parameters),
    );
  }

  const manifestSource = materialized.get("manifest.source.json");
  if (!manifestSource) {
    throw new Error(
      `Template '${template.id}' is missing manifest.source.json.`,
    );
  }
  const originalManifest = JSON.parse(manifestSource) as Record<
    string,
    unknown
  >;
  const originalPluginKey = requiredString(
    originalManifest.key,
    `${template.id} manifest key`,
  );
  const originalModuleName =
    isRecord(originalManifest.frontend) &&
    typeof originalManifest.frontend.moduleName === "string"
      ? originalManifest.frontend.moduleName
      : undefined;

  // Keep tests/source that reference the fixture's own plugin key aligned with
  // the personalized manifest before applying structured identity changes.
  if (originalPluginKey !== pluginKey) {
    for (const [relativePath, content] of materialized) {
      materialized.set(
        relativePath,
        content.replaceAll(originalPluginKey, pluginKey),
      );
    }
  }

  personalizeManifest(materialized, {
    template,
    pluginKey,
    name,
    description: options.description ?? "Plugmatica plugin package.",
    author: options.author ?? "Plugin author",
    moduleName: options.moduleName,
    originalModuleName,
  });
  personalizeFrontendPackages(materialized, pluginKey);
  personalizeBackendCrates(materialized, pluginKey);
  assertNoTemplateTokens(template, materialized);

  for (const [relativePath, content] of materialized) {
    const target = resolve(root, relativePath);
    assertPathInside(
      root,
      target,
      `Template output '${relativePath}' escapes the destination.`,
    );
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content, "utf8");
  }

  const gitignore = resolve(root, ".gitignore");
  try {
    await stat(gitignore);
  } catch {
    await writeFile(
      gitignore,
      "frontend/dist/\nbackend/target/\nmanifest.json\nnode_modules/\n",
      "utf8",
    );
  }

  return {
    root,
    template: template.id,
    pluginKey,
    facets: {
      frontend: template.facets.includes("frontend"),
      backend: template.facets.includes("backend"),
      localization: template.facets.includes("localization"),
    },
  };
}

function resolveTemplateParameters(
  template: PluginTemplate,
  options: PluginScaffoldOptions,
): Map<string, string> {
  const values: Record<string, string | undefined> = {
    targetSurface: options.targetSurface,
    targetKey: options.targetKey,
    targetPoint: options.targetPoint,
    targetContractId: options.targetContractId,
    targetContractVersion: options.targetContractVersion,
    providerKey: options.providerKey,
    providerContractId: options.providerContractId,
    providerContractVersion: options.providerContractVersion,
    eventKey: options.eventKey,
    eventContractId: options.eventContractId,
    eventContractVersion: options.eventContractVersion,
    ...options.templateValues,
  };
  const resolved = new Map<string, string>();
  const missing: string[] = [];
  for (const parameter of template.templateParameters) {
    const value = values[parameter.name] ?? parameter.default;
    if (!value && parameter.required) {
      missing.push(`--${camelToKebab(parameter.name)}`);
      continue;
    }
    if (value) resolved.set(parameter.token, value);
  }
  if (missing.length) {
    throw new Error(
      `Template '${template.id}' requires ${missing.join(", ")}. Run 'plugmatica templates --json' for parameter metadata.`,
    );
  }
  return resolved;
}

function substituteTemplateParameters(
  content: string,
  parameters: Map<string, string>,
): string {
  let output = content;
  for (const [token, value] of parameters)
    output = output.replaceAll(token, value);
  return output;
}

function personalizeManifest(
  materialized: Map<string, string>,
  identity: {
    template: PluginTemplate;
    pluginKey: string;
    name: string;
    description: string;
    author: string;
    moduleName?: string;
    originalModuleName?: string;
  },
): void {
  const raw = materialized.get("manifest.source.json");
  if (!raw)
    throw new Error(
      `Template '${identity.template.id}' is missing manifest.source.json.`,
    );
  const manifest = JSON.parse(raw) as Record<string, unknown>;
  manifest.key = identity.pluginKey;
  manifest.name = identity.name;
  manifest.description = identity.description;
  manifest.author = identity.author;

  if (isRecord(manifest.frontend)) {
    manifest.frontend.moduleName =
      identity.moduleName ?? identity.pluginKey.replace(/[^a-zA-Z0-9_]/g, "_");
  }

  if (isRecord(manifest.shell)) {
    namespaceShellIdentity(manifest.shell, identity.pluginKey);
  }
  namespaceManifestPermissions(manifest, identity.pluginKey);

  let next = `${JSON.stringify(manifest, null, 2)}\n`;
  if (identity.originalModuleName && isRecord(manifest.frontend)) {
    const nextModuleName = String(manifest.frontend.moduleName);
    if (identity.originalModuleName !== nextModuleName) {
      for (const [relativePath, content] of materialized) {
        materialized.set(
          relativePath,
          content.replaceAll(identity.originalModuleName, nextModuleName),
        );
      }
      next = `${JSON.stringify(manifest, null, 2)}\n`;
    }
  }
  materialized.set("manifest.source.json", next);
}

function namespaceShellIdentity(
  shell: Record<string, unknown>,
  pluginKey: string,
): void {
  const keyMap = new Map<string, string>();
  const mapKey = (value: string) => {
    const existing = keyMap.get(value);
    if (existing) return existing;
    const suffix =
      value.replace(/[^a-zA-Z0-9._-]/g, "-").replace(/^-+|-+$/g, "") || "item";
    const next = value === pluginKey ? pluginKey : `${pluginKey}.${suffix}`;
    keyMap.set(value, next);
    return next;
  };

  // First collect declared keys so references such as appKey map to the same value.
  walkObjects(shell, (object) => {
    if (typeof object.key === "string") mapKey(object.key);
  });
  walkObjects(shell, (object) => {
    if (typeof object.key === "string") object.key = mapKey(object.key);
    if (typeof object.appKey === "string")
      object.appKey = mapKey(object.appKey);
    if (typeof object.path === "string" && object.path.startsWith("/")) {
      const prefix = `/${pluginKey.replace(/[^a-zA-Z0-9-]/g, "-").replace(/^-+|-+$/g, "") || "plugin"}`;
      object.path = object.path === "/" ? prefix : `${prefix}${object.path}`;
    }
  });
}

function namespaceManifestPermissions(
  manifest: Record<string, unknown>,
  pluginKey: string,
): void {
  walkObjects(manifest, (object) => {
    if (!Array.isArray(object.permissions)) return;
    object.permissions = object.permissions.map((permission) => {
      if (typeof permission !== "string" || !permission.startsWith("example."))
        return permission;
      return `${pluginKey}.${permission.slice("example.".length)}`;
    });
  });
}

function personalizeFrontendPackages(
  materialized: Map<string, string>,
  pluginKey: string,
): void {
  for (const [relativePath, content] of materialized) {
    if (basename(relativePath) !== "package.json") continue;
    const pkg = JSON.parse(content) as Record<string, unknown>;
    if (typeof pkg.name === "string") {
      pkg.name =
        relativePath === "package.json"
          ? rootPackageName(pluginKey)
          : frontendPackageName(pluginKey);
    }
    materialized.set(relativePath, `${JSON.stringify(pkg, null, 2)}\n`);
  }
}

function rootPackageName(pluginKey: string): string {
  const parts = pluginKey.split(".").filter(Boolean);
  const clean = (value: string) =>
    value
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, "-")
      .replace(/^-+|-+$/g, "") || "plugin";
  if (parts.length > 1) {
    return `@${clean(parts[0])}/${clean(parts.slice(1).join("-"))}`;
  }
  return clean(pluginKey);
}

function personalizeBackendCrates(
  materialized: Map<string, string>,
  pluginKey: string,
): void {
  const crateName =
    pluginKey.replace(/[^a-zA-Z0-9_-]/g, "-").replace(/^-+|-+$/g, "") ||
    "plugmatica-plugin";
  const crateIdentifier = crateName.replaceAll("-", "_");
  const crateRenames = new Map<string, string>();

  for (const [relativePath, content] of materialized) {
    if (!relativePath.endsWith("Cargo.toml")) continue;

    const packageName = content.match(
      /\[package\][\s\S]*?\n\s*name\s*=\s*["']([^"']+)["']/,
    )?.[1];
    if (packageName) {
      crateRenames.set(packageName.replaceAll("-", "_"), crateIdentifier);
    }

    materialized.set(
      relativePath,
      content.replace(
        /(\[package\][\s\S]*?\n\s*name\s*=\s*)["'][^"']+["']/,
        `$1"${crateName}"`,
      ),
    );
  }

  // Cargo exposes a package's library to Rust using the package name with
  // hyphens converted to underscores. Keep native integration tests and any
  // other generated Rust source aligned when the scaffold package is renamed.
  for (const [relativePath, content] of materialized) {
    if (!relativePath.endsWith(".rs")) continue;

    let personalized = content;
    for (const [originalIdentifier, personalizedIdentifier] of crateRenames) {
      if (originalIdentifier === personalizedIdentifier) continue;
      personalized = personalized.replace(
        new RegExp(`\\b${escapeRegExp(originalIdentifier)}\\b`, "g"),
        personalizedIdentifier,
      );
    }
    materialized.set(relativePath, personalized);
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function frontendPackageName(pluginKey: string): string {
  const parts = pluginKey.split(".").filter(Boolean);
  const clean = (value: string) =>
    value
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, "-")
      .replace(/^-+|-+$/g, "") || "plugin";
  if (parts.length > 1) {
    return `@${clean(parts[0])}/${clean(parts.slice(1).join("-"))}-frontend`;
  }
  return `${clean(pluginKey)}-frontend`;
}

function assertNoTemplateTokens(
  template: PluginTemplate,
  materialized: Map<string, string>,
): void {
  for (const [relativePath, content] of materialized) {
    const unresolved = content.match(/\{\{[A-Za-z][A-Za-z0-9]*\}\}/g);
    if (unresolved?.length) {
      throw new Error(
        `Template '${template.id}' left unresolved placeholder(s) in ${relativePath}: ${[...new Set(unresolved)].join(", ")}.`,
      );
    }
  }
}

async function prepareDestination(root: string, force: boolean): Promise<void> {
  try {
    const entries = await readdir(root);
    if (entries.length && !force) {
      throw new Error(
        `Destination '${root}' is not empty. Choose an empty directory or pass --force to replace it.`,
      );
    }
    if (force) await rm(root, { recursive: true, force: true });
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT"))
      throw error;
  }
  await mkdir(root, { recursive: true });
}

async function readTemplateCatalog(): Promise<PluginTemplateCatalog> {
  const catalog = JSON.parse(
    await readFile(TEMPLATE_CATALOG, "utf8"),
  ) as PluginTemplateCatalog;
  if (catalog.schemaVersion !== 1 || !Array.isArray(catalog.starters)) {
    throw new Error("Packaged Plugmatica starter catalogue is invalid.");
  }
  return catalog;
}

function assertPathInside(root: string, target: string, message: string): void {
  const normalizedRoot = resolve(root);
  const normalizedTarget = resolve(target);
  if (
    normalizedTarget !== normalizedRoot &&
    !normalizedTarget.startsWith(`${normalizedRoot}${sep}`)
  ) {
    throw new Error(message);
  }
}

function walkObjects(
  value: unknown,
  visit: (object: Record<string, unknown>) => void,
): void {
  if (Array.isArray(value)) {
    for (const item of value) walkObjects(item, visit);
    return;
  }
  if (!isRecord(value)) return;
  visit(value);
  for (const nested of Object.values(value)) walkObjects(nested, visit);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function requiredString(value: unknown, label: string): string {
  if (typeof value !== "string" || !value)
    throw new Error(`${label} must be a non-empty string.`);
  return value;
}

function camelToKebab(value: string): string {
  return value.replace(/[A-Z]/g, (character) => `-${character.toLowerCase()}`);
}

/**
 * Assert that the current Node.js major version satisfies the plugin-build toolchain contract.
 *
 * @param major - Node.js major version to validate.
 */
export function assertSupportedNode(
  major = Number(process.versions.node.split(".")[0]),
): void {
  if (major < PLUGMATICA_FRONTEND_POLICY.node.minimumMajor) {
    throw new Error(
      `Plugmatica plugin tooling requires Node ${PLUGMATICA_FRONTEND_POLICY.node.minimumMajor}+.`,
    );
  }
}

/**
 * Assert that plugin-build is running under the supported pnpm package manager.
 *
 * @param userAgent - Package-manager user-agent string, normally npm_config_user_agent.
 */
export function assertSupportedPackageManager(
  userAgent = process.env.npm_config_user_agent,
): void {
  if (!userAgent) return;
  const match = /^(npm|pnpm|yarn)\/(\d+)(?:\.|\s|$)/.exec(userAgent.trim());
  if (!match) return;
  const manager =
    match[1] as keyof typeof PLUGMATICA_FRONTEND_POLICY.packageManagers;
  const major = Number.parseInt(match[2] ?? "", 10);
  const minimum = PLUGMATICA_FRONTEND_POLICY.packageManagers[manager];
  if (Number.isFinite(major) && major < minimum) {
    throw new Error(
      `Plugmatica plugin tooling requires ${manager} ${minimum}+; current ${manager} runtime is ${major}.`,
    );
  }
}
