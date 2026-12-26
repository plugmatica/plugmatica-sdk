import { test as vitestTest } from "vitest";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  generatePluginManifest,
  PluginManifestGenerationError,
} from "../generate";
import { scanPluginI18nSource } from "./scanner";

vitestTest("i18n — raw-strings contracts", async () => {
  function createPlugin(options: {
    frontend?: boolean;
    source: string;
    catalog?: Record<string, string>;
  }) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "plugmatica-raw-i18n-"));
    const sourceDir = path.join(root, "frontend", "src");
    fs.mkdirSync(sourceDir, { recursive: true });
    fs.writeFileSync(path.join(sourceDir, "Page.tsx"), options.source);

    if (options.catalog) {
      const i18nDir = path.join(root, "frontend", "i18n");
      fs.mkdirSync(i18nDir, { recursive: true });
      fs.writeFileSync(
        path.join(i18nDir, "en-GB.json"),
        `${JSON.stringify(options.catalog, null, 2)}\n`,
      );
    }

    const manifestPath = path.join(root, "manifest.source.json");
    fs.writeFileSync(
      manifestPath,
      `${JSON.stringify(
        {
          key: "example.raw-i18n",
          version: "0.1.0",
          ...(options.frontend === false
            ? { backend: { entryPoint: "backend/plugin.wasm" } }
            : {
                frontend: {
                  entryPoint: "frontend/remoteEntry.js",
                  moduleName: "example_raw_i18n",
                  exposes: ["./Page"],
                },
              }),
        },
        null,
        2,
      )}\n`,
    );

    return { root, sourceDir, manifestPath };
  }

  function generate(
    fixture: ReturnType<typeof createPlugin>,
    i18n?: { failOnRawStrings?: boolean },
  ) {
    return generatePluginManifest({
      sourceDir: fixture.sourceDir,
      manifestPath: fixture.manifestPath,
      outputPath: path.join(fixture.root, "manifest.json"),
      targets: { emit: false },
      currentContract: { emit: false },
      docs: { emit: false },
      ...(i18n ? { i18n } : {}),
    });
  }

  function scanFixture(fixture: ReturnType<typeof createPlugin>) {
    return scanPluginI18nSource(fixture.sourceDir, "example.raw-i18n", true);
  }

  function withPlugin(
    options: Parameters<typeof createPlugin>[0],
    run: (fixture: ReturnType<typeof createPlugin>) => void,
  ): void {
    const fixture = createPlugin(options);
    try {
      run(fixture);
    } finally {
      fs.rmSync(fixture.root, { recursive: true, force: true });
    }
  }

  withPlugin(
    {
      source:
        `const columns = [{ accessorKey: "name", header: "Customer name" }];\n` +
        `export default function Page(){ return <button title="Create customer">{"Create customer"}</button>; }\n`,
    },
    (fixture) => {
      assert.throws(
        () => generate(fixture),
        (error: unknown) => {
          assert.ok(error instanceof PluginManifestGenerationError);
          const codes = error.issues.map((issue) => issue.code);
          assert.ok(codes.includes("raw_ui_string"));
          assert.ok(codes.includes("raw_ui_attribute"));
          assert.ok(codes.includes("raw_ui_property"));
          assert.ok(codes.includes("missing_default_i18n_catalog"));
          assert.match(error.message, /must use Plugmatica i18n/);
          assert.match(error.message, /frontend\/i18n\/en-GB\.json/);
          assert.match(error.message, /Fix: Replace the raw/);
          assert.match(error.message, /@pm-i18n-raw/);
          return true;
        },
        "frontend raw UI copy must fail without an explicit opt-out",
      );
    },
  );

  withPlugin(
    {
      source: `export default function Page(){ return <button>Create customer</button>; }\n`,
    },
    (fixture) => {
      const result = generate(fixture, { failOnRawStrings: false });
      assert.equal(result.manifest.i18n, undefined);
      assert.ok(
        result.issues.some(
          (issue) =>
            issue.code === "raw_ui_string" && issue.severity === "warning",
        ),
      );
    },
  );

  withPlugin(
    {
      frontend: false,
      source: `export default function Debug(){ return <span>Diagnostic only</span>; }\n`,
    },
    (fixture) => {
      const result = generate(fixture);
      assert.ok(
        result.issues.some(
          (issue) =>
            issue.code === "raw_ui_string" && issue.severity === "warning",
        ),
        "headless packages should not inherit the executable-frontend hard failure",
      );
    },
  );

  withPlugin(
    {
      source:
        `import { usePluginI18n } from "@plugmatica/plugin-sdk";\n` +
        `export default function Page(){ const { t } = usePluginI18n(); return <button>{t("actions.create")}</button>; }\n`,
      catalog: { "actions.create": "Create customer" },
    },
    (fixture) => {
      const result = generate(fixture);
      const generatedI18n = result.manifest.i18n as
        { namespace?: string } | undefined;
      assert.equal(generatedI18n?.namespace, "example.raw-i18n");
      assert.equal(result.i18nMessageCount, 1);
      assert.equal(
        result.issues.some(
          (issue) =>
            issue.code === "raw_ui_string" ||
            issue.code === "raw_ui_attribute" ||
            issue.code === "raw_ui_property",
        ),
        false,
      );
    },
  );

  withPlugin(
    {
      source: `export default function Page(){ return <button>Create customer</button>; }\n`,
      catalog: { unused: "Unused" },
    },
    (fixture) => {
      assert.throws(
        () => generate(fixture),
        (error: unknown) => {
          assert.ok(error instanceof PluginManifestGenerationError);
          assert.equal(
            error.issues.filter((issue) => issue.code === "raw_ui_string")
              .length,
            1,
            "a reused scan must not duplicate raw-string diagnostics",
          );
          return true;
        },
      );
    },
  );

  withPlugin(
    {
      source:
        `import { usePluginI18n } from "@plugmatica/plugin-sdk";\n` +
        `export default function Page(){ const { t } = usePluginI18n(); return <button>{t("actions.cancel")}</button>; }\n`,
      catalog: { "actions.cancel": "Cancel" },
    },
    (fixture) => {
      const result = generate(fixture);
      const duplicate = result.issues.find(
        (issue) => issue.code === "duplicate_shared_message",
      );
      assert.equal(duplicate?.severity, "warning");
      assert.match(duplicate?.suggestion ?? "", /\$common\.actions\.cancel/);
    },
  );

  withPlugin(
    {
      source:
        `import { usePluginI18n } from "@plugmatica/plugin-sdk";\n` +
        `export default function Page(){ const { t } = usePluginI18n(); return <span>{t("status.active")}</span>; }\n`,
      catalog: { "status.active": "Active" },
    },
    (fixture) => {
      const result = generate(fixture);
      const duplicate = result.issues.find(
        (issue) => issue.code === "duplicate_shared_message",
      );
      assert.equal(duplicate?.severity, "warning");
      assert.match(duplicate?.suggestion ?? "", /\$common\.status\.active/);
    },
  );

  withPlugin(
    {
      source:
        `import { usePluginI18n } from "@plugmatica/plugin-sdk";\n` +
        `export default function Page(){ const { t } = usePluginI18n(); return <><button>{t("$common.actions.cancel")}</button><span>{t("$terms.plugin", { count: 2 })}</span></>; }\n`,
      catalog: {},
    },
    (fixture) => {
      const result = generate(fixture);
      const i18n = result.manifest.i18n as
        | {
            requires?: Array<{ namespace: string; version: string }>;
          }
        | undefined;
      assert.deepEqual(i18n?.requires, [
        { namespace: "common", version: "^2.0.0" },
        { namespace: "terms", version: "^2.0.0" },
      ]);
      const generatedCatalog = JSON.parse(
        fs.readFileSync(
          path.join(fixture.root, "frontend", "i18n", "catalog.json"),
          "utf8",
        ),
      ) as { sharedReferences: Record<string, string[]> };
      assert.deepEqual(generatedCatalog.sharedReferences, {
        common: ["actions.cancel"],
        terms: ["plugin"],
      });
    },
  );

  withPlugin(
    {
      source: `
import { defineExtension } from "@plugmatica/plugin-sdk";
export default defineExtension({
  target: {} as never,
  module: "./Extension",
  contribution: "example",
  contribute: ({ t }) => ({
    title: t("extension.title"),
    status: t("$common.status.active"),
  }),
});
`,
      catalog: { "extension.title": "Extension title" },
    },
    (fixture) => {
      const scan = scanFixture(fixture);
      assert.deepEqual(
        scan.messages.map((message) => `${message.namespace}:${message.key}`),
        ["common:status.active", "example.raw-i18n:extension.title"],
        "t() supplied through an extension contribution context must participate in the generated i18n contract",
      );
    },
  );

  // A pure helper can receive both a translator and a string formatter.
  // The formatter's `(value: string) => string` signature must not make a
  // dynamic timestamp look like a dynamic translation key.
  withPlugin(
    {
      source: [
        "type WorkflowTranslate = (key: string, values?: Record<string, unknown>) => string;",
        "export function summary(t: WorkflowTranslate, formatDateTime: (value: string) => string, nextFireAt: string) {",
        '  const base = t("editor.summaryScheduleDaily", { time: "09:00" });',
        '  return `${base} · ${t("editor.summaryNext", { time: formatDateTime(nextFireAt) })}`;',
        "}",
      ].join("\n"),
      catalog: {
        "editor.summaryScheduleDaily": "Daily {time}",
        "editor.summaryNext": "Next {time}",
      },
    },
    (fixture) => {
      const scan = scanFixture(fixture);
      assert.deepEqual(
        scan.messages.map((message) => message.key),
        ["editor.summaryNext", "editor.summaryScheduleDaily"],
      );
      assert.equal(
        scan.issues.some((issue) => issue.code === "dynamic_i18n_key"),
        false,
        "a typed string formatter nested inside a translation must not be scanned as a translator",
      );
      assert.doesNotThrow(
        () => generate(fixture),
        "manifest generation must accept valid literal translation keys and non-translation formatters",
      );
    },
  );

  // Actual translation callbacks must still reject runtime-computed message keys.
  withPlugin(
    {
      source: [
        "export function message(t: (key: string) => string, translate: (key: string) => string,",
        "  formatDateTime: (value: string) => string, key: string) {",
        '  return [t(key), translate(key), formatDateTime(key)].join(" ");',
        "}",
      ].join("\n"),
    },
    (fixture) => {
      const scan = scanFixture(fixture);
      assert.equal(
        scan.issues.filter((issue) => issue.code === "dynamic_i18n_key").length,
        2,
        "t and translate reject dynamic message keys, but a formatter does not",
      );
    },
  );

  withPlugin(
    {
      source: `
import { PluginMessage as Message } from "@plugmatica/plugin-sdk";

const columns = [
  { accessorKey: "name", header: () => <Message id="contacts.name" /> },
  { accessorKey: "status", header: () => <Message id="$common.fields.status" /> },
];

export default function Page(){ return <div>{columns.length}</div>; }
`,
      catalog: { "contacts.name": "Contact name" },
    },
    (fixture) => {
      const scan = scanFixture(fixture);
      assert.deepEqual(
        scan.messages.map((message) => `${message.namespace}:${message.key}`),
        ["common:fields.status", "example.raw-i18n:contacts.name"],
        "PluginMessage in static descriptors must participate in the generated i18n contract",
      );
      assert.equal(scan.issues.length, 0);
    },
  );

  withPlugin(
    {
      source: `
import { PluginMessage } from "@plugmatica/plugin-sdk";
const messageId = "contacts.name";
export default function Page(){ return <PluginMessage id={messageId} />; }
`,
      catalog: { "contacts.name": "Contact name" },
    },
    (fixture) => {
      const scan = scanFixture(fixture);
      assert.ok(
        scan.issues.some((issue) => issue.code === "dynamic_i18n_key"),
        "PluginMessage must reject arbitrary dynamic translation references",
      );
    },
  );

  withPlugin(
    {
      source: `
import { declareMessages, PluginMessage } from "@plugmatica/plugin-sdk";
const states = declareMessages({ active: "$common.status.active", inactive: "$common.status.inactive" });
export default function Page({ state }: { state: keyof typeof states }) {
  return <PluginMessage id={states[state]} />;
}
`,
      catalog: {},
    },
    (fixture) => {
      const scan = scanFixture(fixture);
      assert.deepEqual(
        scan.messages.map((message) => `${message.namespace}:${message.key}`),
        ["common:status.active", "common:status.inactive"],
      );
      assert.equal(
        scan.issues.some((issue) => issue.code === "dynamic_i18n_key"),
        false,
        "declareMessages lookup maps remain supported by PluginMessage",
      );
    },
  );

  withPlugin(
    {
      source: `
export default function Page({ version }: { version: number }) {
  return <span>
    {/* @pm-i18n-raw -- semantic version prefix */}
    {\`v\${version}\`}
  </span>;
}
`,
    },
    (fixture) => {
      const scan = scanFixture(fixture);
      assert.equal(
        scan.issues.some((issue) => issue.code.startsWith("raw_ui_")),
        false,
        "the AST-aware directive must suppress a formatter-stable JSX expression",
      );
    },
  );

  withPlugin(
    {
      source: `
export default function Page({ version }: { version: number }) {
  return <span>{/* @pm-i18n-raw -- semantic version prefix */}v
    {version}</span>;
}
`,
    },
    (fixture) => {
      const scan = scanFixture(fixture);
      assert.equal(
        scan.issues.some((issue) => issue.code.startsWith("raw_ui_")),
        false,
        "formatter movement must not change which raw JSX node the directive suppresses",
      );
    },
  );

  withPlugin(
    {
      source: `
export default function Page({ version }: { version: number }) {
  return <>
    <span>
      {/* @pm-i18n-raw -- semantic version prefix */}
      {\`v\${version}\`}
    </span>
    <button>Create customer</button>
  </>;
}
`,
    },
    (fixture) => {
      const scan = scanFixture(fixture);
      const raw = scan.issues.filter((issue) => issue.code === "raw_ui_string");
      assert.equal(raw.length, 1);
      assert.match(raw[0]?.message ?? "", /Create customer/);
    },
  );

  withPlugin(
    {
      source: `
const item = {
  // @pm-i18n-raw -- protocol identifier
  label: "EDI",
  description: "Create customer",
};
export default function Page(){ return <div>{item.label}</div>; }
`,
    },
    (fixture) => {
      const scan = scanFixture(fixture);
      const rawProperties = scan.issues.filter(
        (issue) => issue.code === "raw_ui_property",
      );
      assert.equal(rawProperties.length, 1);
      assert.match(rawProperties[0]?.message ?? "", /Create customer/);
    },
  );

  withPlugin(
    {
      source: `
export default function Page(){
  return <input
    title={
      /* @pm-i18n-raw -- protocol identifier */
      "HTTP"
    }
    placeholder="Customer name"
  />;
}
`,
    },
    (fixture) => {
      const scan = scanFixture(fixture);
      const rawAttributes = scan.issues.filter(
        (issue) => issue.code === "raw_ui_attribute",
      );
      assert.equal(rawAttributes.length, 1);
      assert.match(rawAttributes[0]?.message ?? "", /Customer name/);
    },
  );

  withPlugin(
    {
      source: `
const marker = "@pm-i18n-raw";
// @pm-i18n-raw-next-line -- legacy form must not be accepted
const item = { label: "EDI" };
export default function Page(){ return <span>Create customer</span>; }
`,
    },
    (fixture) => {
      const scan = scanFixture(fixture);
      assert.ok(
        scan.issues.some((issue) => issue.code === "raw_ui_property"),
        "the retired next-line directive must not remain as a compatibility alias",
      );
      assert.ok(
        scan.issues.some((issue) => issue.code === "raw_ui_string"),
        "directive-like text inside a string must not suppress later UI copy",
      );
    },
  );

  withPlugin(
    {
      source: `
export default function Page({ index }: { index: number }) {
  const title = \`row-\${index}\`;
  return <>
    <span>{title}</span>
    <Select options={[
      { value: "none", label: "No body" },
      // @pm-i18n-raw -- JSON is an international wire-format name
      { value: "json", label: "JSON" },
      { value: "other", label: "Translate this option" },
    ]} />
  </>;
}
`,
    },
    (fixture) => {
      const scan = scanFixture(fixture);
      const labels = scan.issues.filter(
        (issue) => issue.code === "raw_ui_property",
      );
      assert.equal(labels.length, 2);
      assert.ok(labels.some((issue) => issue.message.includes("No body")));
      assert.ok(
        labels.some((issue) => issue.message.includes("Translate this option")),
      );
      assert.ok(
        labels.every((issue) => !issue.message.includes("JSON")),
        "a template literal earlier in TSX must not swallow the raw directive",
      );
    },
  );

  withPlugin(
    {
      source: `
export default function Page({ number }: { number: number }) {
  const code = \`item-\${number}\`;
  return <>
    <input
      placeholder={
        /* @pm-i18n-raw -- literal HTTPS example */
        "https://api.example.com/v1/items"
      }
      aria-label="Search customers"
    />
    <input
      // @pm-i18n-raw -- transport identifier
      title="HTTP"
      placeholder="Customer name"
    />
    <span>{code}</span>
  </>;
}
`,
    },
    (fixture) => {
      const scan = scanFixture(fixture);
      const raw = scan.issues.filter(
        (issue) => issue.code === "raw_ui_attribute",
      );
      assert.equal(raw.length, 2);
      assert.ok(
        raw.some((issue) => issue.message.includes("Search customers")),
      );
      assert.ok(raw.some((issue) => issue.message.includes("Customer name")));
      assert.ok(
        raw.every((issue) => !issue.message.includes("api.example.com")),
      );
      assert.ok(raw.every((issue) => !issue.message.includes("HTTP")));
    },
  );

  withPlugin(
    {
      source: `
const example = \`// @pm-i18n-raw -- this is a string, NOT a comment\`;
const another = "/* @pm-i18n-raw */";
const values = [
  { label: "Create customer" },
  // @pm-i18n-raw -- protocol name
  { label: "HTTP" },
  { label: "Delete customer" },
];
`,
    },
    (fixture) => {
      const scan = scanFixture(fixture);
      const labels = scan.issues.filter(
        (issue) => issue.code === "raw_ui_property",
      );
      assert.equal(labels.length, 2);
      assert.ok(
        labels.some((issue) => issue.message.includes("Create customer")),
      );
      assert.ok(
        labels.some((issue) => issue.message.includes("Delete customer")),
      );
    },
  );

  withPlugin(
    {
      source: `
export default function Page() {
  return <>
    <span>/* @pm-i18n-raw */</span>
    <button>Create customer</button>
  </>;
}
`,
    },
    (fixture) => {
      const scan = scanFixture(fixture);
      const raw = scan.issues.filter((issue) => issue.code === "raw_ui_string");
      assert.equal(raw.length, 2);
      assert.ok(raw.some((issue) => issue.message.includes("Create customer")));
      assert.ok(
        raw.some((issue) => issue.message.includes("@pm-i18n-raw")),
        "a comment-shaped JSX text node is content, not a suppression directive",
      );
    },
  );

  withPlugin(
    {
      source: `
const formats = [
  { value: "none", label: "Choose a format" }, // @pm-i18n-raw -- following protocol token
  { value: "json", label: "JSON" },
  { value: "other", label: "Free text" },
];
`,
    },
    (fixture) => {
      const scan = scanFixture(fixture);
      const labels = scan.issues.filter(
        (issue) => issue.code === "raw_ui_property",
      );
      assert.equal(labels.length, 2);
      assert.ok(
        labels.some((issue) => issue.message.includes("Choose a format")),
      );
      assert.ok(labels.some((issue) => issue.message.includes("Free text")));
      assert.ok(labels.every((issue) => !issue.message.includes("JSON")));
    },
  );

  console.log("plugin i18n raw-string policy tests passed");

  withPlugin(
    {
      source: `
const addresses = [1, 2];
const contacts = [1];
const versions = [1, 2, 3];
const tabs = [
  { label: \`Addresses (\${addresses.length})\` },
  { label: \`Contacts (\${contacts.length})\` },
  { label: \`Versions (\${versions.length})\` },
];
export default function Page(){ return <div>{tabs.length}</div>; }
`,
    },
    (fixture) => {
      assert.throws(
        () => generate(fixture),
        (error: unknown) => {
          assert.ok(error instanceof PluginManifestGenerationError);
          const raw = error.issues.filter(
            (issue) => issue.code === "raw_ui_property",
          );
          assert.equal(raw.length, 3);
          assert.ok(
            raw.some((issue) => issue.message.includes("Addresses (…)")),
          );
          assert.ok(
            raw.some((issue) => issue.message.includes("Contacts (…)")),
          );
          assert.ok(
            raw.some((issue) => issue.message.includes("Versions (…)")),
          );
          assert.ok(
            raw.every((issue) =>
              issue.suggestion?.includes('t("customer.title", { value })'),
            ),
          );
          return true;
        },
      );
    },
  );

  withPlugin(
    {
      source: `
export default function Page({ count, name }: { count: number; name: string }) {
  const item = { title: (("Hello " + name) as string) satisfies string };
  return <><input aria-label={\`Addresses (\${count})\`} /><span>{\`Welcome \${name}\`}</span>{item.title}</>;
}
`,
    },
    (fixture) => {
      assert.throws(
        () => generate(fixture),
        (error: unknown) => {
          assert.ok(error instanceof PluginManifestGenerationError);
          assert.ok(
            error.issues.some(
              (issue) =>
                issue.code === "raw_ui_property" &&
                issue.message.includes("Hello …"),
            ),
          );
          assert.ok(
            error.issues.some(
              (issue) =>
                issue.code === "raw_ui_attribute" &&
                issue.message.includes("Addresses (…)"),
            ),
          );
          assert.ok(
            error.issues.some(
              (issue) =>
                issue.code === "raw_ui_string" &&
                issue.message.includes("Welcome …"),
            ),
          );
          return true;
        },
      );
    },
  );

  withPlugin(
    {
      source: `
import { usePluginI18n } from "@plugmatica/plugin-sdk";
export default function Page({ count, path }: { count: number; path: string }) {
  const { t } = usePluginI18n();
  const config = { label: count, className: \`card-\${count}\`, href: "https://example.test/" + path };
  return <button title={t("actions.open", { count })} className={config.className}>{t("actions.open", { count })}</button>;
}
`,
      catalog: { "actions.open": "Open {count}" },
    },
    (fixture) => {
      const result = generate(fixture);
      assert.equal(
        result.issues.some((issue) => issue.code.startsWith("raw_ui_")),
        false,
      );
    },
  );

  withPlugin(
    {
      source: `export default function Page(){ return null; }`,
    },
    (fixture) => {
      const nested = path.join(fixture.sourceDir, "workflow-editor");
      fs.mkdirSync(nested, { recursive: true });
      fs.writeFileSync(
        path.join(nested, "Inspector.tsx"),
        `
export type WorkflowTranslate = (key: string, values?: Record<string, unknown>) => string;
export function labelFor(mode: string, t: WorkflowTranslate) {
  return mode ? t("editor.nestedHelper") : t("$common.status.active");
}
export function Inspector({ t }: { t: WorkflowTranslate }) {
  return <div>{t("editor.nestedComponent")}</div>;
}
`,
      );
      fs.writeFileSync(
        path.join(nested, "types.ts"),
        `
export type WorkflowTranslate = (key: string, values?: Record<string, unknown>) => string;
export type WorkflowCanvasProps = { t: WorkflowTranslate };
`,
      );
      fs.writeFileSync(
        path.join(nested, "Canvas.tsx"),
        `
import type { WorkflowCanvasProps } from "./types";
export function Canvas({ t }: WorkflowCanvasProps) {
  return <div>{t("editor.importedTypedProps")}</div>;
}
`,
      );
      const scan = scanFixture(fixture);
      assert.deepEqual(
        scan.messages.map((message) => `${message.namespace}:${message.key}`),
        [
          "common:status.active",
          "example.raw-i18n:editor.importedTypedProps",
          "example.raw-i18n:editor.nestedComponent",
          "example.raw-i18n:editor.nestedHelper",
        ],
        "typed translator parameters, including imported typed props in recursively scanned frontend modules, must participate in catalog generation",
      );
    },
  );
});
