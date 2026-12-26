export type PluginBuildCliOptionType = "string" | "boolean";

export type PluginBuildCliOptionSpec = {
  name: string;
  type: PluginBuildCliOptionType;
  description: string;
  valueName?: string;
  required?: boolean;
  defaultValue?: string | boolean;
  choices?: readonly string[];
};

export type PluginBuildCliPositionalSpec = {
  name: string;
  description: string;
  required?: boolean;
};

export type PluginBuildCliCommandSpec = {
  id: string;
  path: readonly string[];
  summary: string;
  description?: string;
  positionals?: readonly PluginBuildCliPositionalSpec[];
  options?: readonly PluginBuildCliOptionSpec[];
  examples?: readonly string[];
};

export const PLUGIN_BUILD_CLI_NAME = "plugmatica";
export const PLUGIN_BUILD_CLI_ALIASES = ["plugmatica-plugin-build"] as const;

const sourceManifestOption = {
  name: "manifest",
  type: "string",
  valueName: "path",
  description: "Path to manifest.source.json.",
  required: true,
} as const satisfies PluginBuildCliOptionSpec;

const sourceDirectoryOption = {
  name: "src",
  type: "string",
  valueName: "directory",
  description: "Path to the plugin frontend source directory.",
  required: true,
} as const satisfies PluginBuildCliOptionSpec;

const jsonOutputOption = {
  name: "json-out",
  type: "string",
  valueName: "path",
  description: "Write the structured result as JSON to this path.",
} as const satisfies PluginBuildCliOptionSpec;

const projectRootOption = {
  name: "project-root",
  type: "string",
  valueName: "directory",
  description:
    "Plugin project root. Defaults to the source-manifest directory.",
} as const satisfies PluginBuildCliOptionSpec;

const defaultManifestOption = {
  name: "manifest",
  type: "string",
  valueName: "path",
  description: "Path to manifest.source.json.",
  defaultValue: "manifest.source.json",
} as const satisfies PluginBuildCliOptionSpec;

const frontendSourceOption = {
  name: "src",
  type: "string",
  valueName: "directory",
  description:
    "Frontend source directory. Defaults to frontend/src beside the source manifest.",
} as const satisfies PluginBuildCliOptionSpec;

const backendRootOption = {
  name: "root",
  type: "string",
  valueName: "directory",
  description: "Plugin package root.",
  defaultValue: ".",
} as const satisfies PluginBuildCliOptionSpec;

const backendManifestOption = {
  name: "manifest",
  type: "string",
  valueName: "path",
  description: "Source manifest path relative to the plugin root.",
  defaultValue: "manifest.source.json",
} as const satisfies PluginBuildCliOptionSpec;

const descriptorOutOption = {
  name: "descriptor-out",
  type: "string",
  valueName: "path",
  description: "Generated backend descriptor path relative to the plugin root.",
  defaultValue: "backend/descriptor.json",
} as const satisfies PluginBuildCliOptionSpec;

const previousDescriptorOption = {
  name: "previous-descriptor",
  type: "string",
  valueName: "path",
  description:
    "Previous descriptor used for explicit schema-upgrade validation.",
} as const satisfies PluginBuildCliOptionSpec;

const describeBinOption = {
  name: "describe-bin",
  type: "string",
  valueName: "path",
  description: "Override the public plugmatica-plugin-describe executable.",
} as const satisfies PluginBuildCliOptionSpec;

const assembledPackageOption = {
  name: "package",
  type: "string",
  valueName: "directory",
  description: "Assembled package directory.",
  defaultValue: "dist/plugin",
} as const satisfies PluginBuildCliOptionSpec;

const devProjectOption = {
  name: "project",
  type: "string",
  valueName: "name",
  description: "Docker Compose project name.",
  defaultValue: "plugmatica-plugin-dev",
} as const satisfies PluginBuildCliOptionSpec;

const repositoryBaselineOption = {
  name: "repository-baseline",
  type: "string",
  valueName: "path",
  description:
    "Repository Contract Baseline path relative to the project root.",
} as const satisfies PluginBuildCliOptionSpec;

const graphJsonOutputOption = {
  name: "graph-json-out",
  type: "string",
  valueName: "path",
  description: "Write the contract graph as JSON.",
} as const satisfies PluginBuildCliOptionSpec;

const graphMermaidOutputOption = {
  name: "graph-mermaid-out",
  type: "string",
  valueName: "path",
  description: "Write the contract graph as Mermaid source.",
} as const satisfies PluginBuildCliOptionSpec;

const defaultLocaleOption = {
  name: "default-locale",
  type: "string",
  valueName: "locale",
  description: "Default locale used for generated localization content.",
  defaultValue: "en-GB",
} as const satisfies PluginBuildCliOptionSpec;

const localesDirOption = {
  name: "locales-dir",
  type: "string",
  valueName: "directory",
  description: "Override the plugin localization directory.",
} as const satisfies PluginBuildCliOptionSpec;

const contractComparisonOptions = [
  sourceDirectoryOption,
  sourceManifestOption,
  projectRootOption,
  {
    name: "baseline",
    type: "string",
    valueName: "path",
    description: "Explicit Contract Baseline file.",
  },
  {
    name: "git-tag",
    type: "string",
    valueName: "tag",
    description: "Resolve a Contract Baseline from a Git tag.",
  },
  {
    name: "git-baseline",
    type: "string",
    valueName: "path",
    description: "Baseline path inside the selected Git tag.",
  },
  {
    ...repositoryBaselineOption,
    description: "Repository Contract Baseline path.",
  },
  {
    name: "no-repository-baseline",
    type: "boolean",
    description: "Do not use the repository Contract Baseline provider.",
  },
  {
    name: "registry-url",
    type: "string",
    valueName: "url",
    description:
      "Registry endpoint used to resolve a published Contract Baseline.",
  },
  {
    name: "registry-cache",
    type: "string",
    valueName: "directory",
    description: "Registry Contract Baseline cache directory.",
  },
  {
    name: "registry-name",
    type: "string",
    valueName: "name",
    description: "Registry name recorded in baseline provenance.",
  },
  {
    name: "installed-baseline",
    type: "string",
    valueName: "paths",
    description:
      "Comma-separated candidate Contract Baseline files from installed plugins.",
  },
  {
    name: "publish",
    type: "boolean",
    description: "Use publish-mode compatibility rules.",
  },
  {
    name: "offline",
    type: "boolean",
    description: "Do not perform network baseline resolution.",
  },
  {
    name: "strict",
    type: "boolean",
    description:
      "Fail when the resulting compatibility report contains breaking changes.",
  },
  jsonOutputOption,
  {
    name: "no-devtools-report",
    type: "boolean",
    description:
      "Do not write the default frontend/generated/compatibility-report.json artifact.",
  },
] as const satisfies readonly PluginBuildCliOptionSpec[];

export const PLUGIN_BUILD_CLI_SPEC = [
  {
    id: "templates",
    path: ["templates"],
    summary: "List canonical Plugmatica plugin starters.",
    description:
      "Lists the verified starter templates packaged with @plugmatica/plugin-build. Use --json for IDE, CI and AI-agent discovery including required template parameters.",
    options: [
      {
        name: "json",
        type: "boolean",
        description:
          "Emit the canonical starter catalogue as machine-readable JSON.",
      },
    ],
    examples: ["plugmatica templates", "plugmatica templates --json"],
  },
  {
    id: "create",
    path: ["create"],
    summary: "Create a Plugmatica plugin from a verified starter.",
    description:
      "Materializes a portable public projection of a canonical example and personalizes package identity. Select a canonical starter using --template or list available starters with plugmatica templates.",
    positionals: [
      {
        name: "directory",
        description: "Directory in which the plugin package will be created.",
        required: true,
      },
    ],
    options: [
      {
        name: "template",
        type: "string",
        valueName: "id",
        description:
          "Canonical starter ID. Defaults to frontend-minimal; run 'plugmatica templates' to list IDs.",
      },
      {
        name: "plugin-key",
        type: "string",
        valueName: "key",
        description:
          "Plugin key. Defaults to an example.* key derived from the directory name.",
      },
      {
        name: "name",
        type: "string",
        valueName: "name",
        description: "Human-readable plugin name.",
      },
      {
        name: "description",
        type: "string",
        valueName: "text",
        description: "Plugin description written to the source manifest.",
      },
      {
        name: "author",
        type: "string",
        valueName: "name",
        description: "Plugin author written to the source manifest.",
      },
      {
        name: "module-name",
        type: "string",
        valueName: "name",
        description:
          "Module Federation module name for frontend-bearing templates.",
      },
      {
        name: "target-surface",
        type: "string",
        valueName: "surface",
        description:
          "Public UI surface type for the frontend-extension capability target.",
      },
      {
        name: "target-key",
        type: "string",
        valueName: "key",
        description:
          "Public semantic surface key for the frontend-extension capability target.",
      },
      {
        name: "target-point",
        type: "string",
        valueName: "point",
        description:
          "Public extension point for the frontend-extension capability target.",
      },
      {
        name: "target-contract-id",
        type: "string",
        valueName: "id",
        description:
          "Versioned public UI contract identifier for the frontend-extension starter.",
      },
      {
        name: "target-contract-version",
        type: "string",
        valueName: "range",
        description:
          "Compatible public UI contract version range (defaults to ^1.0.0).",
      },
      {
        name: "provider-key",
        type: "string",
        valueName: "key",
        description:
          "Public provider capability key for the frontend-provider-event starter.",
      },
      {
        name: "provider-contract-id",
        type: "string",
        valueName: "id",
        description: "Versioned public provider contract identifier.",
      },
      {
        name: "provider-contract-version",
        type: "string",
        valueName: "range",
        description:
          "Compatible public provider contract version range (defaults to ^1.0.0).",
      },
      {
        name: "event-key",
        type: "string",
        valueName: "key",
        description:
          "Public event capability key for the frontend-provider-event starter.",
      },
      {
        name: "event-contract-id",
        type: "string",
        valueName: "id",
        description: "Versioned public event contract identifier.",
      },
      {
        name: "event-contract-version",
        type: "string",
        valueName: "range",
        description:
          "Compatible public event contract version range (defaults to ^1.0.0).",
      },
      {
        name: "force",
        type: "boolean",
        description:
          "Replace a non-empty destination directory instead of refusing to overwrite it.",
      },
    ],
    examples: [
      "plugmatica create ./my-plugin --template frontend-minimal",
      'plugmatica create ./orders --template full-stack-minimal --plugin-key acme.orders --name "Orders"',
      "plugmatica create ./customer-extension --template frontend-extension --target-surface tabs --target-key customer.detail.related --target-point items --target-contract-id plugmatica.ui.tabs",
    ],
  },
  {
    id: "build",
    path: ["build"],
    summary:
      "Compile plugin source and generate manifest/build-time artifacts.",
    description:
      "Runs the semantic compiler and writes the generated runtime manifest plus optional typed targets, compatibility contract, docs, graph and devtools artifacts.",
    options: [
      defaultManifestOption,
      frontendSourceOption,
      {
        name: "out",
        type: "string",
        valueName: "path",
        description:
          "Generated manifest output path. Defaults to manifest.json beside the source manifest.",
      },
      {
        name: "backend-descriptor",
        type: "string",
        valueName: "path",
        description:
          "Optional backend descriptor to merge into build validation.",
      },
      {
        name: "fail-on-warnings",
        type: "boolean",
        description: "Treat compiler warnings as build failures.",
      },
      {
        name: "fix-i18n",
        type: "boolean",
        description:
          "Rewrite eligible raw UI strings into generated localization keys before compiling.",
      },
      defaultLocaleOption,
      localesDirOption,
      {
        name: "allow-raw-strings",
        type: "boolean",
        description:
          "Do not fail the build when raw user-visible strings remain.",
      },
      {
        name: "no-targets",
        type: "boolean",
        description: "Do not emit typed extension targets.",
      },
      {
        name: "targets-out",
        type: "string",
        valueName: "directory",
        description: "Override the generated typed-target output directory.",
      },
      {
        name: "no-current-contract",
        type: "boolean",
        description: "Do not emit the Current Extension Contract.",
      },
      {
        name: "current-contract-out",
        type: "string",
        valueName: "path",
        description: "Override the Current Extension Contract output path.",
      },
      {
        name: "devtools",
        type: "boolean",
        description: "Emit extension diagnostics for developer tooling.",
      },
      {
        name: "devtools-out",
        type: "string",
        valueName: "path",
        description:
          "Override the extension devtools diagnostics output path and enable the artifact.",
      },
      {
        name: "no-docs",
        type: "boolean",
        description: "Do not emit generated extension developer documentation.",
      },
      {
        name: "docs-out",
        type: "string",
        valueName: "directory",
        description:
          "Override the generated extension documentation directory.",
      },
      {
        name: "graph",
        type: "boolean",
        description: "Emit the extension contract graph.",
      },
      {
        name: "graph-out",
        type: "string",
        valueName: "directory",
        description:
          "Override the extension graph output directory and enable graph generation.",
      },
    ],
    examples: [
      "plugmatica build --manifest manifest.source.json --src frontend/src",
      "plugmatica build --fix-i18n --fail-on-warnings",
    ],
  },
  {
    id: "backend-build",
    path: ["backend", "build"],
    summary: "Compile a backend facet to WASM and generate its descriptor.",
    description:
      "Runs Cargo against the generated starter/project, copies the cdylib WASM to backend.entryPoint, then invokes the public plugmatica-plugin-describe tool. No Plugmatica source checkout is required.",
    options: [
      backendRootOption,
      backendManifestOption,
      {
        name: "cargo-manifest",
        type: "string",
        valueName: "path",
        description: "Backend Cargo manifest path relative to the plugin root.",
        defaultValue: "backend/Cargo.toml",
      },
      {
        name: "target",
        type: "string",
        valueName: "triple",
        description: "Rust target used for the backend guest.",
        defaultValue: "wasm32-unknown-unknown",
      },
      {
        name: "profile",
        type: "string",
        valueName: "profile",
        description: "Cargo build profile for the backend guest.",
        choices: ["release", "debug"],
        defaultValue: "release",
      },
      descriptorOutOption,
      previousDescriptorOption,
      describeBinOption,
    ],
    examples: [
      "plugmatica backend build",
      "plugmatica backend build --previous-descriptor ./previous-descriptor.json",
    ],
  },
  {
    id: "backend-describe",
    path: ["backend", "describe"],
    summary: "Generate the backend descriptor from an existing plugin WASM.",
    description:
      "Invokes the public plugmatica-plugin-describe binary against backend.entryPoint (or --wasm) and writes backend/descriptor.json by default.",
    options: [
      backendRootOption,
      backendManifestOption,
      {
        name: "wasm",
        type: "string",
        valueName: "path",
        description:
          "WASM path. Defaults to backend.entryPoint from the source manifest.",
      },
      descriptorOutOption,
      previousDescriptorOption,
      describeBinOption,
    ],
    examples: [
      "plugmatica backend describe",
      "plugmatica backend describe --wasm backend/plugin.wasm --previous-descriptor previous.json",
    ],
  },
  {
    id: "package",
    path: ["package"],
    summary:
      "Assemble the built facets/resources into one runtime plugin package.",
    description:
      "Creates the immutable runtime package directory from public build outputs. Frontend projects should run their normal Vite build first; backend projects should run 'plugmatica backend build' first.",
    options: [
      { ...backendRootOption, description: "Plugin source package root." },
      backendManifestOption,
      {
        name: "generated-manifest",
        type: "string",
        valueName: "path",
        description: "Frontend compiler-generated manifest path.",
        defaultValue: "manifest.json",
      },
      {
        name: "frontend-dist",
        type: "string",
        valueName: "directory",
        description: "Built frontend output directory.",
        defaultValue: "frontend/dist",
      },
      {
        name: "backend-descriptor",
        type: "string",
        valueName: "path",
        description: "Generated backend descriptor path.",
        defaultValue: "backend/descriptor.json",
      },
      {
        name: "out",
        type: "string",
        valueName: "directory",
        description: "Assembled package output directory.",
        defaultValue: "dist/plugin",
      },
    ],
    examples: [
      "plugmatica package",
      "plugmatica package --out ./dist/orders-plugin",
    ],
  },
  {
    id: "install",
    path: ["install"],
    summary:
      "Install an assembled plugin into a runtime/dev-target bundle root.",
    description:
      "Copies a validated assembled package to <bundle-root>/<plugin-key>/<version>. Use --bundle-root or PLUGMATICA_PLUGIN_BUNDLE_ROOT to select the target.",
    options: [
      assembledPackageOption,
      {
        name: "bundle-root",
        type: "string",
        valueName: "directory",
        description:
          "Runtime/dev-target plugin bundle root. Falls back to PLUGMATICA_PLUGIN_BUNDLE_ROOT.",
      },
    ],
    examples: [
      "plugmatica install --bundle-root /srv/plugmatica/runtime-plugins",
      "PLUGMATICA_PLUGIN_BUNDLE_ROOT=./runtime-plugins plugmatica install",
    ],
  },
  {
    id: "dev-up",
    path: ["dev", "up"],
    summary:
      "Start the source-less local Plugmatica plugin development target.",
    description:
      "Runs the packaged Docker Compose target using published Runtime API, Runtime Shell and Keycloak images. No Plugmatica source checkout is required.",
    options: [devProjectOption],
    examples: [
      "plugmatica dev up",
      "PLUGMATICA_DEV_RUNTIME_IMAGE=ghcr.io/plugmatica/runtime-api:beta plugmatica dev up",
    ],
  },
  {
    id: "dev-status",
    path: ["dev", "status"],
    summary: "Show the local Plugmatica plugin development target status.",
    options: [devProjectOption],
    examples: ["plugmatica dev status"],
  },
  {
    id: "dev-install",
    path: ["dev", "install"],
    summary:
      "Install and hot-reconcile a packaged plugin in the local development target.",
    description:
      "Validates the assembled package, copies it into the Runtime API container and calls the authenticated plugin reconciliation endpoint. Development mode permits same-version refreshes.",
    options: [
      assembledPackageOption,
      devProjectOption,
      {
        name: "runtime-url",
        type: "string",
        valueName: "url",
        description:
          "Runtime API base URL. Defaults to the configured local dev-target port.",
      },
      {
        name: "keycloak-url",
        type: "string",
        valueName: "url",
        description:
          "Keycloak base URL. Defaults to the configured local dev-target port.",
      },
      {
        name: "username",
        type: "string",
        valueName: "username",
        description: "Development administrator username.",
        defaultValue: "plugmatica-admin",
      },
      {
        name: "password",
        type: "string",
        valueName: "password",
        description: "Development administrator password.",
        defaultValue: "plugmatica-dev-admin",
      },
    ],
    examples: [
      "plugmatica dev install",
      "plugmatica dev install --package ./dist/plugin",
    ],
  },
  {
    id: "dev-logs",
    path: ["dev", "logs"],
    summary: "Show logs from the local Plugmatica plugin development target.",
    options: [
      devProjectOption,
      {
        name: "service",
        type: "string",
        valueName: "service",
        description:
          "Optional Compose service, for example runtime-api or runtime-shell.",
      },
      {
        name: "follow",
        type: "boolean",
        description: "Follow log output until interrupted.",
      },
    ],
    examples: [
      "plugmatica dev logs --service runtime-api",
      "plugmatica dev logs --follow",
    ],
  },
  {
    id: "dev-stop",
    path: ["dev", "stop"],
    summary:
      "Stop the local Plugmatica plugin development target without deleting data.",
    options: [devProjectOption],
    examples: ["plugmatica dev stop"],
  },
  {
    id: "dev-reset",
    path: ["dev", "reset"],
    summary:
      "Delete local Plugmatica plugin development target containers and data.",
    options: [devProjectOption],
    examples: ["plugmatica dev reset"],
  },
  {
    id: "contract-init",
    path: ["contract", "init"],
    summary:
      "Create the repository Contract Baseline from the current plugin contract.",
    options: [
      sourceDirectoryOption,
      sourceManifestOption,
      projectRootOption,
      repositoryBaselineOption,
    ],
    examples: [
      "plugmatica contract init --src frontend/src --manifest manifest.source.json",
    ],
  },
  {
    id: "contract-check",
    path: ["contract", "check"],
    summary: "Compare the current contract with available Contract Baselines.",
    options: contractComparisonOptions,
    examples: [
      "plugmatica contract check --src frontend/src --manifest manifest.source.json --strict",
    ],
  },
  {
    id: "contract-diff",
    path: ["contract", "diff"],
    summary:
      "Render the current compatibility difference against available Contract Baselines.",
    description:
      "Uses the same baseline resolution and report model as contract check; add --strict when the diff must fail on breaking changes.",
    options: contractComparisonOptions,
    examples: [
      "plugmatica contract diff --src frontend/src --manifest manifest.source.json --baseline ./previous.contract.json",
    ],
  },
  {
    id: "contract-update",
    path: ["contract", "update"],
    summary:
      "Replace the repository Contract Baseline with the current plugin contract.",
    options: [
      sourceDirectoryOption,
      sourceManifestOption,
      projectRootOption,
      repositoryBaselineOption,
    ],
    examples: [
      "plugmatica contract update --src frontend/src --manifest manifest.source.json",
    ],
  },
  {
    id: "contract-history",
    path: ["contract", "history"],
    summary:
      "Generate release-history compatibility visualisations from Contract Baselines.",
    options: [
      {
        name: "baselines",
        type: "string",
        valueName: "paths",
        description:
          "Comma-separated Contract Baseline files in release-history order.",
        required: true,
      },
      {
        name: "out",
        type: "string",
        valueName: "directory",
        description:
          "Output directory for Markdown, Mermaid and JSON history artifacts.",
        defaultValue: "frontend/generated/contract-history",
      },
    ],
    examples: [
      "plugmatica contract history --baselines v1.contract.json,v2.contract.json --out frontend/generated/contract-history",
    ],
  },
  {
    id: "workflow-inspect",
    path: ["workflow", "inspect"],
    summary:
      "Inspect Workflow backend/UI facets in an assembled plugin package.",
    description:
      "Offline package audit. Supply an API registry JSON snapshot to compare effective backend actions; actual browser loading must be tested separately.",
    options: [
      {
        ...assembledPackageOption,
        description:
          "Assembled package directory containing manifest.json (default dist/plugin).",
      },
      {
        name: "registry-json",
        type: "string",
        valueName: "path",
        description:
          "Saved /api/workflow-node-types API response for the intended scope and locale.",
      },
      {
        name: "require-ui",
        type: "boolean",
        description:
          "Require catalog/editor/presentation for every packaged action (backend-only actions are otherwise allowed).",
      },
      jsonOutputOption,
    ],
    examples: [
      "plugmatica workflow inspect --package dist/plugin --require-ui",
      "plugmatica workflow inspect --package dist/plugin --registry-json effective-nodes.json --json-out inspection.json",
    ],
  },
  {
    id: "inspect",
    path: ["inspect"],
    summary: "Inspect the compiled plugin contract and dependency graph.",
    options: [
      sourceDirectoryOption,
      sourceManifestOption,
      jsonOutputOption,
      graphJsonOutputOption,
      graphMermaidOutputOption,
    ],
    examples: [
      "plugmatica inspect --src frontend/src --manifest manifest.source.json",
    ],
  },
  {
    id: "extensions",
    path: ["extensions"],
    summary: "List the plugin's compiled extension inventory.",
    options: [
      sourceDirectoryOption,
      sourceManifestOption,
      jsonOutputOption,
      graphJsonOutputOption,
      graphMermaidOutputOption,
    ],
    examples: [
      "plugmatica extensions --src frontend/src --manifest manifest.source.json",
    ],
  },
  {
    id: "extensions-fix",
    path: ["extensions", "fix"],
    summary: "Remove compiler-proven redundant extension overrides.",
    description:
      "Removes only extension props whose public key is identical to the compiler-derived semantic identity. Intentional ABI overrides are left unchanged.",
    options: [
      defaultManifestOption,
      frontendSourceOption,
      {
        name: "dry-run",
        type: "boolean",
        description: "Report safe removals without changing source files.",
      },
    ],
    examples: [
      "plugmatica extensions fix --manifest manifest.source.json --dry-run",
      "plugmatica extensions fix --manifest manifest.source.json",
    ],
  },
  {
    id: "protocol-verify",
    path: ["protocol", "verify"],
    summary:
      "Verify frontend protocol constants against the Rust backend contract.",
    options: [
      {
        name: "backend-root",
        type: "string",
        valueName: "directory",
        description:
          "Backend workspace root containing the canonical Rust protocol source.",
        required: true,
      },
      jsonOutputOption,
    ],
    examples: ["plugmatica protocol verify --backend-root ../../backend"],
  },
  {
    id: "boundaries-check",
    path: ["boundaries", "check"],
    summary: "Audit public frontend package dependency boundaries.",
    options: [
      { ...backendRootOption, description: "Frontend packages root to audit." },
    ],
    examples: ["plugmatica boundaries check --root ."],
  },
  {
    id: "i18n-doctor",
    path: ["i18n", "doctor"],
    summary:
      "Audit plugin translation ownership, duplication and catalogue drift.",
    description:
      "Reports unused default-locale keys, exact duplicate copy, case/punctuation variants and messages that can use canonical $common vocabulary. The command is advisory unless --strict is supplied.",
    options: [
      defaultManifestOption,
      frontendSourceOption,
      { ...defaultLocaleOption, description: "Default locale to audit." },
      {
        ...localesDirOption,
        description: "Override the runtime localization directory.",
      },
      {
        name: "strict",
        type: "boolean",
        description:
          "Return a failing exit code when housekeeping findings remain.",
      },
      jsonOutputOption,
    ],
    examples: [
      "plugmatica i18n doctor --manifest manifest.source.json",
      "plugmatica i18n doctor --manifest manifest.source.json --strict --json-out ./i18n-audit.json",
    ],
  },
  {
    id: "i18n-fix",
    path: ["i18n", "fix"],
    summary: "Convert eligible raw plugin UI strings into localization keys.",
    options: [
      defaultManifestOption,
      frontendSourceOption,
      {
        ...defaultLocaleOption,
        description: "Default locale receiving generated strings.",
      },
      {
        ...localesDirOption,
        description: "Override the localization directory.",
      },
      {
        name: "dry-run",
        type: "boolean",
        description: "Report rewrites without changing source or locale files.",
      },
    ],
    examples: ["plugmatica i18n fix --manifest manifest.source.json --dry-run"],
  },
  {
    id: "release-check",
    path: ["release", "check"],
    summary:
      "Audit public package release policy and built declaration dependencies.",
    options: [
      { ...backendRootOption, description: "Repository root to audit." },
    ],
    examples: ["plugmatica release check --root ."],
  },
] as const satisfies readonly PluginBuildCliCommandSpec[];
