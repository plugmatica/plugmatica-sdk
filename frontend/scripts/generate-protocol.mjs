/** SDK Core projection command; UI owns its separately pinned semantic projection. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const frontendRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const producerRoot = path.resolve(frontendRoot, "../backend/rust");
const { renderProtocol, sha256, writeOrCheck } = await import(
  pathToFileURL(path.join(producerRoot, "scripts/export-protocol-artifact.mjs"))
    .href
);
const args = { check: false, coreOnly: true };
for (let i = 0; i < process.argv.slice(2).length; i++) {
  const argv = process.argv.slice(2),
    arg = argv[i];
  if (arg === "--check") args.check = true;
  else if (arg === "--core-only") args.coreOnly = true;
  else if (arg === "--backend-root") {
    const value = argv[++i];
    if (!value || value.startsWith("--"))
      throw new Error("--backend-root requires a path.");
    args.backendRoot = value;
  } else if (!arg.startsWith("--") && !args.backendRoot) args.backendRoot = arg;
  else throw new Error(`Unknown option: ${arg}`);
}
const backendRoot = path.resolve(args.backendRoot ?? producerRoot);
const metadataFile = [
  path.join(backendRoot, "crates/plugin-manifest/protocol-metadata.json"),
  path.join(
    backendRoot,
    "backend/crates/plugin-manifest/protocol-metadata.json",
  ),
].find(fs.existsSync);
if (!metadataFile)
  throw new Error(`protocol-metadata.json not found below ${backendRoot}`);
const metadataText = fs.readFileSync(metadataFile, "utf8");
const projections = renderProtocol(JSON.parse(metadataText));
writeOrCheck(
  path.join(frontendRoot, "packages/core-sdk/src/generated/protocol.ts"),
  projections.core,
  args.check,
);
console.log(
  `${args.coreOnly ? "Core protocol" : "Core/UI protocol parity"} ${args.check ? "verified" : "generated"}.`,
);
