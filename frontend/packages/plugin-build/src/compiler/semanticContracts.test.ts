import { test } from "vitest";
import * as core from "@plugmatica/core-sdk";
import { compilePluginSource } from "./analyze";
import { transformCompiledSource } from "./transform";
import { generateExtensionTargets } from "../targets/generate";
import { semanticReplayCases } from "../../scripts/release/semantic-replay-cases.mjs";

// The native suite runs the shared compiler/semantic contract cases.
for (const { name, run } of semanticReplayCases({
  core,
  compilePluginSource,
  transformCompiledSource,
  generateExtensionTargets,
})) {
  test(`semantic contract: ${name}`, async () => {
    await run();
  }, 30_000);
}
