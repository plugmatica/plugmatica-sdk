// Physical dependency identity shared by owner-local and integrated checks.
// No source aliases or bundler deduplication are applied by this read-only probe.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

export const DEPENDENCIES = ["react", "react-dom", "react-hook-form"];

function declared(manifest, dependency) {
  return [
    "dependencies",
    "devDependencies",
    "peerDependencies",
    "optionalDependencies",
  ].some((field) => Object.hasOwn(manifest[field] ?? {}, dependency));
}

function modulePackage(entry, expectedName) {
  let directory = path.dirname(entry);
  while (true) {
    const candidate = path.join(directory, "package.json");
    if (fs.existsSync(candidate)) {
      const manifest = JSON.parse(fs.readFileSync(candidate, "utf8"));
      if (manifest.name === expectedName)
        return { version: manifest.version ?? "?", directory };
    }
    const parent = path.dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  throw Error(`Cannot find package manifest for ${expectedName} from ${entry}`);
}

export function probeOwner(root, owner) {
  const manifestPath = path.join(root, owner, "package.json");
  if (!fs.existsSync(manifestPath)) return null;
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const requireFromOwner = createRequire(manifestPath);
  const packages = {};
  for (const dependency of DEPENDENCIES) {
    if (!declared(manifest, dependency)) continue;
    try {
      const entry = fs.realpathSync(requireFromOwner.resolve(dependency));
      const info = modulePackage(entry, dependency);
      packages[dependency] = {
        entry,
        version: info.version,
        directory: fs.realpathSync(info.directory),
      };
    } catch (error) {
      packages[dependency] = { error: String(error?.message ?? error) };
    }
  }
  // The JSX renderer's native CommonJS imports must use the same React as
  // source components; this catches split installs even when versions match.
  if (declared(manifest, "@testing-library/react")) {
    try {
      const libraryEntry = fs.realpathSync(
        requireFromOwner.resolve("@testing-library/react"),
      );
      const rendererEntry = fs.realpathSync(
        createRequire(libraryEntry).resolve("react-dom/client"),
      );
      const rendererReact = fs.realpathSync(
        createRequire(rendererEntry).resolve("react"),
      );
      packages.rendererReact = { entry: rendererReact };
    } catch (error) {
      packages.rendererReact = { error: String(error?.message ?? error) };
    }
  }
  return { owner, packages };
}

export function auditDependencyIdentity(root, owners) {
  const observations = owners
    .map((owner) => probeOwner(root, owner))
    .filter(Boolean);
  const issues = [];
  for (const dependency of DEPENDENCIES) {
    const present = observations.filter((o) => o.packages[dependency]);
    const missing = present.filter((o) => o.packages[dependency].error);
    for (const o of missing)
      issues.push(`${o.owner}: cannot resolve declared ${dependency}`);
    const installed = present.filter((o) => !o.packages[dependency].error);
    const locations = new Set(
      installed.map((o) => o.packages[dependency].directory),
    );
    if (locations.size > 1) {
      const versions = [
        ...new Set(installed.map((o) => o.packages[dependency].version)),
      ]
        .sort()
        .join(", ");
      issues.push(
        `${dependency} is installed from ${locations.size} physical package roots (versions: ${versions})`,
      );
    }
  }
  for (const o of observations) {
    const { react, rendererReact } = o.packages;
    if (rendererReact?.error)
      issues.push(`${o.owner}: cannot resolve renderer's native React`);
    else if (
      react?.entry &&
      rendererReact?.entry &&
      react.entry !== rendererReact.entry
    ) {
      issues.push(
        `${o.owner}: component React and Testing Library renderer React differ`,
      );
    }
  }
  return { root, observations, issues };
}
