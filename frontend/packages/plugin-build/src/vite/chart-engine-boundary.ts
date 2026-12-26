import fs from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";

/** Plugin-author import policy, not a security sandbox or a renderer share. */
export function forbidDirectChartEngineImports(frontendRoot: string): Plugin {
  const root = path.resolve(frontendRoot);
  return {
    name: "plugmatica-data-viz-boundary",
    enforce: "pre",
    resolveId(source, importer) {
      if (!importer || !path.isAbsolute(importer)) return null;
      const file = importer.split(/[?#]/, 1)[0]!;
      const relative = path.relative(root, file);
      if (
        relative === ".." ||
        relative.startsWith(`..${path.sep}`) ||
        path.isAbsolute(relative)
      )
        return null;
      const echarts = source === "echarts" || source.startsWith("echarts/");
      const zrender = source === "zrender" || source.startsWith("zrender/");
      if (echarts || zrender || source.startsWith("echarts-")) {
        // npm can install the platform renderer below the plugin's frontend
        // root, unlike the usual pnpm workspace symlink layout. Its own engine
        // imports are not plugin-author imports. Do not exempt arbitrary
        // dependencies or infer ownership from a substring in a file name.
        const owner = installedRendererOwner(root, relative, file);
        if (
          (owner === "@plugmatica/data-viz" && echarts) ||
          (owner === "echarts" && (echarts || zrender)) ||
          (owner === "zrender" && zrender)
        )
          return null;
        throw new Error(
          `[plugmatica] Plugin source must not import '${source}' directly. Use the strict @plugmatica/data-viz API so chart theming, accessibility and runtime compatibility remain platform-owned. Importer: ${file}`,
        );
      }
      if (
        source.startsWith("@plugmatica/data-viz/") &&
        source !== "@plugmatica/data-viz/styles.css"
      ) {
        throw new Error(
          `[plugmatica] Plugin source must not import private Data Viz subpath '${source}'. Import components and public types from '@plugmatica/data-viz'; only '@plugmatica/data-viz/styles.css' is a supported subpath. Importer: ${file}`,
        );
      }
      return null;
    },
  };
}

function installedRendererOwner(
  root: string,
  relative: string,
  file: string,
): string | undefined {
  const parts = relative.split(path.sep);
  // The innermost node_modules determines ownership even with nested npm
  // installs or pnpm's .pnpm/<version>/node_modules/<package> layout.
  const start = parts.lastIndexOf("node_modules") + 1;
  if (!start) return undefined;
  const end = start + (parts[start]?.startsWith("@") ? 2 : 1);
  const owner = parts.slice(start, end).join("/");
  if (
    owner !== "@plugmatica/data-viz" &&
    owner !== "echarts" &&
    owner !== "zrender"
  )
    return undefined;
  if (parts.length <= end) return undefined;
  try {
    const manifest = JSON.parse(
      fs.readFileSync(
        path.join(root, ...parts.slice(0, end), "package.json"),
        "utf8",
      ),
    );
    if (manifest.name === owner && fs.statSync(file).isFile()) return owner;
  } catch {
    // No real installed package at that location: do not grant an exemption.
  }
  return undefined;
}
