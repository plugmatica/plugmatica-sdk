import fs from "node:fs";
import path from "node:path";

import {
  PLUGMATICA_FEDERATION_DEDUPE,
  plugmaticaFederationShared,
  type PlugmaticaFederationSharedEntry,
} from "./shared";

const ALWAYS_SHARED = new Set(["react", "react-dom"]);

const SHARED_ALIASES: Readonly<Record<string, readonly string[]>> = {
  "react-hook-form": ["react-hook-form/"],
  "@plugmatica/ui-kit": [
    "@plugmatica/ui-kit/host",
    "@plugmatica/ui-kit/semantic",
  ],
};

/** Resolved Module Federation policy for one independently installed plugin frontend. */
export type PlugmaticaRemoteFederationPolicy = {
  shared: Record<string, PlugmaticaFederationSharedEntry & { import?: false }>;
  dedupe: string[];
};

/**
 * Builds the remote-side federation policy from packages actually available to
 * the plugin frontend. The runtime host advertises the complete Plugmatica
 * share scope, but a remote must not ask Module Federation to prebuild a
 * fallback for a package the remote did not install.
 *
 * React and React DOM are invariant frontend requirements. Other shared
 * packages are enabled only when they resolve from the consumer project.
 */
export function plugmaticaRemoteFederationPolicy(
  frontendRoot: string,
): PlugmaticaRemoteFederationPolicy {
  const shared: PlugmaticaRemoteFederationPolicy["shared"] =
    plugmaticaFederationShared();
  const dedupe: string[] = [];

  for (const packageName of PLUGMATICA_FEDERATION_DEDUPE) {
    const include =
      ALWAYS_SHARED.has(packageName) ||
      canResolveFromFrontend(packageName, frontendRoot);

    if (include) {
      dedupe.push(packageName);
      continue;
    }

    delete shared[packageName];
    for (const alias of SHARED_ALIASES[packageName] ?? []) {
      delete shared[alias];
    }
  }

  // Data Viz owns a lazy private ECharts engine. A remote-local fallback
  // embeds that engine in the plugin's output even when it is never rendered.
  // The runtime host advertises the complete provider share (including Data
  // Viz); remote consumers keep the same singleton/version but never ship a
  // second renderer. Other shared packages retain their existing fallbacks.
  if (shared["@plugmatica/data-viz"]) {
    shared["@plugmatica/data-viz"] = {
      ...shared["@plugmatica/data-viz"],
      import: false,
    };
  }

  return { shared, dedupe };
}

function canResolveFromFrontend(
  packageName: string,
  frontendRoot: string,
): boolean {
  const candidates = [
    path.join(frontendRoot, "node_modules", packageName, "package.json"),
    path.join(
      path.dirname(frontendRoot),
      "node_modules",
      packageName,
      "package.json",
    ),
  ];
  if (candidates.some((candidate) => fs.existsSync(candidate))) return true;

  // npm/pnpm/yarn commonly hoist to workspace/consumer ancestors. Walk upward
  // without resolving from plugin-build itself, otherwise the tooling package's
  // own dependencies could accidentally become part of the remote contract.
  let current = frontendRoot;
  for (;;) {
    if (
      fs.existsSync(
        path.join(current, "node_modules", packageName, "package.json"),
      )
    ) {
      return true;
    }
    const parent = path.dirname(current);
    if (parent === current) return false;
    current = parent;
  }
}
