#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cargoPackageVersion } from "../../scripts/_internal/cargo-manifest-utils.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const EXAMPLES_ROOT = path.join(ROOT, "examples");
const REGISTRY_PATH = path.join(EXAMPLES_ROOT, "starter-registry.json");
const RELEASE_POLICY_PATH = path.join(
  ROOT,
  "examples",
  "dependency-sources.json",
);

const IGNORE_SEGMENTS = new Set([
  ".git",
  ".docusaurus",
  "node_modules",
  "dist",
  "build",
  "target",
  "coverage",
]);

const TEXT_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".rs",
  ".toml",
  ".json",
  ".md",
  ".mdx",
  ".yaml",
  ".yml",
  ".txt",
]);

const FORBIDDEN_PUBLIC_FRAGMENTS = [
  ["workspace:*", /workspace:\*/],
  ["local npm dependency", /(?:"|')file:[^"'\n]+/],
  ["local npm link", /(?:"|')link:[^"'\n]+/],
  [
    "Plugmatica Cargo path dependency",
    /^\s*[A-Za-z0-9_-]+\s*=\s*\{[^}\n]*\bpath\s*=\s*["'][^"']*(?:oss\/backend\/crates|backend\/(?:rust\/)?crates)[^"']*["'][^}\n]*\}/m,
  ],
  [
    "private/source-tree path",
    /(?:^|[\s`"'(])(?:oss\/|reference-plugins\/|<plugmatica>\/)/m,
  ],
  [
    "repository backend tool",
    /backend\/tools\/plugin-(?:describe|package|contract)/,
  ],
  ["repository plugin build script", /scripts\/build-plugins(?:\.mjs|\.sh)?/],
  ["repository plugin build command", /pnpm\s+plugins:build/],
];

function fail(message) {
  throw new Error(`[public-starter-projection] ${message}`);
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function stableJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function logical(relative) {
  return String(relative).replaceAll(path.sep, "/");
}

function existingPolicyPath(relative) {
  const normalized = logical(relative).replace(/^\.\//, "");
  if (path.isAbsolute(normalized) || normalized.split("/").includes(".."))
    fail(`invalid SDK dependency source path: ${normalized}`);
  const found = path.join(ROOT, ...normalized.split("/"));
  if (!fs.existsSync(found))
    fail(`release-owned package path does not exist: ${normalized}`);
  return found;
}

function loadReleaseDependencyVersions() {
  const policy = readJson(RELEASE_POLICY_PATH);
  if (policy?.schemaVersion !== 1)
    fail("examples/dependency-sources.json must use schemaVersion 1");
  if (policy.npm?.dependencyRangeStrategy !== "caret-current-public-version") {
    fail(
      `unsupported npm dependencyRangeStrategy '${String(policy.npm?.dependencyRangeStrategy)}'`,
    );
  }
  if (
    policy.crates?.dependencyRangeStrategy !==
    "exact-current-public-version-plus-path"
  ) {
    fail(
      `unsupported crate dependencyRangeStrategy '${String(policy.crates?.dependencyRangeStrategy)}'`,
    );
  }

  const npm = new Map();
  for (const entry of policy.npm?.public ?? []) {
    const pkg =
      entry.versionFrom === "package.json#devDependencies"
        ? {
            name: entry.name,
            version: readJson(path.join(ROOT, "package.json")).devDependencies[
              entry.name
            ],
          }
        : readJson(path.join(existingPolicyPath(entry.path), "package.json"));
    if (
      pkg.name !== entry.name ||
      !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(pkg.version ?? "")
    ) {
      fail(`missing or non-exact public package identity: ${entry.name}`);
    }
    npm.set(entry.name, `^${pkg.version}`);
  }

  const crates = new Map();
  for (const entry of policy.crates?.public ?? []) {
    const manifest = path.join(existingPolicyPath(entry.path), "Cargo.toml");
    const version = cargoPackageVersion(fs.readFileSync(manifest, "utf8"));
    if (!version) fail(`${entry.name} has no crate version`);
    crates.set(entry.name, version);
  }

  return {
    policy,
    npm,
    crates,
    metadata: {
      npm: Object.fromEntries([...npm].sort(([a], [b]) => a.localeCompare(b))),
      crates: Object.fromEntries(
        [...crates].sort(([a], [b]) => a.localeCompare(b)),
      ),
    },
  };
}

function validatePortableMetadata(starter) {
  const portable = starter.portable ?? {};
  if (
    portable.dependencyAliases != null &&
    !Array.isArray(portable.dependencyAliases)
  ) {
    fail(`${starter.id} portable.dependencyAliases must be an array`);
  }
  for (const alias of portable.dependencyAliases ?? []) {
    for (const field of ["sourcePackage", "targetPackage", "targetVersion"]) {
      if (typeof alias[field] !== "string" || !alias[field].trim()) {
        fail(
          `${starter.id} portable dependency alias requires non-empty ${field}`,
        );
      }
    }
    if ((alias.sourcePluginKey == null) !== (alias.targetPluginKey == null)) {
      fail(
        `${starter.id} portable dependency alias must set both sourcePluginKey and targetPluginKey`,
      );
    }
  }

  if (portable.readme != null) {
    if (
      portable.readme.removeParagraphsContaining != null &&
      !Array.isArray(portable.readme.removeParagraphsContaining)
    ) {
      fail(
        `${starter.id} portable.readme.removeParagraphsContaining must be an array`,
      );
    }
    if (
      portable.readme.appendParagraphs != null &&
      !Array.isArray(portable.readme.appendParagraphs)
    ) {
      fail(`${starter.id} portable.readme.appendParagraphs must be an array`);
    }
  }

  if (
    portable.textReplacements != null &&
    !Array.isArray(portable.textReplacements)
  ) {
    fail(`${starter.id} portable.textReplacements must be an array`);
  }
  for (const replacement of portable.textReplacements ?? []) {
    if (typeof replacement.from !== "string" || !replacement.from) {
      fail(`${starter.id} portable text replacement requires non-empty from`);
    }
    if (typeof replacement.to !== "string") {
      fail(`${starter.id} portable text replacement requires string to`);
    }
  }

  if (
    starter.templateParameters != null &&
    !Array.isArray(starter.templateParameters)
  ) {
    fail(`${starter.id} templateParameters must be an array`);
  }
  const names = new Set();
  for (const parameter of starter.templateParameters ?? []) {
    if (!/^[a-z][A-Za-z0-9]*$/.test(parameter.name ?? "")) {
      fail(
        `${starter.id} has invalid template parameter name '${String(parameter.name)}'`,
      );
    }
    if (names.has(parameter.name))
      fail(`${starter.id} repeats template parameter '${parameter.name}'`);
    names.add(parameter.name);
    if (
      typeof parameter.token !== "string" ||
      !/^\{\{[A-Za-z][A-Za-z0-9]*\}\}$/.test(parameter.token)
    ) {
      fail(
        `${starter.id} template parameter '${parameter.name}' has invalid token`,
      );
    }
  }
}

function loadRegistry() {
  const registry = readJson(REGISTRY_PATH);
  if (registry?.schemaVersion !== 1 || !Array.isArray(registry.starters)) {
    fail(
      "examples/starter-registry.json must use schemaVersion 1 with a starters array",
    );
  }
  for (const starter of registry.starters) validatePortableMetadata(starter);
  return registry;
}

function walkTextFiles(root) {
  const output = [];
  const visit = (directory) => {
    for (const entry of fs
      .readdirSync(directory, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name))) {
      if (IGNORE_SEGMENTS.has(entry.name)) continue;
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        visit(absolute);
        continue;
      }
      if (!entry.isFile()) continue;
      const extension = path.extname(entry.name).toLowerCase();
      if (!TEXT_EXTENSIONS.has(extension) && entry.name !== ".gitignore")
        continue;
      output.push(absolute);
    }
  };
  visit(root);
  return output;
}

function projectPackageJson(raw, starter, versions) {
  const pkg = JSON.parse(raw);
  const aliases = new Map(
    (starter.portable?.dependencyAliases ?? []).map((alias) => [
      alias.sourcePackage,
      alias,
    ]),
  );

  for (const section of [
    "dependencies",
    "devDependencies",
    "peerDependencies",
    "optionalDependencies",
  ]) {
    if (!pkg[section] || typeof pkg[section] !== "object") continue;
    const projected = {};
    for (const [name, declared] of Object.entries(pkg[section])) {
      const alias = aliases.get(name);
      if (alias) {
        projected[alias.targetPackage] = alias.targetVersion;
        continue;
      }

      if (typeof declared !== "string") {
        projected[name] = declared;
        continue;
      }

      if (declared.startsWith("workspace:") || versions.npm.has(name)) {
        const publicVersion = versions.npm.get(name);
        if (!publicVersion) {
          fail(
            `${starter.id} depends on non-public workspace package '${name}'`,
          );
        }
        projected[name] = publicVersion;
        continue;
      }

      if (declared.startsWith("file:") || declared.startsWith("link:")) {
        fail(
          `${starter.id} has local dependency '${name}': ${declared}; add an explicit portable dependency alias or remove the local dependency`,
        );
      }

      projected[name] = declared;
    }
    pkg[section] = projected;
  }

  return stableJson(pkg);
}

function projectCargoDependencyLine(line, starter, versions) {
  const match = line.match(
    /^(\s*)([A-Za-z0-9_-]+)(\s*=\s*)\{([^}]*)\}(\s*(?:#.*)?)$/,
  );
  if (!match) return line;
  const [, indent, crate, equals, body, suffix] = match;
  const pathMatch = body.match(/(?:^|,)\s*path\s*=\s*(["'])(.*?)\1\s*(?=,|$)/);
  if (!pathMatch) return line;

  const localPath = pathMatch[2].replaceAll("\\", "/");
  if (
    !/(?:^|\/)oss\/backend\/crates\//.test(localPath) &&
    !/(?:^|\/)backend\/(?:rust\/)?crates\//.test(localPath)
  ) {
    fail(
      `${starter.id} contains unsupported local Cargo dependency '${crate}' at '${localPath}'`,
    );
  }

  const publicVersion = versions.crates.get(crate);
  if (!publicVersion) {
    fail(
      `${starter.id} depends on private Plugmatica crate '${crate}' via '${localPath}'`,
    );
  }

  const fields = body
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .filter((part) => !/^path\s*=/.test(part) && !/^version\s*=/.test(part));
  fields.unshift(`version = "${publicVersion}"`);
  return `${indent}${crate}${equals}{ ${fields.join(", ")} }${suffix}`;
}

function projectCargoToml(raw, starter, versions) {
  return raw
    .split(/\r?\n/)
    .map((line) => projectCargoDependencyLine(line, starter, versions))
    .join("\n");
}

function applyPortableAliases(content, starter) {
  let output = String(content);
  for (const alias of starter.portable?.dependencyAliases ?? []) {
    output = output.replaceAll(alias.sourcePackage, alias.targetPackage);
    if (alias.sourcePluginKey) {
      output = output.replaceAll(alias.sourcePluginKey, alias.targetPluginKey);
    }
  }
  for (const replacement of starter.portable?.textReplacements ?? []) {
    if (!output.includes(replacement.from)) {
      continue;
    }
    output = output.replaceAll(replacement.from, replacement.to);
  }
  return output;
}

function projectReadme(content, starter) {
  const config = starter.portable?.readme;
  if (!config) return content;
  const removeNeedles = (config.removeParagraphsContaining ?? []).map((item) =>
    String(item).toLowerCase(),
  );
  const paragraphs = String(content).split(/\n\s*\n/);
  const kept = paragraphs.filter((paragraph) => {
    const lower = paragraph.toLowerCase();
    return !removeNeedles.some((needle) => lower.includes(needle));
  });
  for (const paragraph of config.appendParagraphs ?? [])
    kept.push(String(paragraph).trim());
  return `${kept
    .map((item) => item.trim())
    .filter(Boolean)
    .join("\n\n")}\n`;
}

function projectTextContent(relativePath, raw, starter, versions) {
  let content;
  if (
    relativePath === "frontend/package.json" ||
    relativePath === "package.json"
  ) {
    content = projectPackageJson(raw, starter, versions);
  } else if (relativePath.endsWith("Cargo.toml")) {
    content = projectCargoToml(raw, starter, versions);
  } else {
    content = String(raw);
  }

  content = applyPortableAliases(content, starter);
  if (relativePath === "README.md") content = projectReadme(content, starter);
  return content;
}

function generatedRootToolingFiles(starter, versions) {
  const pluginBuildVersion = versions.npm.get("@plugmatica/plugin-build");
  if (!pluginBuildVersion)
    fail("release policy does not expose @plugmatica/plugin-build");

  const hasFrontend = starter.facets.includes("frontend");
  const hasBackend = starter.facets.includes("backend");
  const scripts = {
    "plugin:package": "plugmatica package",
    "plugin:install": "plugmatica install",
    "plugin:dev": "plugmatica dev install",
    "dev:target": "plugmatica dev up",
  };
  const checks = [];
  // The Vite compilation projects backend-owned connection types, Workflow
  // nodes and Configuration Variables from backend/descriptor.json into the
  // frontend manifest. For a full-stack starter, describe the backend first.
  // This is a dependency ordering, not two equivalent independent builds.
  const builds = hasBackend ? ["plugmatica backend build"] : [];
  if (hasFrontend) {
    scripts["frontend:typecheck"] = "pnpm --dir frontend run typecheck";
    scripts["frontend:build"] = "pnpm --dir frontend run build";
    checks.push("pnpm --dir frontend run typecheck");
    builds.push("pnpm --dir frontend run build");
  }
  if (hasBackend) {
    scripts["backend:test"] = "cargo test --manifest-path backend/Cargo.toml";
    scripts["backend:build"] = "plugmatica backend build";
    checks.push("cargo test --manifest-path backend/Cargo.toml");
  }
  if (starter.id === "full-stack-workflow-node") {
    scripts["workflow:inspect"] =
      "plugmatica workflow inspect --package dist/plugin --require-ui";
  }
  if (checks.length) scripts.check = checks.join(" && ");
  if (builds.length) scripts.build = builds.join(" && ");

  const rootPackage = stableJson({
    name: "plugmatica-plugin",
    version: "0.0.0",
    private: true,
    type: "module",
    scripts,
    devDependencies: {
      "@plugmatica/plugin-build": pluginBuildVersion,
    },
    engines: { node: ">=22" },
  });

  const licenceNotice = [
    "Plugmatica starter source licensing",
    "",
    hasBackend
      ? "The Plugmatica-authored backend/ facet is Apache-2.0 licensed; other supplied files are MIT licensed."
      : "The Plugmatica-authored files supplied with this starter are MIT licensed.",
    "Preserve the applicable copyright and licence notices for reused code.",
    "These terms do not prescribe a licence for your own original code.",
    "",
    fs.readFileSync(path.join(ROOT, "LICENSE-MIT"), "utf8"),
    ...(hasBackend
      ? ["", fs.readFileSync(path.join(ROOT, "LICENSE-APACHE"), "utf8")]
      : []),
  ].join("\n");
  const files = [
    { path: "package.json", content: rootPackage },
    { path: "LICENSE.txt", content: licenceNotice },
  ];
  if (hasFrontend) {
    files.push({
      path: "pnpm-workspace.yaml",
      content: `packages:
  - "frontend"
`,
    });
  }
  return files;
}

function assertPortableFile(starter, file) {
  for (const [label, pattern] of FORBIDDEN_PUBLIC_FRAGMENTS) {
    if (pattern.test(file.content)) {
      fail(`${starter.id}/${file.path} leaks ${label}`);
    }
  }

  if (file.path === "frontend/package.json") {
    const manifest = JSON.parse(file.content);
    const dependencies = manifest.dependencies ?? {};
    if (dependencies["@plugmatica/ui-kit"]) {
      for (const peer of ["@plugmatica/i18n", "react-hook-form"]) {
        if (!dependencies[peer]) {
          fail(
            `${starter.id}/${file.path} uses @plugmatica/ui-kit but does not declare required runtime peer '${peer}'`,
          );
        }
      }
    }
  }

  if (file.path === "frontend/vite.config.ts") {
    if (!file.content.includes("definePlugmaticaPluginConfig")) {
      fail(
        `${starter.id}/${file.path} must use the public definePlugmaticaPluginConfig preset`,
      );
    }
    for (const forbidden of [
      "@module-federation/vite",
      "allowNodeModulesSuffixMatch",
      "import.meta.dirname",
      "node:path",
    ]) {
      if (file.content.includes(forbidden)) {
        fail(
          `${starter.id}/${file.path} bypasses the public Vite preset with '${forbidden}'`,
        );
      }
    }
  }
}

// A published starter must never require another plugin's npm/source package.
// One-way runtime owner references are legal ONLY with a declared versioned
// manifest dependency. Capability selectors are deliberately not owner refs.
// This check runs on projected files, including replacements and aliases.
export function validateProjectedStarterIndependence(
  starter,
  files,
  publicNpmNames,
) {
  const byPath = new Map(files.map((file) => [file.path, file.content]));
  const manifest = JSON.parse(byPath.get("manifest.source.json") ?? "null");
  if (!manifest || typeof manifest.key !== "string") {
    fail(`${starter.id} is missing an owned plugin identity`);
  }
  const directDependencies = new Map();
  for (const dependency of manifest.dependencies?.plugins ?? []) {
    if (
      typeof dependency.key !== "string" ||
      !dependency.key.trim() ||
      typeof dependency.version !== "string" ||
      !dependency.version.trim()
    ) {
      fail(`${starter.id} has an invalid versioned runtime plugin dependency`);
    }
    directDependencies.set(dependency.key, dependency.version);
  }

  const directTargets = [
    ["entity reference", /#\[plugin_entity_ref\s*\(\s*plugin\s*=\s*"([^"]+)"/g],
    [
      "entity augmentation",
      /\bEntityAugmentationTarget::(?:Entity|Augmentation)\s*\{\s*plugin\s*:\s*"([^"]+)"/g,
    ],
    ["event subscription", /\bBackendEventTarget::new\s*\(\s*"([^"]+)"/g],
    ["operation hook", /\bOperations::entity\s*\(\s*"([^"]+)"/g],
    ["operation target", /\bBackendOperationTarget::new\s*\(\s*"([^"]+)"/g],
    ["provider contribution", /\bProviderTarget::new\s*\(\s*"([^"]+)"/g],
    [
      "entity lifecycle",
      /\.on_entity_(?:updated|created|deleted)\s*\(\s*"[^"]+"\s*,\s*"([^"]+)"/g,
    ],
    [
      "cross-plugin call",
      /\.plugins\s*\(\s*\)\s*\.\s*(?:query|command)\s*\(\s*"([^"]+)"/g,
    ],
    ["entity resource", /\.entities\s*\(\s*"([^"]+)"/g],
  ];
  const sourceExtensions = /\.(?:ts|tsx|js|jsx|mjs|cjs|rs)$/;
  const jsImport =
    /(?:\bfrom\s*|\bimport\s*\(|\brequire\s*\(|\bimport\s*)["']([^"']+)["']/g;
  const publicNames = new Set(publicNpmNames);
  const checkPackage = (file, name) => {
    if (name.startsWith("@plugmatica/") && !publicNames.has(name)) {
      fail(
        `${starter.id}/${file} imports/depends on plugin or private package '${name}'; use SDK text contracts`,
      );
    }
  };
  for (const file of files) {
    if (file.path === "package.json" || file.path.endsWith("/package.json")) {
      const pkg = JSON.parse(file.content);
      for (const group of [
        "dependencies",
        "devDependencies",
        "peerDependencies",
        "optionalDependencies",
      ]) {
        for (const [name, version] of Object.entries(pkg[group] ?? {})) {
          checkPackage(file.path, name);
          // npm aliases can hide another plugin behind an innocent-looking key.
          const alias =
            typeof version === "string" &&
            version.match(/^npm:(@plugmatica\/[^@/]+)@/);
          if (alias) checkPackage(file.path, alias[1]);
        }
      }
    }
    if (file.path.endsWith("tsconfig.json")) {
      const config = JSON.parse(file.content);
      const paths = Object.values(config.compilerOptions?.paths ?? {}).flat();
      const relativeTargets = [config.extends, ...paths].filter(
        (target) => typeof target === "string" && target.startsWith("."),
      );
      for (const target of relativeTargets) {
        const normalized = path.posix.normalize(
          path.posix.join(path.posix.dirname(file.path), target),
        );
        if (normalized === ".." || normalized.startsWith("../")) {
          fail(
            `${starter.id}/${file.path} resolves an external source/config alias '${target}'`,
          );
        }
      }
    }
    if (!sourceExtensions.test(file.path)) continue;
    if (file.path.endsWith(".rs")) {
      for (const [label, pattern] of directTargets) {
        for (const match of file.content.matchAll(pattern)) {
          const owner = match[1];
          if (owner !== manifest.key && !directDependencies.has(owner)) {
            fail(
              `${starter.id}/${file.path} ${label} targets '${owner}' without a versioned runtime manifest dependency`,
            );
          }
        }
      }
    } else {
      for (const match of file.content.matchAll(jsImport)) {
        const imported = match[1];
        if (imported.startsWith("@plugmatica/")) {
          checkPackage(file.path, imported.split("/").slice(0, 2).join("/"));
        }
        if (imported.startsWith(".")) {
          const normalized = path.posix.normalize(
            path.posix.join(path.posix.dirname(file.path), imported),
          );
          if (normalized === ".." || normalized.startsWith("../")) {
            fail(
              `${starter.id}/${file.path} imports source outside its own independently packaged starter: '${imported}'`,
            );
          }
        }
      }
    }
  }
}

function projectOneStarter(starter, versions) {
  const sourceRoot = path.resolve(ROOT, starter.source);
  if (!sourceRoot.startsWith(`${EXAMPLES_ROOT}${path.sep}`)) {
    fail(`${starter.id} source escapes examples/: ${starter.source}`);
  }
  if (!fs.existsSync(sourceRoot))
    fail(`${starter.id} source is missing: ${starter.source}`);

  const files = walkTextFiles(sourceRoot).map((absolute) => {
    const relativePath = logical(path.relative(sourceRoot, absolute));
    const content = projectTextContent(
      relativePath,
      fs.readFileSync(absolute, "utf8"),
      starter,
      versions,
    );
    return { path: relativePath, content };
  });

  const existingPaths = new Set(files.map((file) => file.path));
  for (const generated of generatedRootToolingFiles(starter, versions)) {
    if (!existingPaths.has(generated.path)) files.push(generated);
  }
  files.sort((left, right) => left.path.localeCompare(right.path));

  if (!files.some((file) => file.path === "manifest.source.json")) {
    fail(`${starter.id} projection is missing manifest.source.json`);
  }
  if (
    starter.facets.includes("frontend") &&
    !files.some((file) => file.path === "frontend/package.json")
  ) {
    fail(`${starter.id} projection is missing frontend/package.json`);
  }
  if (
    starter.facets.includes("backend") &&
    !files.some((file) => file.path === "backend/Cargo.toml")
  ) {
    fail(`${starter.id} projection is missing backend/Cargo.toml`);
  }

  for (const file of files) assertPortableFile(starter, file);
  validateProjectedStarterIndependence(starter, files, versions.npm.keys());

  return {
    id: starter.id,
    name: starter.name,
    description: starter.description,
    category: starter.category,
    facets: [...starter.facets],
    tags: [...starter.tags],
    source: starter.source,
    templateParameters: (starter.templateParameters ?? []).map((parameter) => ({
      ...parameter,
    })),
    files,
  };
}

export function buildPublicStarterProjection() {
  const registry = loadRegistry();
  const versions = loadReleaseDependencyVersions();
  const starters = registry.starters.map((starter) =>
    projectOneStarter(starter, versions),
  );
  return {
    schemaVersion: 1,
    generatedFrom: [
      "examples/starter-registry.json",
      "examples/**",
      "examples/dependency-sources.json",
      "public package/crate manifests",
    ],
    dependencyVersions: versions.metadata,
    starters,
  };
}

export function publicStarterById(id) {
  const projection = buildPublicStarterProjection();
  return projection.starters.find((starter) => starter.id === id) ?? null;
}

function parseCliArgs(argv) {
  const result = { check: false, out: null, starter: null, json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === "--check") result.check = true;
    else if (value === "--json") result.json = true;
    else if (value === "--out") {
      result.out = argv[index + 1] ? path.resolve(argv[++index]) : null;
      if (!result.out) fail("--out requires a directory");
    } else if (value === "--starter") {
      result.starter = argv[index + 1] ?? null;
      index += 1;
      if (!result.starter) fail("--starter requires an ID");
    } else {
      fail(`unknown option '${value}'`);
    }
  }
  return result;
}

function selectedStarters(projection, starterId) {
  const starters = starterId
    ? projection.starters.filter((starter) => starter.id === starterId)
    : projection.starters;
  if (starterId && starters.length === 0)
    fail(`unknown starter '${starterId}'`);
  return starters;
}

function renderPackagedTemplatesReadme(starters) {
  const lines = [
    "# Plugmatica packaged starters",
    "",
    "> GENERATED. Do not edit this directory by hand.",
    "",
    "These files are the portable/public projection of the canonical examples under `examples/`.",
    "They are packaged with `@plugmatica/plugin-build` and materialized by `plugmatica create --template <id>`.",
    "Each starter includes its source licence notices in `LICENSE.txt`.",
    "",
    "Regenerate from the repository root:",
    "",
    "```bash",
    "pnpm examples:starters:templates:generate",
    "```",
    "",
    "Canonical starter IDs:",
    "",
    ...starters.map(
      (starter) => `- \`${starter.id}\` — ${starter.description}`,
    ),
    "",
  ];
  return `${lines.join("\n")}\n`;
}

function outputFiles(projection, starterId) {
  const starters = selectedStarters(projection, starterId);
  const files = new Map();
  for (const starter of starters) {
    for (const file of starter.files) {
      files.set(`${starter.id}/${file.path}`, file.content);
    }
  }
  files.set(
    "starter-projection.json",
    stableJson({
      schemaVersion: projection.schemaVersion,
      generatedFrom: projection.generatedFrom,
      dependencyVersions: projection.dependencyVersions,
      starters: starters.map(
        ({ files: starterFiles, source: _source, ...starter }) => ({
          ...starter,
          files: starterFiles.map((file) => file.path),
        }),
      ),
    }),
  );
  files.set("README.md", renderPackagedTemplatesReadme(starters));
  return files;
}

function walkOutputFiles(root) {
  const files = new Map();
  if (!fs.existsSync(root)) return files;
  const visit = (directory) => {
    for (const entry of fs
      .readdirSync(directory, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name))) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        visit(absolute);
        continue;
      }
      if (!entry.isFile()) continue;
      files.set(
        logical(path.relative(root, absolute)),
        fs.readFileSync(absolute, "utf8"),
      );
    }
  };
  visit(root);
  return files;
}

function checkMaterialized(projection, outputRoot, starterId) {
  const expected = outputFiles(projection, starterId);
  const actual = walkOutputFiles(outputRoot);
  const missing = [...expected.keys()].filter((file) => !actual.has(file));
  const extra = [...actual.keys()].filter((file) => !expected.has(file));
  const stale = [...expected.keys()].filter(
    (file) => actual.has(file) && actual.get(file) !== expected.get(file),
  );
  if (missing.length || extra.length || stale.length) {
    for (const file of missing)
      console.error(
        `Missing packaged starter file: ${logical(path.relative(ROOT, outputRoot))}/${file}`,
      );
    for (const file of extra)
      console.error(
        `Unexpected packaged starter file: ${logical(path.relative(ROOT, outputRoot))}/${file}`,
      );
    for (const file of stale)
      console.error(
        `Stale packaged starter file: ${logical(path.relative(ROOT, outputRoot))}/${file}`,
      );
    fail(
      `packaged starter projection is stale; run: pnpm examples:starters:templates:generate`,
    );
  }
}

function materialize(projection, outputRoot, starterId) {
  const files = outputFiles(projection, starterId);
  fs.rmSync(outputRoot, { recursive: true, force: true });
  fs.mkdirSync(outputRoot, { recursive: true });
  for (const [relative, content] of files) {
    const target = path.join(outputRoot, ...relative.split("/"));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
}

const invokedDirectly =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  try {
    const args = parseCliArgs(process.argv.slice(2));
    const projection = buildPublicStarterProjection();
    const selected = args.starter
      ? projection.starters.filter((starter) => starter.id === args.starter)
      : projection.starters;
    if (args.starter && selected.length === 0)
      fail(`unknown starter '${args.starter}'`);

    if (args.out && args.check)
      checkMaterialized(projection, args.out, args.starter);
    else if (args.out) materialize(projection, args.out, args.starter);
    if (args.json) {
      process.stdout.write(
        stableJson({
          ...projection,
          starters: selected,
        }),
      );
    } else {
      const fileCount = selected.reduce(
        (sum, starter) => sum + starter.files.length,
        0,
      );
      console.log(
        `Portable starter projection OK: ${selected.length} starter(s), ${fileCount} file(s), release-owned npm/crate versions.`,
      );
      if (args.out && args.check)
        console.log(`Packaged starter projection is current at ${args.out}.`);
      else if (args.out)
        console.log(`Materialized portable starter projection at ${args.out}.`);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
