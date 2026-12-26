import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  verifyInstalledPackageContents,
  verifyInstalledPublicEntrypoints,
} from "./package-content.mts";
test("installed public entrypoint validation rejects missing exports, bad paths and lost CLI shims", () => {
  const temp = fs.mkdtempSync(
    path.join(os.tmpdir(), "plugmatica-packed-contract-"),
  );
  const installed = path.join(temp, "node_modules", "example");
  const bins = path.join(temp, "node_modules", ".bin");
  try {
    fs.mkdirSync(path.join(installed, "dist"), { recursive: true });
    fs.mkdirSync(bins, { recursive: true });
    fs.writeFileSync(path.join(installed, "dist", "index.js"), "export {};\n");
    fs.writeFileSync(
      path.join(installed, "dist", "index.d.ts"),
      "export {};\n",
    );
    const manifest = {
      name: "example",
      exports: {
        ".": { import: "./dist/index.js", types: "./dist/index.d.ts" },
      },
    };
    assert.doesNotThrow(() =>
      verifyInstalledPublicEntrypoints(installed, manifest, bins),
    );
    assert.throws(
      () =>
        verifyInstalledPublicEntrypoints(
          installed,
          {
            name: "example",
            exports: { ".": { import: "./dist/missing.js" } },
          },
          bins,
        ),
      /missing or escapes/,
    );
    assert.throws(
      () =>
        verifyInstalledPublicEntrypoints(
          installed,
          {
            name: "example",
            exports: { ".": "../outside.js" },
          },
          bins,
        ),
      /must be a package-relative/,
    );
    fs.mkdirSync(path.join(installed, "catalogs"));
    assert.throws(
      () =>
        verifyInstalledPublicEntrypoints(
          installed,
          {
            name: "example",
            exports: { "./catalogs/*": "./catalogs/*" },
          },
          bins,
        ),
      /wildcard has no installed assets/,
    );
    fs.writeFileSync(
      path.join(installed, "dist", "cli.mjs"),
      "#!/usr/bin/env node\n",
    );
    assert.throws(
      () =>
        verifyInstalledPublicEntrypoints(
          installed,
          {
            name: "example",
            bin: { example: "./dist/cli.mjs" },
          },
          bins,
        ),
      /installed CLI shim is missing/,
    );
    fs.writeFileSync(
      path.join(bins, `example${process.platform === "win32" ? ".cmd" : ""}`),
      "shim",
    );
    assert.doesNotThrow(() =>
      verifyInstalledPublicEntrypoints(
        installed,
        {
          name: "example",
          bin: { example: "./dist/cli.mjs" },
        },
        bins,
      ),
    );
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test("installed content audit binds files and rejects private content, maps and dependency leaks", () => {
  const root = fs.mkdtempSync(
    path.join(os.tmpdir(), "plugmatica-content-audit-"),
  );
  const source = {
    name: "@fixture/public",
    version: "0.1.0",
    files: ["dist"],
    exports: { ".": { import: "./dist/index.js" } },
    dependencies: { react: "^19.0.0" },
  };
  const privateName = ["@plugmatica", "api-client"].join("/");
  const hostOnly = new Set([privateName]);
  const put = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  const inventory = () => {
    const files: Array<{ path: string; size: number }> = [];
    const visit = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) visit(file);
        else
          files.push({
            path: path.relative(root, file).split(path.sep).join("/"),
            size: fs.statSync(file).size,
          });
      }
    };
    visit(root);
    return files;
  };
  const audit = () =>
    verifyInstalledPackageContents(root, source, inventory(), hostOnly);
  try {
    put("package.json", JSON.stringify(source));
    put("README.md", "Public fixture");
    put("LICENSE", "MIT");
    put(
      "dist/index.js",
      `export const forbiddenPackages = [${JSON.stringify(privateName)}];`,
    );
    const files = audit();
    assert(files.every((file) => /^[a-f0-9]{64}$/.test(file.sha256)));
    const initial = inventory();
    put("node_modules/fixture-dependency/index.js", "export {};");
    assert.doesNotThrow(() =>
      verifyInstalledPackageContents(root, source, initial, hostOnly),
    );
    assert.throws(
      () => verifyInstalledPackageContents(root, source, inventory(), hostOnly),
      /roster differs/,
    );
    fs.rmSync(path.join(root, "node_modules"), { recursive: true });
    put("dist/extra.js", "export {};");
    assert.throws(
      () => verifyInstalledPackageContents(root, source, initial, hostOnly),
      /roster differs/,
    );
    fs.unlinkSync(path.join(root, "dist/extra.js"));
    put("dist/index.js", `import x from "${privateName}";`);
    assert.throws(audit, /host-only import/);
    put("dist/index.js", "export {};");
    for (const [filename, content, expected] of [
      [
        "dist/leak.css",
        `/* ${["enterprise", "backend", "private.rs"].join("/")} */`,
        /private implementation/,
      ],
      [
        "dist/secret.txt",
        ["-----BEGIN", "PRIVATE KEY-----"].join(" "),
        /credential-like/,
      ],
      [
        "dist/index.js.map",
        JSON.stringify({
          version: 3,
          sources: ["/build/runner/source.ts"],
          mappings: "",
        }),
        /absolute source map/,
      ],
      [
        "dist/index.js.map",
        JSON.stringify({
          version: 3,
          sources: ["../src/index.ts"],
          sourcesContent: [`import x from "${privateName}";`],
          mappings: "",
        }),
        /host-only import/,
      ],
      ["dist/index.js.map", "not JSON", /JSON/],
      [
        "dist/index.js.map",
        JSON.stringify({
          version: 3,
          sources: "../src/index.ts",
          mappings: "",
        }),
        /invalid source map sources/,
      ],
      [
        "dist/index.js.map",
        JSON.stringify({
          version: 3,
          sections: [
            {
              offset: { line: 0, column: 0 },
              url: "https://invalid.test/hidden.map",
            },
          ],
        }),
        /external source map/,
      ],
      ["dist/unit.test.js", "export {};", /test-only/],
      ["src/private.ts", "export {};", /outside source allowlist/],
    ] as const) {
      put(filename, content);
      assert.throws(audit, expected, filename);
      fs.unlinkSync(path.join(root, filename));
    }
    const hidden = Buffer.from(
      JSON.stringify({
        version: 3,
        sources: ["/home/private/source.ts"],
        mappings: "",
      }),
    ).toString("base64");
    put(
      "dist/index.js",
      `export {};\n//# sourceMappingURL=data:application/json;base64,${hidden}`,
    );
    assert.throws(audit, /local absolute|absolute source map/);
    put("dist/index.js", "export {};");
    put(
      "package.json",
      JSON.stringify({ ...source, exports: { ".": "./dist/missing.js" } }),
    );
    assert.throws(audit, /packed exports differs/);
    put(
      "package.json",
      JSON.stringify({
        ...source,
        devDependencies: { [privateName]: "^0.1.0" },
      }),
    );
    assert.throws(audit, /depends on host-only/);
    put(
      "package.json",
      JSON.stringify({
        ...source,
        devDependencies: { fixture: "file:../private" },
      }),
    );
    assert.throws(audit, /nonportable/);
    put("package.json", JSON.stringify(source));
    put(
      "dist/index.js.map",
      JSON.stringify({
        version: 3,
        sources: ["../src/index.ts"],
        sourcesContent: ["export {};"],
        mappings: "",
      }),
    );
    assert.doesNotThrow(audit);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("installed declaration audit allows reserved namespace vocabulary but rejects host module references", () => {
  const root = fs.mkdtempSync(
    path.join(os.tmpdir(), "plugmatica-declaration-audit-"),
  );
  const source = { name: "@fixture/public", version: "0.1.0", files: ["dist"] };
  const privateName = ["@plugmatica", "api-client"].join("/");
  const hostOnly = new Set(["runtime-shell", privateName]);
  const declaration = "dist/core.d.ts";
  try {
    fs.mkdirSync(path.join(root, "dist"));
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify(source));
    const audit = (text: string, filename = declaration) => {
      fs.writeFileSync(path.join(root, filename), text);
      const inventory = ["package.json", filename].map((file) => ({
        path: file,
        size: fs.statSync(path.join(root, file)).size,
      }));
      try {
        return verifyInstalledPackageContents(
          root,
          source,
          inventory,
          hostOnly,
        );
      } finally {
        fs.unlinkSync(path.join(root, filename));
      }
    };
    const vocabulary = `
      export declare const RESERVED_I18N_NAMESPACES: readonly ["common", "terms", "runtime-shell"];
      export type Namespace = "runtime-shell" | "common";
      export interface CatalogVersions { "runtime-shell": string; }
      export declare const diagnostics: readonly ["${privateName}"];
      // An import from "runtime-shell" is forbidden, not the namespace name.
      export type PublicType = import("runtime-shell-public").Example;
    `;
    for (const extension of [".d.ts", ".d.mts", ".d.cts"]) {
      const filename = `dist/core${extension}`;
      assert.doesNotThrow(() => audit(vocabulary, filename));
      for (const text of [
        'import type { X } from "runtime-shell";',
        "export { X } from 'runtime-shell/internal';",
        'import "runtime-shell";',
        'export type X = import("runtime-shell").X;',
        'export import X = require("runtime-shell");',
        '/// <reference types="runtime-shell" />\nexport {};',
        'declare module "runtime-shell" { export type X = string; }',
        `export type X = import("${privateName}/internal").X;`,
        String.raw`export type X = import("runtime\u002dshell").X;`,
      ])
        assert.throws(() => audit(text, filename), /host-only import/, text);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
