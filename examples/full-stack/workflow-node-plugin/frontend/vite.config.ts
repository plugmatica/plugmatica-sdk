import { definePlugmaticaPluginConfig } from "@plugmatica/plugin-build/vite";

export default definePlugmaticaPluginConfig({
  exposes: { "./nodes/FormatLabel": "./src/nodes/FormatLabel.tsx" },
});
