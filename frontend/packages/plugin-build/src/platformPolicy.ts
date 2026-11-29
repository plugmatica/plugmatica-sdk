/**
 * Release-branch compatibility policy shared by plugin scaffolding, Vite
 * federation configuration and toolchain verification.
 */
export const PLUGMATICA_FRONTEND_POLICY = {
  node: { minimumMajor: 22 },
  packageManagers: { npm: 10, pnpm: 9, yarn: 4 },
  browserTarget: "es2022",
  typescript: "^5.9.3",
  packages: {
    react: "^19.0.0",
    "react-dom": "^19.0.0",
    "react-hook-form": "^7.71.1",
    "@xyflow/react": "^12.11.6",
    "@tanstack/react-query": "^5.90.21",
    "@module-federation/enhanced": "2.9.4",
    "@module-federation/vite": "^1.25.1",
    vite: "^8.0.12",
    vitest: "^4.0.18",
    "@plugmatica/core-sdk": "^0.1.0",
    "@plugmatica/i18n": "^0.1.0",
    "@plugmatica/plugin-sdk": "^0.1.0",
    "@plugmatica/plugin-query": "^0.1.0",
    "@plugmatica/blocks": "^0.1.0",
    "@plugmatica/ui-kit": "^0.1.0",
    "@plugmatica/data-viz": "^0.1.0",
    "@plugmatica/graph": "^0.1.0",
    "@plugmatica/plugin-build": "^0.1.0",
    "@plugmatica/plugin-testing": "^0.1.0",
  },
} as const;

/** Type of the release-branch frontend/toolchain compatibility policy. */
export type PlugmaticaFrontendPolicy = typeof PLUGMATICA_FRONTEND_POLICY;
