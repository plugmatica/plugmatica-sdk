#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const EXAMPLES_ROOT = path.join(ROOT, "examples");
const REGISTRY_PATH = path.join(EXAMPLES_ROOT, "starter-registry.json");
const README_PATH = path.join(EXAMPLES_ROOT, "README.md");
const CHECK = process.argv.includes("--check");

const CATEGORY_LABELS = new Map([
  ["frontend", "Frontend"],
  ["backend", "Backend"],
  ["full-stack", "Full stack"],
  ["localization", "Localization/resources"],
]);
const FACETS = new Set(["frontend", "backend", "localization"]);

function fail(message) {
  throw new Error(`[starter-catalogue] ${message}`);
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function relative(file) {
  return path.relative(ROOT, file).replaceAll(path.sep, "/");
}

function requireFile(file, starter, purpose) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    fail(`${starter.id} is missing ${purpose}: ${relative(file)}`);
  }
}

function validateRegistry(registry) {
  if (registry?.schemaVersion !== 1 || !Array.isArray(registry.starters)) {
    fail(
      "starter-registry.json must use schemaVersion 1 and contain a starters array",
    );
  }

  const ids = new Set();
  const sources = new Set();
  let previousOrder = -Infinity;

  for (const starter of registry.starters) {
    if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(starter.id ?? "")) {
      fail(`invalid starter id '${String(starter.id)}'`);
    }
    if (ids.has(starter.id)) fail(`duplicate starter id '${starter.id}'`);
    ids.add(starter.id);

    if (starter.starter !== true)
      fail(`${starter.id} must declare starter: true`);
    if (!CATEGORY_LABELS.has(starter.category)) {
      fail(
        `${starter.id} has unsupported category '${String(starter.category)}'`,
      );
    }
    if (!Number.isInteger(starter.order) || starter.order <= previousOrder) {
      fail(`${starter.id} order must be an increasing integer`);
    }
    previousOrder = starter.order;

    if (!Array.isArray(starter.facets) || starter.facets.length === 0) {
      fail(`${starter.id} must declare at least one facet`);
    }
    for (const facet of starter.facets) {
      if (!FACETS.has(facet))
        fail(`${starter.id} has unsupported facet '${facet}'`);
    }

    const expectedPrefix = "examples/";
    if (
      typeof starter.source !== "string" ||
      !starter.source.startsWith(expectedPrefix)
    ) {
      fail(
        `${starter.id} source must be a repository-relative examples/** path`,
      );
    }
    if (sources.has(starter.source))
      fail(`duplicate starter source '${starter.source}'`);
    sources.add(starter.source);

    const starterRoot = path.resolve(ROOT, starter.source);
    if (!starterRoot.startsWith(`${EXAMPLES_ROOT}${path.sep}`)) {
      fail(`${starter.id} source escapes examples/: ${starter.source}`);
    }
    if (
      !fs.existsSync(starterRoot) ||
      !fs.statSync(starterRoot).isDirectory()
    ) {
      fail(`${starter.id} source does not exist: ${starter.source}`);
    }

    const manifestPath = path.join(starterRoot, "manifest.source.json");
    requireFile(manifestPath, starter, "source manifest");
    const manifest = readJson(manifestPath);
    for (const field of ["key", "name", "version"]) {
      if (typeof manifest[field] !== "string" || !manifest[field].trim()) {
        fail(`${starter.id} manifest must declare non-empty ${field}`);
      }
    }

    const manifestFacets = ["frontend", "backend", "localization"].filter(
      (facet) => manifest[facet] != null,
    );
    const declared = [...starter.facets].sort();
    const actual = [...manifestFacets].sort();
    if (JSON.stringify(declared) !== JSON.stringify(actual)) {
      fail(
        `${starter.id} facets ${JSON.stringify(declared)} do not match manifest facets ${JSON.stringify(actual)}`,
      );
    }

    if (starter.facets.includes("frontend")) {
      const frontend = path.join(starterRoot, "frontend");
      requireFile(
        path.join(frontend, "package.json"),
        starter,
        "frontend/package.json",
      );
      requireFile(
        path.join(frontend, "tsconfig.json"),
        starter,
        "frontend/tsconfig.json",
      );
      requireFile(
        path.join(frontend, "vite.config.ts"),
        starter,
        "frontend/vite.config.ts",
      );
      const pkg = readJson(path.join(frontend, "package.json"));
      if (!pkg.scripts?.build || !pkg.scripts?.typecheck) {
        fail(
          `${starter.id} frontend package must expose build and typecheck scripts`,
        );
      }
      const exposes = manifest.frontend?.exposes;
      if (!Array.isArray(exposes) || exposes.length === 0) {
        fail(
          `${starter.id} frontend manifest must declare at least one expose`,
        );
      }
    }

    if (starter.facets.includes("backend")) {
      requireFile(
        path.join(starterRoot, "backend", "Cargo.toml"),
        starter,
        "backend/Cargo.toml",
      );
      requireFile(
        path.join(starterRoot, "backend", "src", "lib.rs"),
        starter,
        "backend/src/lib.rs",
      );
    }

    if (starter.facets.includes("localization")) {
      const resources = manifest.localization?.resources;
      if (!Array.isArray(resources) || resources.length === 0) {
        fail(`${starter.id} localization manifest must declare resources`);
      }
      for (const resource of resources) {
        if (typeof resource.path !== "string" || !resource.path) {
          fail(`${starter.id} localization resource has no path`);
        }
        requireFile(
          path.join(starterRoot, resource.path),
          starter,
          `localization resource '${resource.path}'`,
        );
      }
    }
  }

  return registry.starters;
}

function renderReadme(starters) {
  const lines = [
    "# Plugmatica verified starter examples",
    "",
    "`examples/` is the canonical source for Plugmatica plugin starters. These fixtures stay repository-native so CI can compile and test them; the public CLI/docs/MCP projection will materialize portable copies that use published packages and crates.",
    "",
    "Starters demonstrate **package/facet shapes**, not different plugin types. A Plugmatica plugin is one package with optional frontend, backend, localization/resource and extension/composition capabilities.",
    "",
    "> `starter-registry.json` owns the stable starter IDs and metadata consumed by developer tooling. Do not add a separate hand-maintained starter catalogue elsewhere.",
    "",
  ];

  for (const [category, label] of CATEGORY_LABELS) {
    const items = starters.filter((starter) => starter.category === category);
    if (items.length === 0) continue;
    lines.push(
      `## ${label}`,
      "",
      "| Starter ID | Canonical source | Facets | What it demonstrates |",
      "| --- | --- | --- | --- |",
    );
    for (const starter of items) {
      const facets = starter.facets.join(" + ");
      lines.push(
        `| \`${starter.id}\` | \`${starter.source}\` | ${facets} | ${starter.description} |`,
      );
    }
    lines.push("");
  }

  lines.push(
    "## Source-of-truth rule",
    "",
    "When a starter needs to change, update its canonical fixture under `examples/` first. Generated CLI templates, documentation examples and Developer MCP records must be projected from these fixtures and verified for drift; they must not become independent implementations.",
    "",
    "Other application plugins are **not** the source for `plugmatica create --template` starters.",
    "",
    "## Plugin independence in public starters",
    "",
    "The standalone `backend-entities` starter uses only its own entity owner for typed references and augmentation. The `backend-composition` starter deliberately extends Customer through a **versioned runtime manifest dependency** and public text contracts; it does not import another plugin's package, generated types or source. Providers never enumerate their extenders. The source-less starter projector checks this boundary and rejects plugin-package references across npm dependency groups and source imports.",
    "",
    "## Portable public projection",
    "",
    "Repository fixtures use public npm ranges and SDK-local Cargo paths where that improves development fidelity. `examples/scripts/public-starter-projection.mjs` converts every registered starter into the source-less public form using versions owned by `examples/dependency-sources.json` and the current public package/crate manifests.",
    "",
    "```bash",
    "node examples/scripts/public-starter-projection.mjs --check",
    "pnpm examples:starters:templates:generate",
    "```",
    "",
    "The projection check rejects `workspace:*`, local npm links, Plugmatica Cargo source paths and repository-only plugin build/tool commands. Docs and Developer MCP consume this same projection rather than rewriting examples independently.",
    "",
    "Starter source uses the repository's [licensing scheme](../LICENSE); projected templates carry their applicable full licence texts in `LICENSE.txt`.",
    "",
  );

  return `${lines.join("\n")}\n`;
}

const registry = readJson(REGISTRY_PATH);
const starters = validateRegistry(registry);
const expected = renderReadme(starters);

if (CHECK) {
  if (
    !fs.existsSync(README_PATH) ||
    fs.readFileSync(README_PATH, "utf8") !== expected
  ) {
    console.error(
      "examples/README.md is stale; run node examples/scripts/starter-catalogue.mjs",
    );
    process.exit(1);
  }
  console.log(`Starter catalogue OK: ${starters.length} canonical starters.`);
} else {
  fs.writeFileSync(README_PATH, expected);
  console.log(
    `Generated examples/README.md from ${starters.length} canonical starters.`,
  );
}
