import { createRequire } from "node:module";
import path from "node:path";

/**
 * The runtime used by @testing-library/react is the decisive renderer during
 * Vitest component tests. In this repository pnpm can install *two* independent
 * stores: root/node_modules and oss/node_modules. Package-local require() can
 * resolve the OSS React instance while Testing Library's native CommonJS
 * require() resolves the root one, even if their versions are identical.
 *
 * Derive every Vite-facing React/DOM alias from the *installed copy of Testing
 * Library*, not from the package-local react-dom/client path. This ensures the
 * React imported by TSX and its JSX transforms shares the hook dispatcher that
 * Testing Library actually sets during render(). No production bundler or
 * component import is changed.
 *
 * Native CJS requires inside external packages are not affected by aliases;
 * keep the matching server.deps.external boundary for the renderer and React.
 */
export function resolveReactVitestAliases(packageDirectory) {
  const packageRequire = createRequire(
    path.resolve(packageDirectory, "package.json"),
  );
  const testingLibraryRequire = createRequire(
    packageRequire.resolve("@testing-library/react"),
  );
  const rendererPath = testingLibraryRequire.resolve("react-dom/client");
  const rendererRequire = createRequire(rendererPath);

  return {
    // Deep entry points must be declared ahead of the broad react alias.
    "react/jsx-dev-runtime": rendererRequire.resolve("react/jsx-dev-runtime"),
    "react/jsx-runtime": rendererRequire.resolve("react/jsx-runtime"),
    "react-dom/client": rendererPath,
    // An explicit deep alias is essential: an alias for react-dom also matches
    // react-dom/server and otherwise rewrites it below index.js/server.
    "react-dom/server": testingLibraryRequire.resolve("react-dom/server"),
    "react-dom": testingLibraryRequire.resolve("react-dom"),
    react: rendererRequire.resolve("react"),
  };
}

/**
 * Native imports and Vite's runner must not each evaluate an independent copy
 * of the same physical React package. Covers classic and pnpm virtual stores.
 */
export const reactVitestExternalDependencies = [
  /[/\\]node_modules[/\\](?:\.pnpm[/\\][^/\\]+[/\\]node_modules[/\\])?react[/\\]/,
  /[/\\]node_modules[/\\](?:\.pnpm[/\\][^/\\]+[/\\]node_modules[/\\])?react-dom[/\\]/,
  /[/\\]node_modules[/\\](?:\.pnpm[/\\][^/\\]+[/\\]node_modules[/\\])?@testing-library[/\\]react[/\\]/,
];
