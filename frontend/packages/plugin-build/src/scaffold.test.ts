import { test as vitestTest } from "vitest";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  assertSupportedPackageManager,
  createPluginScaffold,
  listPluginTemplates,
  type PluginScaffoldOptions,
} from "./scaffold";

vitestTest("scaffold contracts", async () => {
  assert.throws(
    () => assertSupportedPackageManager("npm/9.9.0 node/v22"),
    /npm 10\+/,
  );
  assert.doesNotThrow(() =>
    assertSupportedPackageManager("pnpm/9.0.0 node/v22"),
  );

  const templates = await listPluginTemplates();
  assert.equal(templates.length, 12);
  assert.deepEqual(
    templates.map((template) => template.id),
    [
      "frontend-minimal",
      "frontend-entity",
      "frontend-extension",
      "frontend-provider-event",
      "backend-minimal",
      "backend-entities",
      "backend-operations",
      "backend-capabilities",
      "backend-composition",
      "full-stack-minimal",
      "full-stack-workflow-node",
      "localization-fr-fr",
    ],
  );

  const root = await mkdtemp(join(tmpdir(), "plugmatica-create-"));
  for (const template of templates) {
    const pluginKey = `acme.${template.id.replaceAll("-", ".")}`;
    const destination = join(root, template.id);
    const result = await createPluginScaffold({
      directory: destination,
      template: template.id,
      pluginKey,
      name: `Test ${template.name}`,
      description: `Portable ${template.id} starter`,
      author: "Template test",
      ...compositionOptions(template.id),
    });

    const starterLicence = await readFile(
      join(destination, "LICENSE.txt"),
      "utf8",
    );
    assert.match(starterLicence, /Copyright \(c\) Plugmatica contributors/);
    assert.match(
      starterLicence,
      /Permission is hereby granted, free of charge/,
    );
    assert.equal(
      starterLicence.includes("END OF TERMS AND CONDITIONS"),
      template.facets.includes("backend"),
    );

    assert.equal(result.template, template.id);
    assert.equal(Object.hasOwn(result, "profile"), false);
    assert.equal(result.pluginKey, pluginKey);
    assert.equal(result.facets.frontend, template.facets.includes("frontend"));
    assert.equal(result.facets.backend, template.facets.includes("backend"));
    assert.equal(
      result.facets.localization,
      template.facets.includes("localization"),
    );

    const manifest = JSON.parse(
      await readFile(join(destination, "manifest.source.json"), "utf8"),
    );
    assert.equal(manifest.key, pluginKey);
    assert.equal(manifest.name, `Test ${template.name}`);
    assert.equal(manifest.description, `Portable ${template.id} starter`);
    assert.equal(manifest.author, "Template test");
    // Validate authored-version/derived-style ownership for EVERY scaffold,
    // not a fixed list of frontend template source filenames.
    assert.equal(manifest.manifestVersion, undefined);
    assert.equal(manifest.protocolVersion, undefined);
    if (template.facets.includes("frontend")) {
      assert.equal(manifest.frontend.styles, undefined);
    }
    if (template.facets.includes("frontend")) {
      assert.equal(
        manifest.frontend.moduleName,
        pluginKey.replace(/[^a-zA-Z0-9_]/g, "_"),
      );
    }

    // A starter page that targets its own application must declare that app
    // locally. Otherwise the compiler treats the page as a cross-plugin shell
    // contribution and correctly requires a plugin dependency.
    if (template.id === "full-stack-minimal") {
      const ownedApps = new Set(
        (manifest.shell?.apps ?? []).map((app: { key: string }) => app.key),
      );
      assert.ok(
        ownedApps.size > 0,
        "full-stack starter must declare its shell app",
      );
      for (const page of manifest.shell?.pages ?? []) {
        assert.ok(
          ownedApps.has(page.appKey),
          `full-stack page '${page.key}' must reference a locally declared app`,
        );
      }
      // The starter must prove an actual frontend -> installed backend request,
      // not merely ship an empty Rust registry beside a static React page.
      const backend = await readFile(
        join(destination, "backend/src/lib.rs"),
        "utf8",
      );
      const native = await readFile(
        join(destination, "backend/tests/basic.rs"),
        "utf8",
      );
      const page = await readFile(
        join(destination, "frontend/src/Page.tsx"),
        "utf8",
      );
      assert.match(backend, /route_with_access\(Method::Get, "\/hello"/);
      assert.ok(
        backend.includes(`${pluginKey}:acceptance.probe`),
        "scaffold must personalize its declared Variable owner",
      );
      assert.match(backend, /"\/required-variable"/);
      assert.match(native, /full_stack_hello_is_declared_and_executes/);
      assert.ok(
        native.includes(pluginKey),
        "full-stack native test must use the personalized plugin identity",
      );
      assert.match(page, /usePluginApi/);
      assert.match(page, /api\s*\.get<Greeting>\("\/hello"\)/);
    }

    if (template.id === "backend-entities") {
      // The starter must remain self-contained after scaffold identity
      // personalization: neither parent refs nor entity augmentations may
      // silently point back at the canonical example owner or Customer.
      const rust = await readFile(
        join(destination, "backend/src/lib.rs"),
        "utf8",
      );
      assert.ok(
        rust.includes(
          `#[plugin_entity_ref(plugin = "${pluginKey}", entity = "customer")]`,
        ),
      );
      assert.ok(rust.includes(`plugin: "${pluginKey}".to_string()`));
      assert.doesNotMatch(
        rust,
        /"plugmatica\.example-entities"|"plugmatica\.customer"/,
      );
      assert.deepEqual(manifest.dependencies.plugins, []);
    }

    if (template.id === "full-stack-workflow-node") {
      const definition = await readFile(
        join(destination, "frontend/src/nodes/FormatLabel.tsx"),
        "utf8",
      );
      const rust = await readFile(
        join(destination, "backend/src/lib.rs"),
        "utf8",
      );
      const action = `${pluginKey}:action:format-label`;
      assert.ok(definition.includes(`nodeType: "${action}"`));
      assert.ok(rust.includes(`const NODE_TYPE: &str = "${action}"`));
      assert.equal(manifest.frontend.exposes[0], "./nodes/FormatLabel");
      const frontendPackage = JSON.parse(
        await readFile(join(destination, "frontend/package.json"), "utf8"),
      );
      assert.ok(
        frontendPackage.dependencies["@plugmatica/blocks"]?.startsWith("^"),
      );
      assert.ok(
        frontendPackage.dependencies["@plugmatica/i18n"]?.startsWith("^"),
      );
      assert.ok(
        frontendPackage.dependencies["@plugmatica/plugin-sdk"]?.startsWith("^"),
      );
      assert.ok(frontendPackage.dependencies["react-hook-form"]);
      assert.equal(manifest.dependencies.plugins.length, 0);
    }

    const rootPackage = JSON.parse(
      await readFile(join(destination, "package.json"), "utf8"),
    );
    assert.equal(
      rootPackage.devDependencies?.["@plugmatica/plugin-build"],
      "^0.1.1",
    );
    assert.equal(rootPackage.scripts?.["plugin:package"], "plugmatica package");
    assert.equal(rootPackage.scripts?.["plugin:install"], "plugmatica install");
    if (template.facets.includes("backend")) {
      assert.equal(
        rootPackage.scripts?.["backend:build"],
        "plugmatica backend build",
      );
      assert.match(
        String(rootPackage.scripts?.build),
        /plugmatica backend build/,
      );
      if (template.facets.includes("frontend")) {
        // A frontend build must read this plugin's completed backend descriptor.
        // Building the frontend first produces a stale, empty descriptor-owned
        // manifest projection which the packager correctly rejects.
        assert.equal(
          rootPackage.scripts?.build,
          "plugmatica backend build && pnpm --dir frontend run build",
          `${template.id} must generate its backend descriptor before its frontend manifest`,
        );
      }

      const cargoToml = await readFile(
        join(destination, "backend", "Cargo.toml"),
        "utf8",
      );
      const crateName = pluginKey
        .replace(/[^a-zA-Z0-9_-]/g, "-")
        .replace(/^-+|-+$/g, "");
      assert.match(cargoToml, new RegExp(`name = "${crateName}"`));

      const basicTest = join(destination, "backend", "tests", "basic.rs");
      try {
        const testSource = await readFile(basicTest, "utf8");
        if (testSource.includes("register_plugin")) {
          assert.match(
            testSource,
            new RegExp(`use ${crateName.replaceAll("-", "_")}::`),
            `${template.id} native test must import the personalized backend crate`,
          );
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }

    for (const file of await textFiles(destination)) {
      const content = await readFile(file, "utf8");
      assert.doesNotMatch(content, /\{\{[A-Za-z][A-Za-z0-9]*\}\}/, file);
      assert.doesNotMatch(content, /workspace:\*/, file);
      assert.doesNotMatch(
        content,
        /(?:oss\/backend\/crates|backend\/crates)/,
        file,
      );
      assert.doesNotMatch(
        content,
        /backend\/tools\/plugin-(?:describe|package|contract)/,
        file,
      );
      assert.doesNotMatch(
        content,
        /scripts\/build-plugins|pnpm\s+plugins:build/,
        file,
      );
    }
  }

  await assert.rejects(
    () =>
      createPluginScaffold({
        directory: join(root, "missing-extension-parameters"),
        template: "frontend-extension",
      }),
    /--target-surface.*--target-key.*--target-point.*--target-contract-id/,
  );

  await assert.rejects(
    () =>
      createPluginScaffold({
        directory: join(root, "unknown-template"),
        template: "does-not-exist",
      }),
    /Unknown Plugmatica template/,
  );

  const protectedDestination = join(root, "protected-destination");
  await createPluginScaffold({
    directory: protectedDestination,
    template: "frontend-minimal",
  });
  await writeFile(join(protectedDestination, "user-file.txt"), "keep me\n");
  await assert.rejects(
    () =>
      createPluginScaffold({
        directory: protectedDestination,
        template: "backend-minimal",
      }),
    /is not empty/,
  );
  await createPluginScaffold({
    directory: protectedDestination,
    template: "backend-minimal",
    force: true,
  });
  await assert.rejects(
    () => readFile(join(protectedDestination, "user-file.txt")),
    /ENOENT/,
  );

  console.log(
    `scaffold tests passed (${templates.length} canonical templates)`,
  );

  function compositionOptions(
    templateId: string,
  ): Partial<PluginScaffoldOptions> {
    if (templateId === "frontend-extension") {
      return {
        targetSurface: "tabs",
        targetKey: "customer.detail.related",
        targetPoint: "items",
        targetContractId: "acme.ui.tabs",
        targetContractVersion: "^3.0.0",
      };
    }
    if (templateId === "frontend-provider-event") {
      return {
        providerKey: "customer.badge",
        providerContractId: "acme.customer.badge",
        providerContractVersion: "^3.0.0",
        eventKey: "customer.saved",
        eventContractId: "acme.customer.saved",
        eventContractVersion: "^3.0.0",
      };
    }
    return {};
  }

  async function textFiles(rootDirectory: string): Promise<string[]> {
    const output: string[] = [];
    const visit = async (directory: string) => {
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        const absolute = join(directory, entry.name);
        if (entry.isDirectory()) await visit(absolute);
        else if (entry.isFile()) output.push(absolute);
      }
    };
    await visit(rootDirectory);
    return output;
  }
});
