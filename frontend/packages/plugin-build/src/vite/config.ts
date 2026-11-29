import fs from "node:fs";
import path from "node:path";
import { federation } from "@module-federation/vite";
import react from "@vitejs/plugin-react";
import type {
  BuildOptions,
  PluginOption,
  ServerOptions,
  UserConfig,
} from "vite";

import { PLUGMATICA_FRONTEND_POLICY } from "../platformPolicy";
import type { PluginManifestLike } from "../types";
import {
  plugmaticaManifestPlugin,
  type PlugmaticaManifestPluginOptions,
} from "./manifest-plugin";
import { plugmaticaRemoteFederationPolicy } from "./remote-policy";
import { forbidDirectChartEngineImports } from "./chart-engine-boundary";

const VIRTUAL_ENTRY = "virtual:plugmatica-plugin-entry";
const RESOLVED_VIRTUAL_ENTRY = `\0${VIRTUAL_ENTRY}`;
const REMOTE_ENTRY = "remoteEntry.js";
const EXPECTED_ENTRY_POINT = `frontend/${REMOTE_ENTRY}`;

/** Supported configuration overrides for the Plugmatica Vite preset. */
export type PlugmaticaPluginConfigOptions = PlugmaticaManifestPluginOptions & {
  /** Plugin root containing manifest.source.json. Normally discovered upward from cwd. */
  root?: string;
  /** Explicit expose -> source mapping only for paths that cannot be inferred safely. */
  exposes?: Readonly<Record<`./${string}`, string>>;
  /** Additional ordinary Vite plugins. Plugmatica compiler/react/federation remain protected. */
  plugins?: readonly PluginOption[];
  /** Development-server settings owned by the consumer project. */
  server?: ServerOptions;
  /** Consumer aliases. Plugmatica dedupe invariants remain protected. */
  alias?: NonNullable<UserConfig["resolve"]>["alias"];
  /** Non-invariant build diagnostics/tuning. */
  build?: Pick<BuildOptions, "chunkSizeWarningLimit" | "reportCompressedSize">;
};

/**
 * Creates the supported Vite configuration for an independently developed Plugmatica plugin.
 *
 * `export default definePlugmaticaPluginConfig()` is intentionally sufficient:
 * identity, exposes, React, Module Federation and build invariants come from
 * `manifest.source.json` plus platform-owned compatibility policy.
 *
 * @param options - Optional project-specific overrides that do not replace Plugmatica invariants.
 * @returns A Vite configuration containing the Plugmatica compiler, React and Module Federation setup.
 *
 * @example
 * ```ts
 * import { definePlugmaticaPluginConfig } from "@plugmatica/plugin-build/vite";
 *
 * export default definePlugmaticaPluginConfig();
 * ```
 */
export function definePlugmaticaPluginConfig(
  options: PlugmaticaPluginConfigOptions = {},
): UserConfig {
  const pluginRoot = resolvePluginRoot(options.root);
  const frontendRoot = path.join(pluginRoot, "frontend");
  const manifestPath = path.resolve(
    pluginRoot,
    options.manifestPath ?? "manifest.source.json",
  );
  const manifest = readSourceManifest(manifestPath);
  const frontend = requireFrontendConfig(manifest, manifestPath);
  const moduleName = requiredString(
    frontend.moduleName,
    "frontend.moduleName",
    manifestPath,
  );
  const entryPoint = requiredString(
    frontend.entryPoint,
    "frontend.entryPoint",
    manifestPath,
  );

  if (normaliseArtifactPath(entryPoint) !== EXPECTED_ENTRY_POINT) {
    throw new Error(
      `[plugmatica] ${manifestPath} declares frontend.entryPoint '${entryPoint}', but the supported Vite preset emits '${EXPECTED_ENTRY_POINT}'. ` +
        "Keep artifact identity in the manifest and let @plugmatica/plugin-build/vite own the federation filename.",
    );
  }

  const federationPolicy = plugmaticaRemoteFederationPolicy(frontendRoot);

  const exposes = resolveExposes(
    frontendRoot,
    frontend.exposes,
    options.exposes,
    manifestPath,
  );

  return {
    root: frontendRoot,
    // Plugmatica remotes are Vite library-mode builds. Vite intentionally leaves
    // process.env.* references untouched in library mode, but browser remotes do
    // not have Node's `process` global. Inline the standard environment branch
    // for all plugin code and shared-package fallback chunks.
    define: {
      "process.env.NODE_ENV": JSON.stringify(
        process.env.NODE_ENV ?? "production",
      ),
    },
    plugins: [
      plugmaticaManifestPlugin({
        ...manifestPluginOptions(options),
        root: pluginRoot,
        manifestPath,
      }),
      react(),
      forbidDirectChartEngineImports(frontendRoot),
      virtualPluginEntry(),
      federation({
        name: moduleName,
        filename: REMOTE_ENTRY,
        dts: false,
        exposes,
        shared: federationPolicy.shared,
      }),
      ...(options.plugins ?? []),
    ],
    resolve: {
      dedupe: federationPolicy.dedupe,
      ...(options.alias ? { alias: options.alias } : {}),
    },
    ...(options.server ? { server: options.server } : {}),
    build: {
      outDir: path.join(frontendRoot, "dist"),
      target: PLUGMATICA_FRONTEND_POLICY.browserTarget,
      minify: false,
      cssCodeSplit: true,
      sourcemap: true,
      emptyOutDir: true,
      lib: {
        entry: VIRTUAL_ENTRY,
        formats: ["es"],
      },
      // Vite resolves lib.entry against root as a filesystem path. An explicit
      // bundler input preserves the virtual ID for virtualPluginEntry.resolveId.
      rolldownOptions: {
        input: VIRTUAL_ENTRY,
      },
      ...options.build,
    },
  };
}

function manifestPluginOptions(
  options: PlugmaticaPluginConfigOptions,
): PlugmaticaManifestPluginOptions {
  const {
    exposes: _exposes,
    plugins: _plugins,
    server: _server,
    alias: _alias,
    build: _build,
    ...manifestOptions
  } = options;
  return manifestOptions;
}

function resolvePluginRoot(explicit?: string): string {
  if (explicit) return path.resolve(explicit);

  let current = path.resolve(process.cwd());
  for (;;) {
    if (fs.existsSync(path.join(current, "manifest.source.json")))
      return current;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }

  throw new Error(
    "[plugmatica] Could not find manifest.source.json from the current directory. Run Vite from the plugin/frontend directory or pass { root }.",
  );
}

function readSourceManifest(file: string): PluginManifestLike {
  if (!fs.existsSync(file)) {
    throw new Error(`[plugmatica] Missing plugin source manifest: ${file}.`);
  }

  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as PluginManifestLike;
  } catch (error) {
    throw new Error(
      `[plugmatica] Failed to parse ${file}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

function requireFrontendConfig(
  manifest: PluginManifestLike,
  file: string,
): Record<string, unknown> {
  if (!manifest.frontend || typeof manifest.frontend !== "object") {
    throw new Error(
      `[plugmatica] ${file} has no frontend configuration. The Vite plugin preset is only for plugins that publish a frontend bundle.`,
    );
  }
  return manifest.frontend as Record<string, unknown>;
}

function requiredString(value: unknown, field: string, file: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`[plugmatica] ${file} must declare non-empty ${field}.`);
  }
  return value.trim();
}

function resolveExposes(
  frontendRoot: string,
  rawExposes: unknown,
  overrides: PlugmaticaPluginConfigOptions["exposes"],
  manifestPath: string,
): Record<string, string> {
  if (!Array.isArray(rawExposes) || rawExposes.length === 0) {
    throw new Error(
      `[plugmatica] ${manifestPath} must declare at least one frontend.exposes entry for a federated frontend plugin.`,
    );
  }

  const declared = rawExposes.map((value) => {
    if (typeof value !== "string" || !/^\.\/[A-Za-z0-9_./-]+$/.test(value)) {
      throw new Error(
        `[plugmatica] Invalid frontend.exposes value '${String(value)}' in ${manifestPath}. Exposes must look like './CustomerPage'.`,
      );
    }
    return value as `./${string}`;
  });
  const declaredSet = new Set(declared);

  for (const key of Object.keys(overrides ?? {})) {
    if (!declaredSet.has(key as `./${string}`)) {
      throw new Error(
        `[plugmatica] Vite expose override '${key}' is not declared in manifest.frontend.exposes. The manifest is the source of federation identity.`,
      );
    }
  }

  return Object.fromEntries(
    declared.map((expose) => [
      expose,
      overrides?.[expose]
        ? resolveExplicitExpose(frontendRoot, expose, overrides[expose]!)
        : inferExpose(frontendRoot, expose),
    ]),
  );
}

function resolveExplicitExpose(
  frontendRoot: string,
  expose: string,
  configured: string,
): string {
  const resolved = path.resolve(frontendRoot, configured);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    throw new Error(
      `[plugmatica] Explicit source for '${expose}' does not exist: ${resolved}.`,
    );
  }
  return resolved;
}

function inferExpose(frontendRoot: string, expose: string): string {
  const relative = expose.slice(2);
  const source = path.join(frontendRoot, "src", relative);
  const candidates = [
    `${source}.tsx`,
    `${source}.ts`,
    `${source}.jsx`,
    `${source}.js`,
    path.join(source, "index.tsx"),
    path.join(source, "index.ts"),
    path.join(source, "index.jsx"),
    path.join(source, "index.js"),
  ].filter(
    (candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile(),
  );

  if (candidates.length === 1) return candidates[0]!;
  if (candidates.length > 1) {
    throw new Error(
      `[plugmatica] Expose '${expose}' is ambiguous. Found ${candidates.map((item) => path.relative(frontendRoot, item)).join(", ")}. ` +
        "Keep only one conventional module or pass an explicit exposes override.",
    );
  }

  throw new Error(
    `[plugmatica] Could not infer a source module for '${expose}'. Expected frontend/src/${relative}.{tsx,ts,jsx,js} or frontend/src/${relative}/index.*. ` +
      `For an unusual layout use definePlugmaticaPluginConfig({ exposes: { "${expose}": "./src/path/to/module.tsx" } }).`,
  );
}

function virtualPluginEntry(): PluginOption {
  return {
    name: "plugmatica-virtual-plugin-entry",
    resolveId(id) {
      return id === VIRTUAL_ENTRY ? RESOLVED_VIRTUAL_ENTRY : null;
    },
    load(id) {
      return id === RESOLVED_VIRTUAL_ENTRY
        ? "// Plugmatica build entry; federated exposes are the real public modules.\nexport {};\n"
        : null;
    },
  };
}

function normaliseArtifactPath(value: string): string {
  return value.replace(/\\/g, "/").replace(/^\.\//, "");
}
