import fs from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";

import {
  compilePluginSource,
  transformCompiledSource,
  type PluginCompilerResult,
} from "../compiler";
import {
  compilerPageRoutesFromManifest,
  formatScanIssues,
  generatePluginManifest,
  type GeneratePluginManifestOptions,
} from "../generate";

/** Configuration accepted by the Plugmatica semantic compiler Vite plugin. */
export type PlugmaticaManifestPluginOptions = Omit<
  GeneratePluginManifestOptions,
  "sourceDir" | "manifestPath" | "outputPath" | "compilerResult"
> & {
  /** Plugin root containing the source manifest and frontend directory. */
  root?: string;
  /** Frontend source directory. Defaults to `frontend/src` below the plugin root. */
  sourceDir?: string;
  /** Source manifest path. Defaults to `manifest.source.json` below the plugin root. */
  manifestPath?: string;
  /** Generated runtime manifest path. Defaults to `manifest.json` below the plugin root. */
  outputPath?: string;
};

/**
 * Creates the Plugmatica frontend compiler Vite integration.
 *
 * One source-tree compilation feeds both manifest generation and module
 * transforms. The transform serialises resolved IR keys; it never re-derives
 * identity from runtime values or historical state.
 *
 * @param options - Manifest/compiler generation paths and feature options.
 * @returns A Vite plugin that compiles Plugmatica semantic metadata before normal transforms.
 */
export function plugmaticaManifestPlugin(
  options: PlugmaticaManifestPluginOptions = {},
): Plugin {
  let viteRoot = process.cwd();
  let viteCommand: "serve" | "build" = "build";
  let compiled: PluginCompilerResult | null = null;
  let devtoolsArtifactPath: string | null = null;

  const paths = () => {
    const root = path.resolve(options.root ?? path.join(viteRoot, ".."));
    return {
      root,
      sourceDir: path.resolve(root, options.sourceDir ?? "frontend/src"),
      manifestPath: path.resolve(
        root,
        options.manifestPath ?? "manifest.source.json",
      ),
      outputPath: path.resolve(root, options.outputPath ?? "manifest.json"),
    };
  };

  const run = () => {
    const resolved = paths();
    const sourceManifest = JSON.parse(
      fs.readFileSync(resolved.manifestPath, "utf8"),
    ) as Record<string, unknown>;
    compiled = compilePluginSource(resolved.sourceDir, {
      pageRoutes: compilerPageRoutesFromManifest(sourceManifest),
    });
    const result = generatePluginManifest({
      sourceDir: resolved.sourceDir,
      manifestPath: resolved.manifestPath,
      outputPath: resolved.outputPath,
      failOnWarnings: options.failOnWarnings,
      backendDescriptorPath: options.backendDescriptorPath,
      compilerResult: compiled,
      targets: options.targets,
      currentContract: options.currentContract,
      devtools: options.devtools ?? { emit: viteCommand === "serve" },
      docs: options.docs,
      graph: options.graph,
      i18n: options.i18n,
    });

    devtoolsArtifactPath = result.devtoolsArtifactPath ?? null;

    for (const issue of result.issues) {
      if (issue.severity === "warning") {
        console.warn(formatScanIssues([issue]));
      }
    }

    console.info(
      `[plugmatica] compiled ${result.surfaceCount} extension surface(s), ` +
        `${result.compilerResult.nodes.length} semantic node(s) and ` +
        `${result.i18nMessageCount} i18n reference(s) in ${result.outputPath}`,
    );
    return resolved;
  };

  const ensureCurrentCompilation = (id: string, code: string) => {
    const absolute = path.resolve(stripViteQuery(id));
    let file = compiled?.files.find(
      (candidate) => path.resolve(candidate.absoluteFile) === absolute,
    );
    if (!file || file.sourceText !== code) {
      run();
      file = compiled?.files.find(
        (candidate) => path.resolve(candidate.absoluteFile) === absolute,
      );
    }
    if (file && file.sourceText !== code) {
      throw new Error(
        `[plugmatica] source for '${absolute}' changed before the compiler transform. ` +
          "Plugmatica must run as an enforce:'pre' compiler so manifest and runtime metadata use the same source snapshot.",
      );
    }
    return file ?? null;
  };

  return {
    name: "plugmatica-frontend-compiler",
    enforce: "pre",
    configResolved(config) {
      viteRoot = config.root;
      viteCommand = config.command;
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const requestPath = request.url?.split("?", 1)[0];
        if (requestPath === "/__plugmatica/devtools/extensions.json") {
          try {
            if (!devtoolsArtifactPath || !fs.existsSync(devtoolsArtifactPath)) {
              run();
            }
            if (!devtoolsArtifactPath || !fs.existsSync(devtoolsArtifactPath)) {
              response.statusCode = 404;
              response.end();
              return;
            }
            response.setHeader(
              "Content-Type",
              "application/json; charset=utf-8",
            );
            response.setHeader("Cache-Control", "no-store");
            response.end(fs.readFileSync(devtoolsArtifactPath, "utf8"));
            return;
          } catch (error) {
            response.statusCode = 500;
            response.setHeader(
              "Content-Type",
              "application/json; charset=utf-8",
            );
            response.end(
              JSON.stringify({
                error: error instanceof Error ? error.message : String(error),
              }),
            );
            return;
          }
        }

        if (requestPath === "/__plugmatica/devtools/compatibility.json") {
          const compatibilityPath = path.join(
            paths().root,
            "frontend/generated/compatibility-report.json",
          );
          if (!fs.existsSync(compatibilityPath)) {
            response.statusCode = 404;
            response.end();
            return;
          }
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          response.setHeader("Cache-Control", "no-store");
          response.end(fs.readFileSync(compatibilityPath, "utf8"));
          return;
        }

        next();
      });
    },
    buildStart() {
      run();
    },
    transform(code, id) {
      const cleanId = stripViteQuery(id);
      if (!/\.(tsx|jsx)$/.test(cleanId)) return null;
      const resolved = paths();
      const absolute = path.resolve(cleanId);
      const relative = path.relative(resolved.sourceDir, absolute);
      if (relative.startsWith("..") || path.isAbsolute(relative)) return null;

      const file = ensureCurrentCompilation(cleanId, code);
      if (!file || file.nodes.every((node) => !node.runtime)) return null;

      return {
        code: transformCompiledSource(code, file),
        map: null,
      };
    },
    handleHotUpdate(context) {
      const resolved = paths();
      const sourceRelative = path.relative(resolved.sourceDir, context.file);
      const frontendRoot = path.join(resolved.root, "frontend");
      const i18nRelative = path.relative(
        path.join(frontendRoot, "i18n"),
        context.file,
      );
      const fragmentsRelative = path.relative(
        path.join(frontendRoot, "i18n-src"),
        context.file,
      );
      const sourceChanged =
        !sourceRelative.startsWith("..") &&
        !path.isAbsolute(sourceRelative) &&
        /\.(tsx|jsx)$/.test(context.file);
      const localeChanged = [i18nRelative, fragmentsRelative].some(
        (relative) =>
          !relative.startsWith("..") &&
          !path.isAbsolute(relative) &&
          context.file.endsWith(".json"),
      );

      if (sourceChanged || localeChanged) run();
    },
  };
}

function stripViteQuery(id: string): string {
  const index = id.indexOf("?");
  return index >= 0 ? id.slice(0, index) : id;
}
