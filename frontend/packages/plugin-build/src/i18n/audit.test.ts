import { test as vitestTest } from "vitest";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { auditPluginI18n } from "./audit";
import { materializeLocaleFragments, readLocaleFragments } from "./fragments";

vitestTest("i18n — audit contracts", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "plugmatica-i18n-audit-"));
  const frontendRoot = path.join(root, "frontend");
  const sourceDir = path.join(frontendRoot, "src");
  const fragmentsDir = path.join(frontendRoot, "i18n-src", "en-GB");
  const localesDir = path.join(frontendRoot, "i18n");

  try {
    fs.mkdirSync(sourceDir, { recursive: true });
    fs.mkdirSync(fragmentsDir, { recursive: true });
    fs.writeFileSync(
      path.join(sourceDir, "Example.tsx"),
      `
import { usePluginI18n } from "@plugmatica/plugin-sdk";
export function Example() {
  const { t } = usePluginI18n();
  return <>{t("screen.description")}{t("screen.first")}{t("screen.second")}{t("screen.variant")}</>;
}
`,
    );
    fs.writeFileSync(
      path.join(fragmentsDir, "screen.json"),
      `${JSON.stringify(
        {
          "screen.description": "Description",
          "screen.first": "Create contact",
          "screen.second": "Create contact",
          "screen.variant": "Create Contact",
        },
        null,
        2,
      )}\n`,
    );
    fs.writeFileSync(
      path.join(fragmentsDir, "unused.json"),
      `${JSON.stringify({ "screen.unused": "Unused copy" }, null, 2)}\n`,
    );

    const outputs = materializeLocaleFragments({ frontendRoot, localesDir });
    assert.equal(outputs.length, 1);
    const runtimeCatalog = JSON.parse(
      fs.readFileSync(path.join(localesDir, "en-GB.json"), "utf8"),
    ) as Record<string, string>;
    assert.equal(runtimeCatalog["screen.description"], "Description");
    assert.equal(runtimeCatalog["screen.unused"], "Unused copy");

    const merged = readLocaleFragments(frontendRoot, "en-GB");
    assert.equal(merged?.files.length, 2);
    assert.equal(Object.keys(merged?.dictionary ?? {}).length, 5);

    const audit = auditPluginI18n({
      pluginKey: "example.audit",
      sourceDir,
      frontendRoot,
    });
    assert.deepEqual(audit.unusedKeys, ["screen.unused"]);
    assert.ok(
      audit.duplicateGroups.some(
        (group) =>
          group.message === "Create contact" &&
          group.keys.includes("screen.first") &&
          group.keys.includes("screen.second"),
      ),
    );
    assert.ok(
      audit.variantGroups.some((group) =>
        group.entries.some((entry) => entry.key === "screen.variant"),
      ),
    );
    assert.ok(
      audit.sharedCandidates.some(
        (candidate) =>
          candidate.localKey === "screen.description" &&
          candidate.sharedKey === "fields.description",
      ),
    );

    fs.writeFileSync(
      path.join(fragmentsDir, "duplicate.json"),
      `${JSON.stringify({ "screen.description": "Another value" }, null, 2)}\n`,
    );
    assert.throws(
      () => readLocaleFragments(frontendRoot, "en-GB"),
      /Duplicate i18n key 'screen\.description'/,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
