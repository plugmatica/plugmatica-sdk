import { test as vitestTest } from "vitest";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { compilePluginSource } from "./analyze";
import { fixRedundantExtensionOverrides } from "./fix";

vitestTest("compiler — fix contracts", async () => {
  const dir = fs.mkdtempSync(
    path.join(os.tmpdir(), "plugmatica-extension-fix-"),
  );
  try {
    const file = path.join(dir, "ContactForm.tsx");
    fs.writeFileSync(
      file,
      `
import { Form } from "@plugmatica/ui-kit";

export function ContactForm() {
  return (
    <Form extension="contact.form" form={{} as any} onSubmit={() => undefined}>
      <Form.Input extension="email" name="email" />
      <Form.Input extension="legacy-email" name="billingEmail" />
    </Form>
  );
}
`,
    );

    const dryRun = fixRedundantExtensionOverrides({
      sourceDir: dir,
      dryRun: true,
    });
    assert.equal(dryRun.candidates, 1);
    assert.match(fs.readFileSync(file, "utf8"), /extension="email"/);

    const fixed = fixRedundantExtensionOverrides({ sourceDir: dir });
    assert.equal(fixed.candidates, 1);
    const source = fs.readFileSync(file, "utf8");
    assert.equal(source.includes('extension="email"'), false);
    assert.equal(source.includes('extension="legacy-email"'), true);

    const compiled = compilePluginSource(dir);
    assert.equal(
      compiled.issues.some(
        (issue) => issue.code === "redundant_extension_override",
      ),
      false,
    );
    assert.ok(compiled.nodes.some((node) => node.key === "contact.form.email"));
    assert.ok(
      compiled.nodes.some((node) => node.key === "contact.form.legacy-email"),
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
