import { test as vitestTest } from "vitest";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { generatePluginManifest } from "../generate";
import { fixPluginI18n } from "./fix";

vitestTest("i18n — fix contracts", async () => {
  function fixture(
    source: string,
    catalog?: Record<string, string>,
    fileName = "DocumentsPage.tsx",
  ) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "plugmatica-i18n-fix-"));
    const sourceDir = path.join(root, "frontend", "src");
    fs.mkdirSync(sourceDir, { recursive: true });
    const sourceFile = path.join(sourceDir, fileName);
    fs.writeFileSync(sourceFile, source);

    if (catalog) {
      const i18nDir = path.join(root, "frontend", "i18n");
      fs.mkdirSync(i18nDir, { recursive: true });
      fs.writeFileSync(
        path.join(i18nDir, "en-GB.json"),
        `${JSON.stringify(catalog, null, 2)}\n`,
      );
    }

    const manifestPath = path.join(root, "manifest.source.json");
    fs.writeFileSync(
      manifestPath,
      `${JSON.stringify(
        {
          key: "plugmatica.documents",
          version: "0.1.0",
          frontend: {
            entryPoint: "frontend/remoteEntry.js",
            moduleName: "plugmatica_documents",
            exposes: ["./DocumentsPage"],
          },
        },
        null,
        2,
      )}\n`,
    );

    return { root, sourceDir, sourceFile, manifestPath };
  }

  function withFixture(
    value: ReturnType<typeof fixture>,
    run: (value: ReturnType<typeof fixture>) => void,
  ): void {
    try {
      run(value);
    } finally {
      fs.rmSync(value.root, { recursive: true, force: true });
    }
  }

  function runFix(
    value: ReturnType<typeof fixture>,
    pluginKey = "plugmatica.documents",
    dryRun = false,
  ) {
    return fixPluginI18n({
      pluginKey,
      sourceDir: value.sourceDir,
      frontendRoot: path.join(value.root, "frontend"),
      ...(dryRun ? { dryRun: true } : {}),
    });
  }

  withFixture(
    fixture(`
import { Button, DataTable, Input } from "@plugmatica/ui-kit";

export default function DocumentsPage() {
  const columns = [
    { accessorKey: "title", header: "Document" },
    { accessorKey: "createdAt", header: "Created" },
  ];
  return (
    <>
      <Input name="reference" label="Reference" placeholder="Enter reference" />
      <Button extension="documents.create">Create document</Button>
      <DataTable extension="documents.table" data={[]} columns={columns} />
    </>
  );
}
`),
    (value) => {
      const result = runFix(value);

      assert.equal(result.applied.length, 5);
      assert.equal(result.skipped.length, 0);
      assert.equal(result.conflicts.length, 0);

      const rewritten = fs.readFileSync(value.sourceFile, "utf8");
      assert.match(rewritten, /usePluginI18n/);
      assert.match(rewritten, /const \{ t \} = usePluginI18n\(\)/);
      assert.match(rewritten, /PluginMessage/);
      assert.match(
        rewritten,
        /header: \(\) => <PluginMessage id="documents\.columns\.title\.header"\s*\/>/,
      );
      assert.match(rewritten, /^[ \t]+const columns =/m);
      assert.match(rewritten, /t\("documents\.fields\.reference\.label"\)/);
      assert.match(rewritten, /t\("documents\.actions\.create\.label"\)/);

      const catalog = JSON.parse(
        fs.readFileSync(
          path.join(value.root, "frontend", "i18n", "en-GB.json"),
          "utf8",
        ),
      ) as Record<string, string>;
      assert.equal(catalog["documents.columns.title.header"], "Document");
      assert.equal(catalog["documents.columns.createdAt.header"], "Created");
      assert.equal(catalog["documents.fields.reference.label"], "Reference");
      assert.equal(
        catalog["documents.fields.reference.placeholder"],
        "Enter reference",
      );
      assert.equal(
        catalog["documents.actions.create.label"],
        "Create document",
      );

      const generated = generatePluginManifest({
        sourceDir: value.sourceDir,
        manifestPath: value.manifestPath,
        outputPath: path.join(value.root, "manifest.json"),
        targets: { emit: false },
        currentContract: { emit: false },
        docs: { emit: false },
      });
      assert.equal(
        (generated.manifest.i18n as { namespace?: string })?.namespace,
        "plugmatica.documents",
      );
    },
  );

  withFixture(
    fixture(`
export default function DocumentsPage() {
  return <p>Arbitrary explanatory copy</p>;
}
`),
    (value) => {
      const result = runFix(value);
      assert.equal(result.applied.length, 1);
      assert.equal(result.skipped.length, 0);
      const rewritten = fs.readFileSync(value.sourceFile, "utf8");
      assert.match(
        rewritten,
        /t\("documents\.messages\.arbitraryExplanatoryCopy"\)/,
      );
      assert.equal(
        fs.existsSync(path.join(value.root, "frontend", "i18n", "en-GB.json")),
        true,
      );
    },
  );

  withFixture(
    fixture(
      `export default function DocumentsPage(){ const columns=[{accessorKey:"title",header:"Document"}]; return <div />; }\n`,
      { "documents.columns.title.header": "Document title" },
    ),
    (value) => {
      const before = fs.readFileSync(value.sourceFile, "utf8");
      const result = runFix(value);
      assert.equal(result.conflicts.length, 0);
      assert.equal(result.applied.length, 1);
      assert.notEqual(fs.readFileSync(value.sourceFile, "utf8"), before);
      assert.match(
        fs.readFileSync(value.sourceFile, "utf8"),
        /documents\.columns\.title\.header\.document/,
      );
    },
  );

  withFixture(
    fixture(
      `export default function DocumentsPage(){ const columns=[{accessorKey:"title",header:"Document"}]; return <div />; }\n`,
    ),
    (value) => {
      const before = fs.readFileSync(value.sourceFile, "utf8");
      const result = runFix(value, "plugmatica.documents", true);
      assert.equal(result.applied.length, 1);
      assert.equal(fs.readFileSync(value.sourceFile, "utf8"), before);
      assert.equal(
        fs.existsSync(path.join(value.root, "frontend", "i18n", "en-GB.json")),
        false,
      );
    },
  );

  withFixture(
    fixture(
      `
import { DataTable } from "@plugmatica/ui-kit";

const columns = [
  { accessorKey: "customerNumber", header: "Number" },
  { accessorKey: "name", header: "Name" },
];

export default function CustomerPage() {
  return <DataTable data={[]} columns={columns} />;
}
`,
      undefined,
      "CustomerPage.tsx",
    ),
    (value) => {
      const result = runFix(value, "plugmatica.customer");

      assert.equal(result.applied.length, 2);
      assert.equal(result.skipped.length, 0);
      assert.equal(result.conflicts.length, 0);

      const catalogPath = path.join(
        value.root,
        "frontend",
        "i18n",
        "en-GB.json",
      );
      assert.equal(fs.existsSync(catalogPath), true);

      const rewritten = fs.readFileSync(value.sourceFile, "utf8");
      assert.doesNotMatch(rewritten, /usePluginI18n/);
      assert.match(rewritten, /PluginMessage/);
      assert.match(
        rewritten,
        /header: \(\) => <PluginMessage id="customer\.columns\.customerNumber\.header"\s*\/>/,
      );
      assert.match(rewritten, /^const columns =/m);

      const catalog = JSON.parse(
        fs.readFileSync(catalogPath, "utf8"),
      ) as Record<string, string>;
      assert.equal(catalog["customer.columns.customerNumber.header"], "Number");
      assert.equal(catalog["customer.columns.name.header"], "Name");
    },
  );

  withFixture(
    fixture(`
import { DataTable } from "@plugmatica/ui-kit";

const columns = [{ accessorKey: "title", header: "Document" }];

export function First() {
  return <DataTable data={[]} columns={columns} />;
}

export function Second() {
  return <DataTable data={[]} columns={columns} />;
}
`),
    (value) => {
      const result = runFix(value);

      assert.equal(result.applied.length, 1);
      assert.equal(result.skipped.length, 0);
      assert.equal(
        fs.existsSync(path.join(value.root, "frontend", "i18n", "en-GB.json")),
        true,
      );
      const rewritten = fs.readFileSync(value.sourceFile, "utf8");
      assert.match(
        rewritten,
        /header: \(\) => <PluginMessage id="documents\.columns\.title\.header"\s*\/>/,
      );
      assert.match(rewritten, /^const columns =/m);
    },
  );

  withFixture(
    fixture(
      `
import { Button, DataTable } from "@plugmatica/ui-kit";

const listColumns = [{ accessorKey: "name", header: "Customer" }];

export function CustomerPage() {
  const columns = [{ accessorKey: "name", header: "Name" }];
  return <>
    <h1>Customers</h1>
    <p>Customer master data owned by plugmatica.customer.</p>
    <Button>Create customer</Button>
    <DataTable data={[]} columns={listColumns} />
    <DataTable data={[]} columns={columns} />
  </>;
}

export function CustomerDetailPage() {
  return <>
    <Button>Back to customers</Button>
    <p>Loading customer…</p>
    <h2>Overview</h2>
    <strong>Status:</strong>
    <strong>Legal name:</strong>
    <strong>Classification:</strong>
    <Button>Back</Button>
  </>;
}
`,
      { "customer.columns.name.header": "Customer" },
      "CustomerPage.tsx",
    ),
    (value) => {
      const result = runFix(value, "plugmatica.customer");
      assert.equal(result.skipped.length, 0);
      assert.equal(result.conflicts.length, 0);
      const rewritten = fs.readFileSync(value.sourceFile, "utf8");
      assert.match(rewritten, /customer\.headings\.customers/);
      assert.match(rewritten, /customer\.actions\.createCustomer\.label/);
      assert.match(
        rewritten,
        /customer\.detail\.actions\.backToCustomers\.label/,
      );
      assert.match(rewritten, /customer\.detail\.states\.loading/);
      assert.match(rewritten, /customer\.detail\.labels\.legalName/);
      assert.match(rewritten, /customer\.columns\.name\.header\.name/);
    },
  );

  withFixture(
    fixture(`
import { defineExtension } from "@plugmatica/plugin-sdk";
import type { TabContribution } from "@plugmatica/ui-kit";

const customer = {
  detail: {
    related: {
      $points: {
        items: {} as any,
      },
    },
  },
};

export default defineExtension({
  target: customer.detail.related.$points.items,
  module: "./CustomerDocumentsTab",
  contribution: "documents",
  order: 3000,
  label: "Documents",
  requiredScope: "customer_documents.read",
  contribute: () => {
    return {
      key: "documents",
      label: "Documents",
      placement: { after: "contacts" },
      render: () => null,
    } satisfies TabContribution;
  },
});
`),
    (value) => {
      const result = runFix(value, "plugmatica.customer-documents");

      assert.equal(result.applied.length, 2);
      assert.equal(result.skipped.length, 0);
      assert.equal(result.conflicts.length, 0);

      const rewritten = fs.readFileSync(value.sourceFile, "utf8");
      assert.match(rewritten, /labelKey: "extensions\.documents\.label"/);
      assert.doesNotMatch(rewritten, /label: "Documents"/);
      assert.doesNotMatch(rewritten, /usePluginI18n/);

      const catalog = JSON.parse(
        fs.readFileSync(
          path.join(value.root, "frontend", "i18n", "en-GB.json"),
          "utf8",
        ),
      ) as Record<string, string>;
      assert.equal(catalog["extensions.documents.label"], "Documents");
    },
  );

  withFixture(
    fixture(`
import { defineExtension } from "@plugmatica/plugin-sdk";

const target = {} as any;

export default defineExtension({
  target,
  module: "./CustomerDocumentsTab",
  contribution: "documents",
  labelKey: "extensions.documents.label",
  contribute: ({ context, routePath }) => ({
    key: "documents",
    description: "Documents attached to this customer",
    emptyText: "No documents found",
    render: () => null,
  }),
});
`),
    (value) => {
      const result = runFix(value, "plugmatica.customer-documents");

      assert.equal(result.applied.length, 2);
      assert.equal(result.skipped.length, 0);
      assert.equal(result.conflicts.length, 0);

      const rewritten = fs.readFileSync(value.sourceFile, "utf8");
      assert.match(rewritten, /contribute: \("?\{ context, routePath, t \}"?/);
      assert.match(
        rewritten,
        /description: t\("extensions\.documents\.description"\)/,
      );
      assert.match(
        rewritten,
        /emptyText: t\("extensions\.documents\.emptyText"\)/,
      );
      assert.doesNotMatch(rewritten, /usePluginI18n/);

      const catalog = JSON.parse(
        fs.readFileSync(
          path.join(value.root, "frontend", "i18n", "en-GB.json"),
          "utf8",
        ),
      ) as Record<string, string>;
      assert.equal(
        catalog["extensions.documents.description"],
        "Documents attached to this customer",
      );
      assert.equal(
        catalog["extensions.documents.emptyText"],
        "No documents found",
      );
    },
  );

  withFixture(
    fixture(`
import { defineExtension } from "@plugmatica/plugin-sdk";

const target = {} as any;

export default defineExtension({
  target,
  module: "./CustomerDocumentsTab",
  contribution: "documents",
  label: "Documents",
  contribute: ({ routePath }) => ({
    key: "documents",
    label: "Related documents",
    render: () => null,
  }),
});
`),
    (value) => {
      const result = runFix(value, "plugmatica.customer-documents");

      assert.equal(result.skipped.length, 0);
      assert.equal(result.conflicts.length, 0);
      const rewritten = fs.readFileSync(value.sourceFile, "utf8");
      assert.match(rewritten, /labelKey: "extensions\.documents\.label"/);
      assert.match(rewritten, /contribute: \("?\{ routePath, t \}"?/);
      assert.match(
        rewritten,
        /label: t\("extensions\.documents\.contribution\.label"\)/,
      );

      const catalog = JSON.parse(
        fs.readFileSync(
          path.join(value.root, "frontend", "i18n", "en-GB.json"),
          "utf8",
        ),
      ) as Record<string, string>;
      assert.equal(catalog["extensions.documents.label"], "Documents");
      assert.equal(
        catalog["extensions.documents.contribution.label"],
        "Related documents",
      );
    },
  );

  withFixture(
    fixture(`
import { defineExtension } from "@plugmatica/plugin-sdk";

const target = {} as any;

export default defineExtension({
  target,
  module: "./CustomerDocumentsTab",
  contribution: "documents",
  contribute: (runtime) => ({
    key: "documents",
    description: "Documents attached to this customer",
    render: () => null,
  }),
});
`),
    (value) => {
      const result = runFix(value, "plugmatica.customer-documents");

      assert.equal(result.applied.length, 1);
      assert.equal(result.skipped.length, 0);
      const rewritten = fs.readFileSync(value.sourceFile, "utf8");
      assert.match(
        rewritten,
        /description: runtime\.t\("extensions\.documents\.description"\)/,
      );
    },
  );

  console.log("plugin i18n fixer tests passed");

  withFixture(
    fixture(`
export default function DocumentsPage({ count }: { count: number }) {
  const tabs = [{ label: \`Versions (\${count})\` }];
  return <button aria-label={\`Open version \${count}\`}>{\`Version \${count}\`}</button>;
}
`),
    (value) => {
      const before = fs.readFileSync(value.sourceFile, "utf8");
      const result = runFix(value);

      assert.equal(result.applied.length, 0);
      assert.equal(result.skipped.length, 3);
      assert.ok(
        result.skipped.some((item) => item.defaultMessage === "Versions (…)"),
      );
      assert.ok(
        result.skipped.some((item) => item.defaultMessage === "Open version …"),
      );
      assert.ok(
        result.skipped.some((item) => item.defaultMessage === "Version …"),
      );
      assert.ok(
        result.skipped.every((item) => item.reason.includes('t("key"')),
      );
      assert.equal(fs.readFileSync(value.sourceFile, "utf8"), before);
      assert.equal(
        fs.existsSync(path.join(value.root, "frontend", "i18n", "en-GB.json")),
        false,
      );
    },
  );

  // Existing SDK imports must be extended without creating competing imports.
  withFixture(
    fixture(`
import { PluginMessage } from "@plugmatica/plugin-sdk";
const columns = [{ accessorKey: "name", header: "Full name" }];
export default function DocumentsPage() {
  return <button>Save document</button>;
}
`),
    (value) => {
      assert.equal(runFix(value).applied.length, 2);
      const source = fs.readFileSync(value.sourceFile, "utf8");
      assert.match(
        source,
        /import \{ PluginMessage, usePluginI18n \} from "@plugmatica\/plugin-sdk"/,
      );
      assert.match(source, /const \{ t \} = usePluginI18n\(\)/);
      assert.match(source, /header: \(\) => <PluginMessage/);
    },
  );
});
