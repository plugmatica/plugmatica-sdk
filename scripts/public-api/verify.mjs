// Compare against the accepted standalone SDK baseline.
// Upstream source signatures are owned by UI, not re-extracted from .d.ts.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildPublicApiSurface,
  surfaceDigest,
  loadTypeScript,
} from "./public-api-extractor.mjs";
import {
  diffSurface,
  surfaceFromBaseline,
  changeFingerprint,
  affectedVersions,
} from "./public-api-changes.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const baselinePath = path.join(root, "release/api-baseline.json");
const baseline = JSON.parse(fs.readFileSync(baselinePath, "utf8"));
const policyPath = path.join(root, "release/api-policy.json");
const prior = surfaceFromBaseline(baseline);
assert.equal(
  surfaceDigest(prior),
  baseline.surfaceDigest,
  "SDK baseline digest mismatch",
);
const upstreamName = "@plugmatica/semantic-contracts";
const upstream = baseline.upstreamSemanticContract;
assert.equal(
  surfaceDigest({ npm: { [upstreamName]: upstream } }),
  baseline.upstreamSemanticDigest,
  "Upstream API snapshot digest mismatch",
);
const pin = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"))
  .devDependencies[upstreamName];
assert.equal(
  pin,
  upstream.version,
  "Review the upstream semantic API snapshot before updating the SDK pin",
);
const mode = process.argv[2] ?? "--installed";
assert(
  process.argv.length <= 3 &&
    ["--installed", "--source-only", "--rust-only"].includes(mode),
  "Usage: verify.mjs [--source-only|--rust-only]",
);
if (mode === "--installed") {
  const ts = loadTypeScript(path.join(root, "package.json"));
  const directory = fs.realpathSync(
    path.join(root, "node_modules", upstreamName),
  );
  assert(
    directory.startsWith(
      path.join(fs.realpathSync(root), "node_modules") + path.sep,
    ),
    "Canonical semantic dependency must be the SDK registry installation",
  );
  const manifest = JSON.parse(
    fs.readFileSync(path.join(directory, "package.json"), "utf8"),
  );
  assert.equal(manifest.name, upstreamName);
  assert.equal(manifest.version, pin);
  const types = fs.realpathSync(
    path.resolve(directory, manifest.exports["."].types),
  );
  assert(
    types.startsWith(directory + path.sep),
    "Semantic declarations escape package",
  );
  const program = ts.createProgram([types], {
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
  });
  const checker = program.getTypeChecker(),
    source = program.getSourceFile(types);
  const symbol = source && checker.getSymbolAtLocation(source);
  assert(symbol, "Installed semantic declaration entrypoint must be a module");
  assert.deepEqual(
    checker
      .getExportsOfModule(symbol)
      .map((x) => x.name)
      .sort(),
    Object.keys(upstream.entryPoints["."].symbols).sort(),
    "Installed semantic declaration export roster differs from the approved upstream API",
  );
} else if (mode === "--source-only") {
  console.log(
    "Source diagnostic: upstream source signatures come from the reviewed snapshot; installed semantic declaration acceptance NOT_RUN.",
  );
}
const rustOnly = mode === "--rust-only";
const current = buildPublicApiSurface(root, {
  requireTypeScript: !rustOnly,
  includeTypeScript: !rustOnly,
  onTypeScript: (version) =>
    console.log(`API extractor TypeScript: ${version}`),
  releasePolicyPath: policyPath,
  typescriptPackageJsonPath: path.join(root, "package.json"),
  canonicalTypeScriptSnapshots: {
    [upstreamName]: {
      file: baselinePath,
      symbols: upstream.entryPoints["."].symbols,
    },
  },
});
const expected = rustOnly ? { ...prior, npm: {} } : prior;
assert.equal(Object.keys(current.npm).length, rustOnly ? 0 : 6);
assert.equal(Object.keys(current.crates).length, 5);
const changes = diffSurface(expected, current);
if (changes.length) {
  console.error(
    JSON.stringify(
      {
        fingerprint: changeFingerprint(changes),
        targets: affectedVersions(changes, current),
        changes,
      },
      null,
      2,
    ),
  );
  throw new Error(
    "SDK public API drift; review changes against the accepted baseline.",
  );
}
console.log(
  `SDK public API compatibility PASS (${rustOnly ? "5 Rust library crates" : "6 npm packages, 5 Rust library crates"}; ${mode}).`,
);
