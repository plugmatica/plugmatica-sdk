import assert from "node:assert/strict";
import { ExtensionRegistrationCoordinator } from "./ExtensionRegistrationCoordinator";
import { test } from "vitest";

test("ExtensionRegistrationCoordinator runtime and contract behavior", async () => {
  const coordinator = new ExtensionRegistrationCoordinator();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  const first = coordinator.run(
    "plugmatica.customer@1.0.0:customer.tab",
    async () => {
      calls += 1;
      await gate;
    },
  );
  const second = coordinator.run(
    "plugmatica.customer@1.0.0:customer.tab",
    async () => {
      calls += 1;
    },
  );
  assert.equal(first, second);
  await Promise.resolve();
  assert.equal(calls, 1);
  release();
  await Promise.all([first, second]);
  assert.equal(coordinator.has("plugmatica.customer@1.0.0:customer.tab"), true);
  let failures = 0;
  await assert.rejects(
    coordinator.run("plugmatica.documents@1.0.0:documents.tab", async () => {
      failures += 1;
      throw new Error("registration failed");
    }),
    /registration failed/,
  );
  await Promise.resolve();
  assert.equal(
    coordinator.has("plugmatica.documents@1.0.0:documents.tab"),
    false,
  );
  await coordinator.run(
    "plugmatica.documents@1.0.0:documents.tab",
    async () => {
      failures += 1;
    },
  );
  assert.equal(failures, 2);
});
