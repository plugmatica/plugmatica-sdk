import type * as Core from "@plugmatica/core-sdk";
import type { compilePluginSource } from "../../src/compiler/analyze";
import type { transformCompiledSource } from "../../src/compiler/transform";
import type { generateExtensionTargets } from "../../src/targets/generate";
export type ReplayApi = {
  core: typeof Core;
  compilePluginSource: typeof compilePluginSource;
  transformCompiledSource: typeof transformCompiledSource;
  generateExtensionTargets: typeof generateExtensionTargets;
};
export function semanticReplayCases(
  api: ReplayApi,
): Array<{ name: string; run(): unknown }>;
export function assertCanonicalReexports(
  core: typeof Core,
  canonical: Record<string, unknown>,
): string[];
