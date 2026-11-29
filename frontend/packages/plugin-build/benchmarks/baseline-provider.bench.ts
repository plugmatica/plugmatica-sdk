import { performance } from "node:perf_hooks";
import os from "node:os";
import path from "node:path";

import {
  RegistryContractBaselineProvider,
  resolveContractBaseline,
} from "../src/compatibility/providers";

const context = {
  pluginId: "plugmatica.benchmark",
  pluginVersion: "1.0.0",
  projectRoot: path.join(os.tmpdir(), "plugmatica-baseline-benchmark"),
  mode: "development" as const,
};

const noBaselineStarted = performance.now();
for (let iteration = 0; iteration < 10_000; iteration += 1) {
  await resolveContractBaseline({ context, providers: [] });
}
const noBaseline10kMs = performance.now() - noBaselineStarted;

const delayedRegistry = new RegistryContractBaselineProvider({
  endpoint: "https://registry.invalid/plugins/{pluginId}/contract",
  timeoutMs: 25,
  fetch: async (_input, init) => {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, 250);
      init?.signal?.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          reject(init.signal?.reason ?? new Error("aborted"));
        },
        { once: true },
      );
    });
    throw new Error("registry unavailable");
  },
});

const registryStarted = performance.now();
const resolution = await resolveContractBaseline({
  context,
  providers: [delayedRegistry],
});
const unavailableRegistryMs = performance.now() - registryStarted;

console.log(
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      noBaseline10kMs: round(noBaseline10kMs),
      unavailableRegistryMs: round(unavailableRegistryMs),
      resolution,
      note: "Contract Baseline providers execute in plugin-build tooling and are not imported by runtime rendering packages.",
    },
    null,
    2,
  ),
);

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
