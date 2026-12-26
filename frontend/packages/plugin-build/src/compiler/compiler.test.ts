import { test as vitestTest } from "vitest";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { compilePluginSource } from "./analyze";
import { transformCompiledSource } from "./transform";
import { formatScanIssues } from "../generate";
import { scanPluginI18nSource, fixPluginI18n } from "../i18n";

vitestTest("compiler — compiler contracts", async () => {
  function withScratch(prefix: string, run: (dir: string) => void): void {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    try {
      run(dir);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  function withSource(source: string, run: (dir: string) => void): void {
    withScratch("plugmatica-compiler-", (dir) => {
      fs.writeFileSync(path.join(dir, "Page.tsx"), source);
      run(dir);
    });
  }

  // Dialog actions are one compiler-visible ordered collection, even when hidden
  // at runtime. Their public identity remains stable as the array is reordered.
  withSource(
    `
  import { Dialog } from "@plugmatica/ui-kit";
  export function Roles() {
    return <Dialog extension="users-access.roles-dialog"
      title="Roles"
      actions={[
        { key: "cancel" },
        { key: "preview", label: "Preview", hidden: true },
        { key: "save" },
        { key: "audit", extension: "users-access.audit.open", label: "Audit" },
      ]}
      onAction={() => undefined}
    />;
  }
`,
    (dir) => {
      const result = compilePluginSource(dir);
      assert.deepEqual(result.issues, []);
      const keys = result.surfaces.map(
        (surface) => `${surface.surface}:${surface.key}`,
      );
      assert.deepEqual(keys, [
        "action:users-access.audit.open",
        "action:users-access.roles-dialog.cancel",
        "action:users-access.roles-dialog.preview",
        "action:users-access.roles-dialog.save",
        "dialog:users-access.roles-dialog",
      ]);
      const owner = result.nodes.find((node) => node.surface === "dialog");
      assert.equal(owner?.key, "users-access.roles-dialog");
      const saved = result.nodes.find(
        (node) => node.key === "users-access.roles-dialog.save",
      );
      assert.equal(saved?.source.component, "Dialog.actions");
    },
  );

  // SettingsSection has the same ordered, compiler-visible action identities as
  // Dialog, while retaining its older JSX action-content compatibility path.
  withSource(
    `
  import { SettingsSection } from "@plugmatica/ui-kit";
  export function Preferences() {
    return <SettingsSection extension="settings.preferences"
      actions={[
        { key: "reset" },
        { key: "preview", label: "Preview" },
        { key: "save", hidden: true },
      ]}
      onSave={() => undefined}
      onReset={() => undefined}
    />;
  }
`,
    (dir) => {
      const result = compilePluginSource(dir);
      assert.deepEqual(result.issues, []);
      assert.deepEqual(
        result.surfaces.map((entry) => `${entry.surface}:${entry.key}`),
        [
          "action:settings.preferences.preview",
          "action:settings.preferences.reset",
          "action:settings.preferences.save",
          "settings_section:settings.preferences",
        ],
      );
      const preview = result.nodes.find(
        (entry) => entry.key === "settings.preferences.preview",
      );
      assert.equal(preview?.source.component, "SettingsSection.actions");
    },
  );

  withSource(
    `
  import { Button, SettingsSection } from "@plugmatica/ui-kit";
  export function Legacy() {
    return <SettingsSection extension="settings.legacy"
      actions={<Button extension="preview" action={() => undefined}>Preview</Button>}
    />;
  }
`,
    (dir) => {
      const result = compilePluginSource(dir);
      assert.deepEqual(result.issues, []);
      assert.ok(
        result.surfaces.some(
          (entry) => entry.key === "settings.legacy.preview",
        ),
      );
    },
  );

  withSource(
    `
  import { Button, SettingsSection } from "@plugmatica/ui-kit";
  export function LegacyList() {
    return <SettingsSection extension="settings.legacy-list"
      actions={[
        <Button key="first" extension="first" action={() => undefined}>First</Button>,
        <Button key="second" extension="second" action={() => undefined}>Second</Button>,
      ]}
    />;
  }
`,
    (dir) => {
      const result = compilePluginSource(dir);
      assert.deepEqual(result.issues, []);
      assert.ok(
        result.surfaces.some(
          (entry) => entry.key === "settings.legacy-list.first",
        ),
      );
      assert.ok(
        result.surfaces.some(
          (entry) => entry.key === "settings.legacy-list.second",
        ),
      );
    },
  );

  const representativeSource = `
import {
  Form,
  Button,
  Card,
  DataTable,
  Tabs,
  Panel,
  SettingsSection,
} from "@plugmatica/ui-kit";

const actions = {
  save: async () => undefined,
  edit: async () => undefined,
};

async function saveCustomer() {}

export function CustomerDetail() {
  const columns = [
    { accessorKey: "email" },
    {
      id: "status",
      accessorKey: "status",
      cell: () => <Button action={actions.edit}>Edit</Button>,
    },
  ];

  const tabs = [
    { key: "activity", value: "activity", label: "Activity", content: null },
    { value: "history", label: "History", content: null },
  ];

  return (
    <Form extension="customer.detail.form" form={{} as any} onSubmit={() => undefined}>
      <Form.Input name="email" />
      <Form.Input extension="billing-email" name="emailForBilling" />
      <Button action={actions.save}>Save</Button>
      <Button action={saveCustomer}>Save customer</Button>
      <Button type="submit">Submit</Button>
      <Button type="reset">Reset</Button>
      <DataTable columns={columns} data={[]} />
      <Tabs items={tabs} />
      <Form.Wizard>
        <Form.Step stepKey="identity" title="Identity">One</Form.Step>
        <Form.Step stepKey="review" title="Review">Two</Form.Step>
      </Form.Wizard>
      <Card>Summary</Card>
      <Panel>Panel</Panel>
      <SettingsSection>Settings</SettingsSection>
    </Form>
  );
}
`;

  withSource(representativeSource, (dir) => {
    const compiled = compilePluginSource(dir);
    assert.deepEqual(compiled.issues, []);

    const surfaces = compiled.surfaces.map(
      (surface) => `${surface.surface}:${surface.key}`,
    );
    assert.deepEqual(surfaces, [
      "action:customer.detail.form.reset",
      "action:customer.detail.form.save",
      "action:customer.detail.form.save-customer",
      "action:customer.detail.form.submit",
      "action:customer.detail.form.table.edit",
      "card:customer.detail.form.card",
      "field:customer.detail.form.billing-email",
      "field:customer.detail.form.email",
      "form:customer.detail.form",
      "panel:customer.detail.form.panel",
      "settings_section:customer.detail.form.settings",
      "table:customer.detail.form.table",
      "tabs:customer.detail.form.tabs",
      "wizard:customer.detail.form.wizard",
    ]);

    const anchors = compiled.nodes
      .filter((node) => !node.emitsSurface)
      .map((node) => `${node.semanticKind}:${node.key}`);
    assert.deepEqual(anchors, [
      "table-column:customer.detail.form.table.email",
      "table-column:customer.detail.form.table.status",
      "tab-item:customer.detail.form.tabs.activity",
      "tab-item:customer.detail.form.tabs.history",
      "wizard-step:customer.detail.form.wizard.identity",
      "wizard-step:customer.detail.form.wizard.review",
    ]);

    const email = compiled.nodes.find(
      (node) => node.semanticKind === "field" && node.key.endsWith(".email"),
    );
    assert.equal(email?.source.component, "Form.Input");
    assert.equal(email?.source.semanticSourceName, "email");
    assert.equal(typeof email?.source.range?.line, "number");

    // Diagnostic source metadata must never be persisted into generated public surfaces.
    for (const surface of compiled.surfaces) {
      const metadata = JSON.stringify(surface.metadata ?? {});
      assert.equal(metadata.includes("Page.tsx"), false);
      assert.equal(metadata.includes('"line"'), false);
      assert.equal(metadata.includes('"column"'), false);
    }

    const file = compiled.files[0];
    const transformed = transformCompiledSource(file.sourceText, file);
    assert.equal(
      transformed.includes('extension="customer.detail.form"'),
      false,
    );

    const runtimeNodes = compiled.nodes.filter(
      (candidate) => candidate.runtime,
    );
    assert.equal(
      transformed.split("__pmExtension=").length - 1,
      runtimeNodes.length,
    );
    for (const node of runtimeNodes) {
      assert.ok(
        transformed.includes(`key: "${node.key}"`),
        `runtime transform is missing private metadata key=${node.key}`,
      );
      assert.ok(
        transformed.includes(`surface: "${node.surface}"`),
        `runtime transform is missing private metadata surface=${node.surface}`,
      );
      assert.ok(
        transformed.includes(`id: "${node.contract.id}"`),
        `runtime transform is missing standard contract id=${node.contract.id}`,
      );
      assert.ok(
        transformed.includes(`version: "${node.contract.version}"`),
        `runtime transform is missing standard contract version=${node.contract.version}`,
      );
      assert.equal(node.runtime?.contract.id, node.contract.id);
      assert.equal(node.runtime?.contract.version, node.contract.version);
    }
    assert.equal(
      transformed.includes('extensionKey="customer.detail.form"'),
      false,
    );
    assert.equal(
      transformed.includes('actionKey="customer.detail.form.save"'),
      false,
    );

    const runtimeSurfaceKeys = new Set(
      compiled.nodes
        .filter((node) => node.emitsSurface && node.runtime)
        .map((node) => `${node.surface}:${node.runtime!.key}`),
    );
    assert.deepEqual(new Set(surfaces), runtimeSurfaceKeys);
  });

  // defineActions() is compiler-recognisable and preserves the declaration key
  // even when plugin code aliases/destructures an action before rendering it.
  withSource(
    `
  import { Button, Form } from "@plugmatica/ui-kit";
  import { defineActions as actionsOf } from "@plugmatica/plugin-sdk";

  const actions = actionsOf({
    saveCustomer: async () => undefined,
    refresh: async () => undefined,
  });
  const persist = actions.saveCustomer;
  const { refresh: reload } = actions;

  export function Page() {
    return <Form extension="customer.detail.form" form={{} as any} onSubmit={() => undefined}>
      <Button action={persist}>Persist</Button>
      <Button action={reload}>Reload</Button>
    </Form>;
  }
  `,
    (dir) => {
      const result = compilePluginSource(dir);
      assert.deepEqual(result.issues, []);
      const actionKeys = result.surfaces
        .filter((surface) => surface.surface === "action")
        .map((surface) => surface.key);
      assert.deepEqual(actionKeys, [
        "customer.detail.form.refresh",
        "customer.detail.form.save-customer",
      ]);
      assert.equal(
        actionKeys.some((key) => key.endsWith(".persist")),
        false,
      );
      assert.equal(
        actionKeys.some((key) => key.endsWith(".reload")),
        false,
      );
    },
  );

  withSource(
    `
  import {
    defineActions,
    defineEventHandler,
    defineExtension,
    defineOperationHook,
    defineProvider,
  } from "@plugmatica/plugin-sdk";

  const actions = defineActions({ save: async () => undefined, refresh: async () => undefined });
  const ui = defineExtension({ target: customer.detail.related, component: CustomerDocuments });
  const provider = defineProvider({ target: customer.providers.displayName, provide: () => "Customer" });
  const handler = defineEventHandler({ target: customer.events.saved, handle: async () => undefined });
  const hook = defineOperationHook({ target: customer.detail.form.submit, before: () => undefined });
  void actions; void ui; void provider; void handler; void hook;
  `,
    (dir) => {
      const result = compilePluginSource(dir);
      assert.deepEqual(
        result.sdkDefinitions.map((definition) => definition.helper),
        [
          "defineActions",
          "defineExtension",
          "defineProvider",
          "defineEventHandler",
          "defineOperationHook",
        ],
      );
      assert.deepEqual(result.sdkDefinitions[0]?.semanticKeys, [
        "refresh",
        "save",
      ]);
      assert.equal(
        result.sdkDefinitions[1]?.targetExpression,
        "customer.detail.related",
      );
      assert.equal(
        result.sdkDefinitions[2]?.targetExpression,
        "customer.providers.displayName",
      );
      assert.equal(
        result.sdkDefinitions[3]?.targetExpression,
        "customer.events.saved",
      );
      assert.equal(
        result.sdkDefinitions[4]?.targetExpression,
        "customer.detail.form.submit",
      );
      assert.deepEqual(result.currentExtensionContract, {
        surfaces: [],
        events: [],
        providers: [],
      });
    },
  );

  // Compiler diagnostics must remain precise, actionable, and safe for CLI output.
  withScratch("plugmatica-compiler-diagnostics-", (dir) => {
    fs.writeFileSync(
      path.join(dir, "Bad.tsx"),
      `
    import { Button, Card, DataTable, Form } from "@plugmatica/ui-kit";
    import { defineActions } from "@plugmatica/plugin-sdk";
    const actions = defineActions({ save: async () => undefined });
    const t = (value: string) => value;
    const columns = [{ id: t("name"), header: "Name" }];
    export function Duplicate(){ return <Form extension="customer.form" form={{} as any} onSubmit={async()=>undefined}><Button action={actions.save}>One</Button><Button action={actions.save}>Two</Button></Form>; }
    export function Translated(){ return <Card extension={t("customer.card")} />; }
    export function TranslatedColumn(){ return <DataTable extension="customer.table" columns={columns} data={[]} />; }
    export function Random(){ return <Card extension={String(Math.random())} />; }
  `,
    );
    const issues = compilePluginSource(dir).issues;
    for (const code of [
      "duplicate_action_identity",
      "translated_label_identity",
      "dynamic_explicit_identity",
    ])
      assert.ok(
        issues.some((issue) => issue.code === code),
        code,
      );
    const output = formatScanIssues(issues);
    assert.match(output, /Bad\.tsx:\d+:\d+/);
    assert.match(output, /> .*<Card extension=/);
    assert.match(output, /Fix:/);
    assert.doesNotMatch(output, /^ERROR dynamic_explicit_identity/m);
  });

  // Authored .test/.spec/__tests__ files cannot enter shipping semantic or i18n input.
  withScratch("plugmatica-non-shipping-tests-", (root) => {
    const src = path.join(root, "src");
    fs.mkdirSync(path.join(src, "__tests__"), { recursive: true });
    const fixture =
      'import { Card, Typography } from "@plugmatica/ui-kit"; export default () => <Card extension="shipping.card"><Typography>Only a test fixture</Typography></Card>;';
    const fixtures = [
      "Panel.test.tsx",
      "Panel.spec.jsx",
      "__tests__/Fixture.tsx",
    ];
    fs.writeFileSync(
      path.join(src, "Page.tsx"),
      'import { Card } from "@plugmatica/ui-kit"; export default () => <Card extension="shipping.card" />;',
    );
    for (const file of fixtures)
      fs.writeFileSync(path.join(src, file), fixture);
    const compiled = compilePluginSource(src);
    assert.deepEqual(
      compiled.files.map((file) => file.file),
      ["Page.tsx"],
    );
    assert.equal(
      compiled.issues.some((issue) => issue.severity === "error"),
      false,
    );
    assert.deepEqual(
      scanPluginI18nSource(src, "fixture.shipping", true).issues,
      [],
    );
    fixPluginI18n({
      pluginKey: "fixture.shipping",
      sourceDir: src,
      frontendRoot: root,
    });
    for (const file of fixtures)
      assert.equal(fs.readFileSync(path.join(src, file), "utf8"), fixture);
    fs.writeFileSync(path.join(src, "Contest.tsx"), fixture);
    assert.ok(
      compilePluginSource(src).files.some(
        (file) => file.file === "Contest.tsx",
      ),
    );
    assert.ok(
      scanPluginI18nSource(src, "fixture.shipping", true).issues.some((issue) =>
        issue.code.startsWith("raw_ui_"),
      ),
    );
  });

  // Historical state, generated files and registry availability are not compiler inputs.
  const clean = fs.mkdtempSync(
    path.join(os.tmpdir(), "plugmatica-compiler-clean-"),
  );
  const established = fs.mkdtempSync(
    path.join(os.tmpdir(), "plugmatica-compiler-established-"),
  );
  try {
    fs.writeFileSync(path.join(clean, "Page.tsx"), representativeSource);
    fs.writeFileSync(path.join(established, "Page.tsx"), representativeSource);
    fs.writeFileSync(
      path.join(established, "plugmatica.contract.json"),
      JSON.stringify({ surfaces: [{ key: "historical.must.not.win" }] }),
    );
    fs.mkdirSync(path.join(established, "registry-cache"));
    fs.writeFileSync(
      path.join(established, "registry-cache", "published-manifest.json"),
      JSON.stringify({ extensionSurfaces: [{ key: "registry.must.not.win" }] }),
    );
    fs.mkdirSync(path.join(established, "dist"));
    fs.writeFileSync(
      path.join(established, "dist", "manifest.json"),
      JSON.stringify({
        extensionSurfaces: [{ key: "generated.must.not.win" }],
      }),
    );

    const cleanResult = compilePluginSource(clean);
    const establishedResult = compilePluginSource(established);
    assert.deepEqual(
      establishedResult.currentExtensionContract,
      cleanResult.currentExtensionContract,
    );
    assert.deepEqual(
      establishedResult.nodes.map(
        ({ key, semanticKind, surface, scope, point, operation }) => ({
          key,
          semanticKind,
          surface,
          scope,
          point,
          operation,
        }),
      ),
      cleanResult.nodes.map(
        ({ key, semanticKind, surface, scope, point, operation }) => ({
          key,
          semanticKind,
          surface,
          scope,
          point,
          operation,
        }),
      ),
    );
  } finally {
    fs.rmSync(clean, { recursive: true, force: true });
    fs.rmSync(established, { recursive: true, force: true });
  }

  withSource(
    `
  import { Form, Card } from "@plugmatica/ui-kit";
  export function Page() {
    return <Form extension="customer.detail.form" form={{} as any} onSubmit={() => undefined}>
      <Card>One</Card>
      <Card>Two</Card>
    </Form>;
  }
  `,
    (dir) => {
      const result = compilePluginSource(dir);
      const ambiguity = result.issues.filter(
        (issue) => issue.code === "ambiguous_semantic_container",
      );
      assert.equal(ambiguity.length, 2);
      assert.ok(
        ambiguity.every((issue) => issue.message.includes("Page.tsx:")),
      );
      assert.equal(
        result.surfaces.some((surface) => surface.key.includes("card-1")),
        false,
      );
    },
  );

  withSource(
    `
  import { Form } from "@plugmatica/ui-kit";
  export function Page() {
    return <Form extension="customer.detail.form" form={{} as any} onSubmit={() => undefined}>
      <Form.Input name="email" />
      <Form.Input name="email" />
    </Form>;
  }
  `,
    (dir) => {
      const result = compilePluginSource(dir);
      const duplicates = result.issues.filter(
        (issue) => issue.code === "duplicate_extension_identity",
      );
      assert.equal(duplicates.length, 2);
      assert.ok(
        duplicates.every((issue) =>
          issue.message.match(/Page\.tsx:\d+:\d+.*Page\.tsx:\d+:\d+/),
        ),
      );
    },
  );

  withSource(
    `
  import { Button } from "@plugmatica/ui-kit";
  export function Page() {
    return <>
      <Button extension="customer.action">One</Button>
      <Button extension="customer.action">Two</Button>
    </>;
  }
  `,
    (dir) => {
      const result = compilePluginSource(dir);
      const duplicates = result.issues.filter(
        (issue) => issue.code === "duplicate_action_identity",
      );
      assert.equal(duplicates.length, 2);
      assert.notEqual(duplicates[0]?.line, duplicates[1]?.line);
    },
  );

  withSource(
    `
  import { Button } from "@plugmatica/ui-kit";
  export function Page() {
    const actions = <Button extension="customer.node.menu">Menu</Button>;
    return <section>{actions}</section>;
  }
  `,
    (dir) => {
      const result = compilePluginSource(dir);
      assert.equal(
        result.issues.some(
          (issue) => issue.code === "duplicate_action_identity",
        ),
        false,
      );
    },
  );

  withSource(
    `
  import { Card, Grid } from "@plugmatica/ui-kit";
  export function Page() {
    const cards = [
      { key: "total" },
      { key: "active" },
      { key: "newThisMonth" },
    ];
    return <Grid extension="customer.metrics">
      {cards.map((card) => <Card extension="customer.metric" instanceKey={card.key} />)}
    </Grid>;
  }
  `,
    (dir) => {
      const result = compilePluginSource(dir);
      const repeated = result.issues.filter(
        (issue) =>
          issue.code === "static_semantic_instances_share_public_identity",
      );
      assert.equal(repeated.length, 1);
      assert.equal(repeated[0]?.severity, "error");
      assert.ok(
        repeated[0]?.message.includes("'total', 'active', 'newThisMonth'"),
      );
    },
  );

  withSource(
    `
  import { Card, Grid } from "@plugmatica/ui-kit";
  export function Page() {
    const cards = [
      { key: "one" },
      { key: "two" },
    ];
    return <Grid extension="customer.metrics">
      {cards.map((card) => <Card instanceKey={card.key} />)}
    </Grid>;
  }
  `,
    (dir) => {
      const repeated = compilePluginSource(dir).issues.filter(
        (issue) =>
          issue.code === "static_semantic_instances_share_public_identity",
      );
      assert.equal(repeated.length, 1);
      assert.ok(repeated[0]?.message.includes("'customer.metrics.card'"));
    },
  );

  withSource(
    `
  import { Card, Grid } from "@plugmatica/ui-kit";
  import { defineRepeatedInstances } from "@plugmatica/plugin-sdk";
  export function Page() {
    const cards = defineRepeatedInstances([
      { key: "one" },
      { key: "two" },
    ]);
    return <Grid extension="customer.results">
      {cards.map((card) => <Card extension="customer.result" instanceKey={card.key} />)}
    </Grid>;
  }
  `,
    (dir) => {
      const codes = compilePluginSource(dir).issues.map((issue) => issue.code);
      assert.equal(
        codes.includes("static_semantic_instances_share_public_identity"),
        false,
      );
    },
  );

  withSource(
    `
  import { Card, Grid } from "@plugmatica/ui-kit";
  export function Page({ rows }: { rows: Array<{ id: string }> }) {
    return <Grid extension="customer.results">
      {rows.map((row) => <Card extension="customer.result" instanceKey={row.id} />)}
    </Grid>;
  }
  `,
    (dir) => {
      const codes = compilePluginSource(dir).issues.map((issue) => issue.code);
      assert.equal(
        codes.includes("static_semantic_instances_share_public_identity"),
        false,
      );
    },
  );

  withSource(
    `
  import { Form, Button } from "@plugmatica/ui-kit";
  const dynamicScope = getScope();
  export function Page({ fieldName }: { fieldName: string }) {
    return <Form extension={dynamicScope} form={{} as any} onSubmit={() => undefined}>
      <Form.Input name={fieldName} />
      <Button action={() => undefined}>Inline</Button>
    </Form>;
  }
  `,
    (dir) => {
      const codes = compilePluginSource(dir).issues.map((issue) => issue.code);
      assert.ok(codes.includes("dynamic_explicit_identity"));
    },
  );

  withSource(
    `
  import { Form, Button } from "@plugmatica/ui-kit";
  export function Page({ fieldName }: { fieldName: string }) {
    return <Form extension="customer.detail.form" form={{} as any} onSubmit={() => undefined}>
      <Form.Input name={fieldName} />
      <Button action={() => undefined}>Inline</Button>
    </Form>;
  }
  `,
    (dir) => {
      const codes = compilePluginSource(dir).issues.map((issue) => issue.code);
      assert.ok(codes.includes("dynamic_field_identity"));
      assert.ok(codes.includes("ambiguous_action_identity"));
    },
  );

  withSource(
    `
  import { Form, Card, Button } from "@plugmatica/ui-kit";
  const actions = { save: () => undefined };
  export function Page() {
    return <Form extension="customer.detail.form" form={{} as any} onSubmit={() => undefined}>
      <Card extensions={false}>
        <Button action={actions.save}>Save</Button>
      </Card>
    </Form>;
  }
  `,
    (dir) => {
      const result = compilePluginSource(dir);
      assert.ok(
        result.issues.some(
          (issue) => issue.code === "semantic_extensions_opt_out_removed",
        ),
      );
      assert.ok(
        result.surfaces.some(
          (surface) =>
            surface.surface === "card" &&
            surface.key === "customer.detail.form.card",
        ),
      );
      assert.ok(
        result.surfaces.some(
          (surface) =>
            surface.surface === "action" &&
            surface.key === "customer.detail.form.card.save",
        ),
      );
    },
  );

  withSource(
    `
  import { Form, Card } from "@plugmatica/ui-kit";
  export function Page({ enabled }: { enabled: boolean }) {
    return <Form extension="customer.detail.form" form={{} as any} onSubmit={() => undefined}>
      <Card extensions={enabled}>Summary</Card>
    </Form>;
  }
  `,
    (dir) => {
      const result = compilePluginSource(dir);
      assert.ok(
        result.issues.some(
          (issue) => issue.code === "semantic_extensions_opt_out_removed",
        ),
      );
      assert.ok(result.surfaces.some((surface) => surface.surface === "card"));
    },
  );

  withSource(
    `
  import { Form, FormInput, FormDatePicker, FormInputNumber } from "@plugmatica/ui-kit";
  export function Page() {
    return <Form extension="customer.detail.form" form={{} as any} onSubmit={() => undefined}>
      <FormInput name="email" />
      <FormDatePicker name="birthday" />
      <FormInputNumber name="quantity" />
    </Form>;
  }
  `,
    (dir) => {
      const result = compilePluginSource(dir);
      assert.deepEqual(result.issues, []);
      assert.deepEqual(
        result.surfaces
          .filter((surface) => surface.surface === "field")
          .map((surface) => surface.key),
        [
          "customer.detail.form.birthday",
          "customer.detail.form.email",
          "customer.detail.form.quantity",
        ],
      );
    },
  );

  // Capability-resolved target tokens materialise without naming a provider plugin.
  withSource(
    `
  import { defineExtension } from "@plugmatica/plugin-sdk";
  const relatedTarget = { __pmTarget: "ui", resolution: "capability", required: true, surface: "tabs", key: "customer.detail.related", point: "items", contract: { id: "plugmatica.ui.tabs", version: "^1.0.0" } } as const;
  const CustomerContacts = () => null;
  export const related = defineExtension({ target: relatedTarget, module: "./CustomerContacts", component: CustomerContacts });
  `,
    (dir) => {
      const result = compilePluginSource(dir);
      assert.deepEqual(result.issues, []);
      assert.deepEqual(result.contributions, [
        {
          kind: "ui",
          key: "customer-contacts",
          module: "./CustomerContacts",
          order: 1000,
          contract: { id: "plugmatica.ui.tabs", version: "^1.0.0" },
          target: {
            capability: { required: true },
            surface: "tabs",
            key: "customer.detail.related",
            point: "items",
          },
        },
      ]);
    },
  );

  // Generated dependency target tokens are resolved by the TypeScript checker and
  // materialised into complete backend-facing contribution descriptors. No target
  // plugin/surface/key/point/contract strings are repeated by the consumer.
  withScratch("plugmatica-typed-targets-", (dir) => {
    fs.mkdirSync(path.join(dir, "extensions"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "extensions", "index.ts"),
      `export const customer = {
        detail: {
          tabs: { $points: { items: {
            __pmTarget: "ui",
            plugin: "plugmatica.customer",
            pluginVersion: "2.4.0",
            surface: "tabs",
            key: "customer.detail.tabs",
            point: "items",
            contract: { id: "plugmatica.ui.tabs", version: "^1.0.0" }
          } } },
          form: { $operations: { submit: {
            __pmTarget: "operation",
            plugin: "plugmatica.customer",
            pluginVersion: "2.4.0",
            surface: "form",
            key: "customer.detail.form",
            operation: "submit",
            contract: { id: "plugmatica.ui.form", version: "^1.0.0" }
          } } }
        },
        $events: { saved: {
          __pmTarget: "event",
          plugin: "plugmatica.customer",
          pluginVersion: "2.4.0",
          event: "customer.saved",
          contract: { id: "acme.customer.saved", version: "^1.0.0" }
        } },
        $providers: { displayName: {
          __pmTarget: "provider",
          plugin: "plugmatica.customer",
          pluginVersion: "2.4.0",
          provider: "customer.display-name",
          contract: { id: "acme.customer.display-name", version: "^1.0.0" }
        } }
      } as const;\n`,
    );
    fs.writeFileSync(
      path.join(dir, "Contributions.ts"),
      `import { customer } from "./extensions/index";
       import { defineExtension, defineOperationHook, defineEventHandler, defineProvider } from "@plugmatica/plugin-sdk";
       const CustomerDocuments = (_props: { context: any }) => null;
       export const ui = defineExtension({
         target: customer.detail.tabs.$points.items,
         module: "./CustomerDocuments",
         component: CustomerDocuments,
       });
       export const hook = defineOperationHook({
         target: customer.detail.form.$operations.submit,
         module: "./BeforeSubmit",
         before: ({ payload }: any) => ({ kind: "continue", payload }),
         after: ({ result }: any) => result,
       });
       export const handler = defineEventHandler({
         target: customer.$events.saved,
         module: "./CustomerSavedHandler",
         handle: async () => undefined,
       });
       export const provider = defineProvider({
         target: customer.$providers.displayName,
         module: "./CustomerDisplayName",
         provide: () => "Customer",
       });\n`,
    );

    const result = compilePluginSource(dir);
    assert.deepEqual(result.issues, []);
    assert.equal(result.sdkDefinitions.filter((item) => item.target).length, 4);
    assert.deepEqual(
      result.contributions.map((item) => item.key),
      [
        "before-submit",
        "customer-display-name",
        "customer-documents",
        "customer-saved-handler",
      ],
    );
    const ui = result.contributions.find((item) => item.kind === "ui");
    assert.deepEqual(ui, {
      kind: "ui",
      key: "customer-documents",
      module: "./CustomerDocuments",
      order: 1000,
      contract: { id: "plugmatica.ui.tabs", version: "^1.0.0" },
      target: {
        plugin: "plugmatica.customer",
        surface: "tabs",
        key: "customer.detail.tabs",
        point: "items",
      },
    });
    const hook = result.contributions.find(
      (item) => item.kind === "operation_hook",
    );
    assert.deepEqual(hook && "phases" in hook ? hook.phases : undefined, [
      "before",
      "after",
    ]);
  });

  // A self-closing custom header delegates JSX through a prop. It must be
  // traversed once, in the same way as a paired JSX element.
  withSource(
    `
import { Button, Card } from "@plugmatica/ui-kit";
function Header(props: { actions: unknown }) { return null; }
export function Page() {
  return <Card extension="customer"><Header actions={<Button extension="save" onClick={() => {}}>Save</Button>} /></Card>;
}
`,
    (dir) => {
      const result = compilePluginSource(dir);
      assert.deepEqual(result.issues, []);
      assert.equal(
        result.nodes.filter((node) => node.key === "customer.save").length,
        1,
      );
    },
  );

  withSource(
    `
import { Card, Grid, Page, PageHeader } from "@plugmatica/ui-kit";
export default function OverviewRoute() {
  return <Page>
    <PageHeader title="Overview" />
    <Grid><Card extension="customer.overview.growth">Growth</Card></Grid>
  </Page>;
}
`,
    (dir) => {
      const result = compilePluginSource(dir, {
        pageRoutes: [{ key: "customer.overview", module: "./Page" }],
      });
      assert.deepEqual(result.issues, []);
      assert.ok(
        result.surfaces.some(
          (surface) =>
            surface.surface === "page" && surface.key === "customer.overview",
        ),
      );
      assert.ok(
        result.surfaces.some(
          (surface) =>
            surface.surface === "page_header" &&
            surface.key === "customer.overview.header",
        ),
      );
      assert.ok(
        result.surfaces.some(
          (surface) =>
            surface.surface === "grid" &&
            surface.key === "customer.overview.layout",
        ),
      );
      assert.ok(
        result.surfaces.some(
          (surface) =>
            surface.surface === "card" &&
            surface.key === "customer.overview.growth",
        ),
      );

      const page = result.surfaces.find(
        (surface) =>
          surface.surface === "page" && surface.key === "customer.overview",
      );
      const pageItems = page?.points.find((point) => point.key === "items");
      assert.deepEqual(pageItems?.ownerAnchors, [
        "customer.overview",
        "customer.overview.header",
        "customer.overview.layout",
      ]);
      assert.equal(pageItems?.ownerAnchorsComplete, undefined);
    },
  );

  withSource(
    `
import { Grid } from "@plugmatica/ui-kit";
import { Stat } from "@plugmatica/data-viz";
export function Dashboard() {
  return <Grid extension="health.stats">
    <Stat label="Healthy" value={10} />
    <Stat label="Critical" value={2} />
  </Grid>;
}
`,
    (dir) => {
      const compiled = compilePluginSource(dir);
      const duplicates = compiled.issues.filter(
        (issue) => issue.code === "duplicate_extension_identity",
      );
      assert.equal(duplicates.length, 2);
      assert.ok(
        duplicates.every((issue) =>
          issue.suggestion?.includes('extension="healthy"'),
        ),
      );
    },
  );

  withSource(
    `
import { Grid } from "@plugmatica/ui-kit";
import { Stat } from "@plugmatica/data-viz";
export function Dashboard() {
  return <Grid extension="health.stats">
    <Stat extension="healthy" label="Healthy" value={10} />
    <Stat extension="critical" label="Critical" value={2} />
  </Grid>;
}
`,
    (dir) => {
      const compiled = compilePluginSource(dir);
      assert.deepEqual(compiled.issues, []);
      assert.deepEqual(
        compiled.surfaces
          .filter((surface) => surface.surface === "metric")
          .map((surface) => surface.key),
        ["health.stats.critical", "health.stats.healthy"],
      );
    },
  );

  withSource(
    `
import { LineChart, Sparkline, Stat } from "@plugmatica/data-viz";
const data = [{ at: "2026-01-01", value: 10 }];
export function Dashboard() {
  return <>
    <Stat extension="orders.total" label="Orders" value={10} />
    <LineChart
      extension="orders.trend"
      label="Orders trend"
      description="Orders over time"
      data={data}
      x={{ field: "at", scale: "time" }}
      series={[{ field: "value", label: "Orders" }]}
    />
    <Sparkline
      extension="orders.sparkline"
      label="Orders sparkline"
      data={data}
      xField="at"
      yField="value"
    />
  </>;
}
`,
    (dir) => {
      const compiled = compilePluginSource(dir);
      assert.deepEqual(compiled.issues, []);
      assert.deepEqual(
        compiled.surfaces.map((surface) => `${surface.surface}:${surface.key}`),
        ["chart:orders.sparkline", "chart:orders.trend", "metric:orders.total"],
      );

      const transformed = transformCompiledSource(
        compiled.files[0]!.sourceText,
        compiled.files[0]!,
      );
      assert.ok(transformed.includes('surface: "chart"'));
      assert.ok(transformed.includes('surface: "metric"'));
    },
  );

  // Explicit overrides that resolve to exactly the compiler-derived semantic key are
  // safe to remove. Intentional ABI overrides remain untouched and warning-free.
  withSource(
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
    (dir) => {
      const compiled = compilePluginSource(dir);
      const redundant = compiled.issues.filter(
        (issue) => issue.code === "redundant_extension_override",
      );
      assert.equal(redundant.length, 1);
      assert.equal(redundant[0]?.severity, "warning");
      assert.match(redundant[0]?.message ?? "", /contact\.form\.email/);
      assert.equal(redundant[0]?.fix?.kind, "remove-range");

      const billing = compiled.nodes.find(
        (node) => node.key === "contact.form.legacy-email",
      );
      assert.equal(billing?.identitySource, "extension");
    },
  );

  // Ordinary extracted React components may carry stable form-field semantics
  // across a caller boundary. The reusable source keeps one relative runtime
  // identity while the public contract materialises the field under each form.
  withScratch("plugmatica-extracted-field-", (dir) => {
    fs.writeFileSync(
      path.join(dir, "CustomerField.tsx"),
      `
      import { Form } from "@plugmatica/ui-kit";

      export function CustomerField() {
        return <Form.Select name="customerPid" />;
      }
      `,
    );
    fs.writeFileSync(
      path.join(dir, "Forms.tsx"),
      `
      import { Form, Grid } from "@plugmatica/ui-kit";
      import { CustomerField } from "./CustomerField";

      export function CreateContact() {
        return (
          <Form extension="contact.create.form" form={{} as any} onSubmit={() => undefined}>
            <Grid><CustomerField /></Grid>
          </Form>
        );
      }

      export function EditContact() {
        return (
          <Form extension="contact.edit.form" form={{} as any} onSubmit={() => undefined}>
            <Grid><CustomerField /></Grid>
          </Form>
        );
      }
      `,
    );

    const compiled = compilePluginSource(dir);
    assert.deepEqual(compiled.issues, []);
    assert.deepEqual(
      compiled.surfaces.map((surface) => `${surface.surface}:${surface.key}`),
      [
        "field:contact.create.form.layout.customerPid",
        "field:contact.edit.form.layout.customerPid",
        "form:contact.create.form",
        "form:contact.edit.form",
        "grid:contact.create.form.layout",
        "grid:contact.edit.form.layout",
      ],
    );
    assert.equal(
      compiled.nodes.some((node) => node.key === "customerPid"),
      false,
      "relative extracted-component fields must not leak into the public contract",
    );

    const customerFieldFile = compiled.files.find(
      (file) => file.file === "CustomerField.tsx",
    );
    assert.ok(customerFieldFile);
    const templateField = customerFieldFile.nodes.find(
      (node) => node.surface === "field",
    );
    assert.equal(templateField?.templateOnly, true);
    assert.equal(templateField?.runtime?.key, "customerPid");
    assert.equal(templateField?.runtime?.scope, null);

    const transformed = transformCompiledSource(
      customerFieldFile.sourceText,
      customerFieldFile,
    );
    assert.match(transformed, /key:\s*"customerPid"/);
    assert.equal(
      transformed.includes("contact.create.form.customerPid"),
      false,
    );
    assert.equal(transformed.includes("contact.edit.form.customerPid"), false);
  });

  // Extracted semantic containers/actions inherit the concrete caller scope and
  // Form ancestry. The reusable source keeps relative runtime metadata only.
  withScratch("plugmatica-extracted-section-", (dir) => {
    fs.writeFileSync(
      path.join(dir, "ContactSection.tsx"),
      `
      import { Button, Form, Grid } from "@plugmatica/ui-kit";

      export function ContactSection() {
        return (
          <Grid>
            <Form.Input name="email" />
            <Button type="submit">Save</Button>
          </Grid>
        );
      }
      `,
    );
    fs.writeFileSync(
      path.join(dir, "Forms.tsx"),
      `
      import { Form } from "@plugmatica/ui-kit";
      import { ContactSection } from "./ContactSection";

      export function CreateContact() {
        return (
          <Form extension="contact.create.form" form={{} as any} onSubmit={() => undefined}>
            <ContactSection />
          </Form>
        );
      }

      export function EditContact() {
        return (
          <Form extension="contact.edit.form" form={{} as any} onSubmit={() => undefined}>
            <ContactSection />
          </Form>
        );
      }
      `,
    );

    const compiled = compilePluginSource(dir);
    assert.deepEqual(compiled.issues, []);
    assert.deepEqual(
      compiled.surfaces.map((surface) => `${surface.surface}:${surface.key}`),
      [
        "action:contact.create.form.layout.submit",
        "action:contact.edit.form.layout.submit",
        "field:contact.create.form.layout.email",
        "field:contact.edit.form.layout.email",
        "form:contact.create.form",
        "form:contact.edit.form",
        "grid:contact.create.form.layout",
        "grid:contact.edit.form.layout",
      ],
    );

    const sectionFile = compiled.files.find(
      (file) => file.file === "ContactSection.tsx",
    );
    assert.ok(sectionFile);
    const relativeGrid = sectionFile.nodes.find(
      (node) => node.surface === "grid" && node.templateOnly,
    );
    const relativeField = sectionFile.nodes.find(
      (node) => node.surface === "field" && node.templateOnly,
    );
    const relativeSubmit = sectionFile.nodes.find(
      (node) => node.surface === "action" && node.templateOnly,
    );
    assert.equal(relativeGrid?.runtime?.key, "layout");
    assert.equal(relativeGrid?.runtime?.scope, null);
    assert.equal(relativeField?.runtime?.key, "email");
    assert.equal(relativeSubmit?.runtime?.key, "submit");
    assert.equal(relativeSubmit?.runtime?.scope, null);

    const transformed = transformCompiledSource(
      sectionFile.sourceText,
      sectionFile,
    );
    assert.match(transformed, /key:\s*"layout"/);
    assert.match(transformed, /key:\s*"email"/);
    assert.match(transformed, /key:\s*"submit"/);
    assert.equal(transformed.includes("contact.create.form"), false);
    assert.equal(transformed.includes("contact.edit.form"), false);
  });

  // Named aliases and namespace imports inside an extracted component must
  // materialise the same published contract as directly authored semantic JSX.
  withScratch("plugmatica-extracted-aliased-imports-", (dir) => {
    fs.writeFileSync(
      path.join(dir, "Section.tsx"),
      `
    import { Grid as Layout, Form as Fields } from "@plugmatica/ui-kit";
    import * as UI from "@plugmatica/ui-kit";
    export function Section() {
      return <Layout><Fields.Input name="email" /><UI.Button type="submit">Save</UI.Button></Layout>;
    }
  `,
    );
    fs.writeFileSync(
      path.join(dir, "Page.tsx"),
      `
    import { Form as Editor } from "@plugmatica/ui-kit";
    import { Section } from "./Section";
    export default function Page() {
      return <Editor extension="contact.alias.form" form={{} as any} onSubmit={() => undefined}>
        <Section />
      </Editor>;
    }
  `,
    );
    const compiled = compilePluginSource(dir);
    assert.deepEqual(compiled.issues, []);
    assert.deepEqual(
      compiled.surfaces.map(({ surface, key }) => `${surface}:${key}`),
      [
        "action:contact.alias.form.layout.submit",
        "field:contact.alias.form.layout.email",
        "form:contact.alias.form",
        "grid:contact.alias.form.layout",
      ],
    );
    const section = compiled.files.find((file) => file.file === "Section.tsx");
    assert.ok(section);
    const transformed = transformCompiledSource(section.sourceText, section);
    for (const key of ["layout", "email", "submit"])
      assert.ok(transformed.includes(`key: "${key}"`));
    assert.equal(transformed.includes("contact.alias.form"), false);
  });

  // A relative semantic template is only valid once a real caller materialises
  // it. Unused/orphaned components must retain the normal ambiguity diagnostic.
  withSource(
    `
  import { Grid } from "@plugmatica/ui-kit";

  export function OrphanSection() {
    return <Grid />;
  }
  `,
    (dir) => {
      const compiled = compilePluginSource(dir);
      assert.ok(
        compiled.issues.some(
          (issue) => issue.code === "ambiguous_semantic_container",
        ),
      );
    },
  );

  // Relative semantic templates are generic owner namespaces, not Form-only.
  // This is the reference pattern used by ContactGridCard under the list Grid.
  withScratch("plugmatica-extracted-card-", (dir) => {
    fs.writeFileSync(
      path.join(dir, "ContactCard.tsx"),
      `
      import { Button, Card } from "@plugmatica/ui-kit";

      export function ContactCard() {
        const editContact = () => undefined;
        return (
          <Card>
            <Button action={editContact}>Edit</Button>
          </Card>
        );
      }
      `,
    );
    fs.writeFileSync(
      path.join(dir, "List.tsx"),
      `
      import { Grid } from "@plugmatica/ui-kit";
      import { ContactCard } from "./ContactCard";

      export function ContactList() {
        return (
          <Grid extension="contact.list.cards">
            <ContactCard />
          </Grid>
        );
      }
      `,
    );

    const compiled = compilePluginSource(dir);
    assert.deepEqual(compiled.issues, []);
    assert.deepEqual(
      compiled.surfaces.map((surface) => `${surface.surface}:${surface.key}`),
      [
        "action:contact.list.cards.card.edit-contact",
        "card:contact.list.cards.card",
        "grid:contact.list.cards",
      ],
    );

    const cardFile = compiled.files.find(
      (file) => file.file === "ContactCard.tsx",
    );
    assert.ok(cardFile);
    assert.equal(
      cardFile.nodes.find((node) => node.surface === "card")?.runtime?.key,
      "card",
    );
    assert.equal(
      cardFile.nodes.find((node) => node.surface === "action")?.runtime?.key,
      "edit-contact",
    );
  });

  // Extracted static DataTable/Tabs descriptors materialise their child anchors
  // beneath each caller-specific owner surface. Template-only anchors stay out of
  // the public Current Extension Contract.
  withScratch("plugmatica-extracted-static-descriptors-", (dir) => {
    fs.writeFileSync(
      path.join(dir, "ContactCollections.tsx"),
      `
      import { DataTable, Tabs } from "@plugmatica/ui-kit";

      const columns = [
        { accessorKey: "email" },
        { id: "status", accessorKey: "status" },
      ];
      const items = [
        { value: "overview", label: "Overview", content: null },
        { value: "history", label: "History", content: null },
      ];

      export function ContactCollections() {
        return <>
          <DataTable columns={columns} data={[]} />
          <Tabs items={items} />
        </>;
      }
      `,
    );
    fs.writeFileSync(
      path.join(dir, "Forms.tsx"),
      `
      import { Form } from "@plugmatica/ui-kit";
      import { ContactCollections } from "./ContactCollections";

      export function CreateContact() {
        return (
          <Form extension="contact.create.form" form={{} as any} onSubmit={() => undefined}>
            <ContactCollections />
          </Form>
        );
      }

      export function EditContact() {
        return (
          <Form extension="contact.edit.form" form={{} as any} onSubmit={() => undefined}>
            <ContactCollections />
          </Form>
        );
      }
      `,
    );

    const compiled = compilePluginSource(dir);
    assert.deepEqual(compiled.issues, []);
    assert.deepEqual(
      compiled.surfaces.map((surface) => `${surface.surface}:${surface.key}`),
      [
        "form:contact.create.form",
        "form:contact.edit.form",
        "table:contact.create.form.table",
        "table:contact.edit.form.table",
        "tabs:contact.create.form.tabs",
        "tabs:contact.edit.form.tabs",
      ],
    );
    assert.deepEqual(
      compiled.nodes
        .filter(
          (node) =>
            node.semanticKind === "table-column" ||
            node.semanticKind === "tab-item",
        )
        .map((node) => `${node.semanticKind}:${node.key}`)
        .sort((left, right) => left.localeCompare(right)),
      [
        "table-column:contact.create.form.table.email",
        "table-column:contact.create.form.table.status",
        "tab-item:contact.create.form.tabs.history",
        "tab-item:contact.create.form.tabs.overview",
        "table-column:contact.edit.form.table.email",
        "table-column:contact.edit.form.table.status",
        "tab-item:contact.edit.form.tabs.history",
        "tab-item:contact.edit.form.tabs.overview",
      ].sort((left, right) => left.localeCompare(right)),
    );
    assert.equal(
      compiled.nodes.some(
        (node) =>
          node.key === "email" ||
          node.key === "status" ||
          node.key === "overview" ||
          node.key === "history",
      ),
      false,
    );

    for (const scope of ["contact.create.form", "contact.edit.form"]) {
      const table = compiled.surfaces.find(
        (surface) =>
          surface.surface === "table" && surface.key === `${scope}.table`,
      );
      const columns = table?.points.find((point) => point.key === "columns");
      assert.deepEqual(columns?.ownerAnchors, ["email", "status"]);
      assert.equal(columns?.ownerAnchorsComplete, true);

      const tabs = compiled.surfaces.find(
        (surface) =>
          surface.surface === "tabs" && surface.key === `${scope}.tabs`,
      );
      const items = tabs?.points.find((point) => point.key === "items");
      assert.deepEqual(items?.ownerAnchors, ["history", "overview"]);
      assert.equal(items?.ownerAnchorsComplete, true);
    }

    const collectionsFile = compiled.files.find(
      (file) => file.file === "ContactCollections.tsx",
    );
    assert.ok(collectionsFile);
    assert.equal(
      collectionsFile.nodes.filter(
        (node) =>
          node.templateOnly &&
          (node.semanticKind === "table-column" ||
            node.semanticKind === "tab-item"),
      ).length,
      4,
    );
  });

  // Extracted Wizard steps are child-anchor templates rather than orphan nodes.
  // The same reusable wizard can be mounted under multiple Forms without
  // caller-specific extension identities in its source.
  withScratch("plugmatica-extracted-wizard-steps-", (dir) => {
    fs.writeFileSync(
      path.join(dir, "ContactWizard.tsx"),
      `
      import { Form } from "@plugmatica/ui-kit";

      export function ContactWizard() {
        return (
          <Form.Wizard>
            <Form.Step stepKey="identity" title="Identity">
              <Form.Input name="email" />
            </Form.Step>
            <Form.Step stepKey="review" title="Review">
              Review
            </Form.Step>
          </Form.Wizard>
        );
      }
      `,
    );
    fs.writeFileSync(
      path.join(dir, "Forms.tsx"),
      `
      import { Form } from "@plugmatica/ui-kit";
      import { ContactWizard } from "./ContactWizard";

      export function CreateContact() {
        return (
          <Form extension="contact.create.form" form={{} as any} onSubmit={() => undefined}>
            <ContactWizard />
          </Form>
        );
      }

      export function EditContact() {
        return (
          <Form extension="contact.edit.form" form={{} as any} onSubmit={() => undefined}>
            <ContactWizard />
          </Form>
        );
      }
      `,
    );

    const compiled = compilePluginSource(dir);
    assert.deepEqual(compiled.issues, []);
    assert.deepEqual(
      compiled.nodes
        .filter((node) => node.semanticKind === "wizard-step")
        .map((node) => node.key),
      [
        "contact.create.form.wizard.identity",
        "contact.create.form.wizard.review",
        "contact.edit.form.wizard.identity",
        "contact.edit.form.wizard.review",
      ],
    );
    assert.deepEqual(
      compiled.surfaces
        .filter((surface) => surface.surface === "field")
        .map((surface) => surface.key),
      ["contact.create.form.wizard.email", "contact.edit.form.wizard.email"],
    );

    for (const scope of ["contact.create.form", "contact.edit.form"]) {
      const wizard = compiled.surfaces.find(
        (surface) =>
          surface.surface === "wizard" && surface.key === `${scope}.wizard`,
      );
      const steps = wizard?.points.find((point) => point.key === "steps");
      assert.deepEqual(steps?.ownerAnchors, ["identity", "review"]);
      assert.equal(steps?.ownerAnchorsComplete, true);
    }

    const wizardFile = compiled.files.find(
      (file) => file.file === "ContactWizard.tsx",
    );
    assert.ok(wizardFile);
    assert.equal(
      wizardFile.nodes.filter(
        (node) => node.templateOnly && node.semanticKind === "wizard-step",
      ).length,
      2,
    );
  });

  // Materialising an extracted collection owner must not hide descriptor
  // validation. Runtime/dynamic descriptor arrays remain a build error.
  withScratch("plugmatica-extracted-dynamic-descriptors-", (dir) => {
    fs.writeFileSync(
      path.join(dir, "DynamicTable.tsx"),
      `
      import { DataTable } from "@plugmatica/ui-kit";
      export function DynamicTable({ columns }: { columns: unknown[] }) {
        return <DataTable columns={columns as any} data={[]} />;
      }
      `,
    );
    fs.writeFileSync(
      path.join(dir, "Form.tsx"),
      `
      import { Form } from "@plugmatica/ui-kit";
      import { DynamicTable } from "./DynamicTable";
      export function ContactForm() {
        return (
          <Form extension="contact.form" form={{} as any} onSubmit={() => undefined}>
            <DynamicTable columns={[]} />
          </Form>
        );
      }
      `,
    );

    const compiled = compilePluginSource(dir);
    assert.ok(
      compiled.issues.some((issue) => issue.code === "dynamic_table_columns"),
    );
    assert.equal(
      compiled.issues.some(
        (issue) => issue.code === "ambiguous_semantic_container",
      ),
      false,
      "the extracted table owner is materialised; descriptor validation should be the actionable error",
    );
  });

  // A semantic child with no materialising caller is still invalid. Relative
  // child templates must never make genuinely orphaned steps acceptable.
  withSource(
    `
  import { Form } from "@plugmatica/ui-kit";
  export function OrphanStep() {
    return <Form.Step stepKey="identity" title="Identity">Identity</Form.Step>;
  }
  `,
    (dir) => {
      const compiled = compilePluginSource(dir);
      assert.ok(
        compiled.issues.some((issue) => issue.code === "orphan_semantic_child"),
      );
    },
  );

  // Duplicate validation runs after materialisation, so caller-specific child
  // anchors keep the same duplicate guarantees as directly-authored descriptors.
  withScratch("plugmatica-extracted-duplicate-descriptors-", (dir) => {
    fs.writeFileSync(
      path.join(dir, "DuplicateTable.tsx"),
      `
      import { DataTable } from "@plugmatica/ui-kit";
      const columns = [
        { accessorKey: "email" },
        { accessorKey: "email" },
      ];
      export function DuplicateTable() {
        return <DataTable columns={columns} data={[]} />;
      }
      `,
    );
    fs.writeFileSync(
      path.join(dir, "Form.tsx"),
      `
      import { Form } from "@plugmatica/ui-kit";
      import { DuplicateTable } from "./DuplicateTable";
      export function ContactForm() {
        return (
          <Form extension="contact.form" form={{} as any} onSubmit={() => undefined}>
            <DuplicateTable />
          </Form>
        );
      }
      `,
    );

    const compiled = compilePluginSource(dir);
    assert.equal(
      compiled.issues.filter(
        (issue) => issue.code === "duplicate_extension_identity",
      ).length,
      2,
    );
  });

  // Caller-provided JSX projected through an extracted semantic owner must be
  // compiled against the runtime owner introduced by the wrapper, not the
  // caller AST parent that happened to contain the component invocation.
  withScratch("plugmatica-projected-children-", (dir) => {
    fs.writeFileSync(
      path.join(dir, "Section.tsx"),
      `
      import type { ReactNode } from "react";
      import { Grid } from "@plugmatica/ui-kit";

      export function Section(props: { children: ReactNode }) {
        return <Grid>{props.children}</Grid>;
      }
      `,
    );
    fs.writeFileSync(
      path.join(dir, "Forms.tsx"),
      `
      import { Form } from "@plugmatica/ui-kit";
      import { Section } from "./Section";

      export function CreateContact() {
        return (
          <Form extension="contact.create.form" form={{} as any} onSubmit={() => undefined}>
            <Section><Form.Input name="email" /></Section>
          </Form>
        );
      }

      export function EditContact() {
        return (
          <Form extension="contact.edit.form" form={{} as any} onSubmit={() => undefined}>
            <Section><Form.Input name="email" /></Section>
          </Form>
        );
      }
      `,
    );

    const compiled = compilePluginSource(dir);
    assert.deepEqual(compiled.issues, []);
    assert.deepEqual(
      compiled.surfaces.map((surface) => `${surface.surface}:${surface.key}`),
      [
        "field:contact.create.form.layout.email",
        "field:contact.edit.form.layout.email",
        "form:contact.create.form",
        "form:contact.edit.form",
        "grid:contact.create.form.layout",
        "grid:contact.edit.form.layout",
      ],
    );
    assert.equal(
      compiled.nodes.some(
        (node) =>
          node.key === "contact.create.form.email" ||
          node.key === "contact.edit.form.email",
      ),
      false,
      "the first-pass caller identity must not leak after slot projection",
    );

    const formsFile = compiled.files.find((file) => file.file === "Forms.tsx");
    assert.ok(formsFile);
    const projectedFields = formsFile.nodes.filter(
      (node) => node.surface === "field" && node.templateOnly,
    );
    assert.equal(projectedFields.length, 2);
    assert.ok(projectedFields.every((node) => node.runtime?.key === "email"));
    assert.ok(projectedFields.every((node) => node.runtime?.scope === null));

    const transformed = transformCompiledSource(
      formsFile.sourceText,
      formsFile,
    );
    assert.equal(transformed.includes("contact.create.form.email"), false);
    assert.equal(transformed.includes("contact.edit.form.email"), false);
    assert.match(transformed, /key:\s*"email"/);
  });

  // Named JSX slots use the same projection rules as children. A statically
  // traceable local JSX const is valid input and is rebased through the wrapper.
  withScratch("plugmatica-projected-named-slot-", (dir) => {
    fs.writeFileSync(
      path.join(dir, "Section.tsx"),
      `
      import type { ReactNode } from "react";
      import { Grid } from "@plugmatica/ui-kit";

      export function Section({ content }: { content: ReactNode }) {
        return <Grid>{content}</Grid>;
      }
      `,
    );
    fs.writeFileSync(
      path.join(dir, "Form.tsx"),
      `
      import { Form } from "@plugmatica/ui-kit";
      import { Section } from "./Section";

      export function ContactForm() {
        const details = <Form.Input name="email" />;
        return (
          <Form extension="contact.form" form={{} as any} onSubmit={() => undefined}>
            <Section content={details} />
          </Form>
        );
      }
      `,
    );

    const compiled = compilePluginSource(dir);
    assert.deepEqual(compiled.issues, []);
    assert.deepEqual(
      compiled.surfaces.map((surface) => `${surface.surface}:${surface.key}`),
      [
        "field:contact.form.layout.email",
        "form:contact.form",
        "grid:contact.form.layout",
      ],
    );
    assert.equal(
      compiled.nodes.some((node) => node.key === "contact.form.email"),
      false,
    );
  });

  // Function/render slots are deliberately not executed by the compiler. If they
  // contain semantic JSX, authors get an explicit diagnostic instead of a guessed
  // public identity based on callback implementation details.
  withScratch("plugmatica-dynamic-semantic-slot-", (dir) => {
    fs.writeFileSync(
      path.join(dir, "Section.tsx"),
      `
      import type { ReactNode } from "react";
      import { Grid } from "@plugmatica/ui-kit";

      export function Section({ content }: { content: () => ReactNode }) {
        return <Grid>{content()}</Grid>;
      }
      `,
    );
    fs.writeFileSync(
      path.join(dir, "Form.tsx"),
      `
      import { Form } from "@plugmatica/ui-kit";
      import { Section } from "./Section";

      export function ContactForm() {
        return (
          <Form extension="contact.form" form={{} as any} onSubmit={() => undefined}>
            <Section content={() => <Form.Input name="email" />} />
          </Form>
        );
      }
      `,
    );

    const compiled = compilePluginSource(dir);
    assert.ok(
      compiled.issues.some(
        (issue) => issue.code === "dynamic_semantic_slot_content",
      ),
    );
  });

  // Slot projection composes with Delta 5 static descriptor anchors. A table
  // authored by the caller but mounted beneath a wrapper-owned Grid keeps its
  // table/column contract under the projected runtime scope.
  withScratch("plugmatica-projected-table-slot-", (dir) => {
    fs.writeFileSync(
      path.join(dir, "Section.tsx"),
      `
      import type { ReactNode } from "react";
      import { Grid } from "@plugmatica/ui-kit";
      export function Section({ children }: { children: ReactNode }) {
        return <Grid>{children}</Grid>;
      }
      `,
    );
    fs.writeFileSync(
      path.join(dir, "Form.tsx"),
      `
      import { DataTable, Form } from "@plugmatica/ui-kit";
      import { Section } from "./Section";

      const columns = [
        { accessorKey: "email" },
        { id: "status", accessorKey: "status" },
      ];

      export function ContactForm() {
        return (
          <Form extension="contact.form" form={{} as any} onSubmit={() => undefined}>
            <Section><DataTable columns={columns} data={[]} /></Section>
          </Form>
        );
      }
      `,
    );

    const compiled = compilePluginSource(dir);
    assert.deepEqual(compiled.issues, []);
    assert.equal(
      compiled.nodes.some((node) => node.key === "contact.form.table"),
      false,
    );
    const table = compiled.surfaces.find(
      (surface) =>
        surface.surface === "table" &&
        surface.key === "contact.form.layout.table",
    );
    assert.ok(table);
    const columnsPoint = table.points.find((point) => point.key === "columns");
    assert.deepEqual(columnsPoint?.ownerAnchors, ["email", "status"]);
    assert.equal(columnsPoint?.ownerAnchorsComplete, true);
  });

  // Function children are the same dynamic projection boundary as named render
  // slots. The compiler must not descend into and pretend to execute the callback.
  withScratch("plugmatica-dynamic-function-children-", (dir) => {
    fs.writeFileSync(
      path.join(dir, "Section.tsx"),
      `
      import type { ReactNode } from "react";
      import { Grid } from "@plugmatica/ui-kit";
      export function Section({ children }: { children: () => ReactNode }) {
        return <Grid>{children()}</Grid>;
      }
      `,
    );
    fs.writeFileSync(
      path.join(dir, "Form.tsx"),
      `
      import { Form } from "@plugmatica/ui-kit";
      import { Section } from "./Section";
      export function ContactForm() {
        return (
          <Form extension="contact.form" form={{} as any} onSubmit={() => undefined}>
            <Section>{() => <Form.Input name="email" />}</Section>
          </Form>
        );
      }
      `,
    );

    const compiled = compilePluginSource(dir);
    assert.ok(
      compiled.issues.some(
        (issue) => issue.code === "dynamic_semantic_slot_content",
      ),
    );
  });

  // A single extracted wrapper traverses component-body wizard children and
  // caller-supplied named JSX in different modes. Both must inherit the same
  // concrete Form/Grid owner; neither can leak its pre-wrapper field identity.
  withScratch("plugmatica-extracted-cross-origin-", (dir) => {
    fs.writeFileSync(
      path.join(dir, "Section.tsx"),
      `
    import type { ReactNode } from "react";
    import { Form, Grid } from "@plugmatica/ui-kit";
    export function Section({ content }: { content: ReactNode }) {
      return <Grid>
        <Form.Wizard>
          <Form.Step stepKey="identity" title="Identity">
            <Form.Input name="email" />
          </Form.Step>
        </Form.Wizard>
        {content}
      </Grid>;
    }
  `,
    );
    fs.writeFileSync(
      path.join(dir, "Forms.tsx"),
      `
    import { Form } from "@plugmatica/ui-kit";
    import { Section } from "./Section";
    export function Forms() {
      return <>
        <Form extension="contact.create.form" form={{} as any} onSubmit={() => undefined}>
          <Section content={<Form.Input name="external" />} />
        </Form>
        <Form extension="contact.edit.form" form={{} as any} onSubmit={() => undefined}>
          <Section content={<Form.Input name="external" />} />
        </Form>
      </>;
    }
  `,
    );

    const compiled = compilePluginSource(dir);
    assert.deepEqual(compiled.issues, []);
    const keys = new Set(compiled.surfaces.map((surface) => surface.key));
    for (const root of ["contact.create.form", "contact.edit.form"]) {
      for (const key of [
        `${root}.layout`,
        `${root}.layout.wizard`,
        `${root}.layout.wizard.email`,
        `${root}.layout.external`,
      ])
        assert.ok(keys.has(key), `Missing scoped identity: ${key}`);
      assert.ok(
        !keys.has(`${root}.external`),
        "Caller field must be rebased through Grid",
      );
    }
    assert.deepEqual(
      compiled.nodes
        .filter(
          (node) => node.semanticKind === "wizard-step" && !node.templateOnly,
        )
        .map((node) => node.key),
      [
        "contact.create.form.layout.wizard.identity",
        "contact.edit.form.layout.wizard.identity",
      ],
    );
  });
});
