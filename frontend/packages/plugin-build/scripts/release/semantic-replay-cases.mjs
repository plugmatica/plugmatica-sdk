// Shared by native Vitest and the explicitly source-only archive comparison.
// These are real compiler/contract calls, not snapshots of desired answers.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dialog = (actions) => `import { Dialog } from "@plugmatica/ui-kit";
export const Page = () => <Dialog extension="customer.dialog" title="Customer" actions={[${actions}]} onAction={() => undefined} />;`;
const form = `import { Form, Button, DataTable, Tabs } from "@plugmatica/ui-kit";
const actions = { save: async () => undefined };
export const Page = () => <Form extension="customer.form" form={{} as any} onSubmit={() => undefined}>
<Form.Input name="email" /><Form.Input name="billingEmail" extension="billing-email" />
<Button action={actions.save}>Save</Button><Button type="submit">Submit</Button><Button type="reset">Reset</Button>
<DataTable columns={[{accessorKey:"email"},{id:"status",accessorKey:"status"}]} data={[]} />
<Tabs items={[{value:"activity",label:"Activity",content:null},{value:"history",label:"History",content:null}]} />
<Form.Wizard><Form.Step stepKey="identity" title="Identity">One</Form.Step><Form.Step stepKey="review" title="Review">Two</Form.Step></Form.Wizard>
</Form>;`;
export const COMPILER_FIXTURES = Object.freeze([
  {
    name: "structured Dialog actions",
    source: dialog('{key:"cancel"},{key:"save"},{key:"preview",hidden:true}'),
    keys: [
      "customer.dialog",
      "customer.dialog.cancel",
      "customer.dialog.preview",
      "customer.dialog.save",
    ],
  },
  {
    name: "reordered and relabelled Dialog actions",
    source: dialog(
      '{key:"preview",label:"Vorschau",hidden:false},{key:"save",label:"Speichern"},{key:"cancel"}',
    ),
    sameContractAs: "structured Dialog actions",
  },
  {
    name: "forms, actions, columns, tabs and wizard anchors",
    source: form,
    keys: [
      "customer.form",
      "customer.form.email",
      "customer.form.billing-email",
      "customer.form.save",
      "customer.form.submit",
      "customer.form.reset",
      "customer.form.table",
      "customer.form.tabs",
      "customer.form.wizard",
    ],
    anchors: [
      "customer.form.table.email",
      "customer.form.table.status",
      "customer.form.tabs.activity",
      "customer.form.tabs.history",
      "customer.form.wizard.identity",
      "customer.form.wizard.review",
    ],
  },
  {
    name: "aliased defineActions semantic keys",
    source: `import {Button,Form} from "@plugmatica/ui-kit"; import {defineActions as actionsOf} from "@plugmatica/plugin-sdk"; const actions = actionsOf({saveCustomer: async()=>undefined, refresh: async()=>undefined}); const persist = actions.saveCustomer; const {refresh: reload} = actions; export const Page = () => <Form extension="customer.form" form={{} as any} onSubmit={()=>undefined}><Button action={persist}>Persist</Button><Button action={reload}>Reload</Button></Form>;`,
    keys: [
      "customer.form",
      "customer.form.refresh",
      "customer.form.save-customer",
    ],
  },
  {
    name: "SettingsSection structured action compatibility",
    source: `import {SettingsSection} from "@plugmatica/ui-kit"; export const Page=()=> <SettingsSection extension="customer.preferences" actions={[{key:"reset"},{key:"save",hidden:true}]} onSave={()=>undefined} onReset={()=>undefined}/>;`,
    keys: [
      "customer.preferences",
      "customer.preferences.reset",
      "customer.preferences.save",
    ],
  },
  {
    name: "legacy SettingsSection JSX actions",
    source: `import {Button,SettingsSection} from "@plugmatica/ui-kit"; export const Page=()=> <SettingsSection extension="customer.preferences" actions={<Button extension="preview" action={()=>undefined}>Preview</Button>}/>;`,
    keys: ["customer.preferences", "customer.preferences.preview"],
  },
  {
    name: "duplicate actions retain actionable diagnostics",
    source: `import {Button,Form} from "@plugmatica/ui-kit"; import {defineActions} from "@plugmatica/plugin-sdk"; const actions=defineActions({save:async()=>undefined}); export const Page=()=> <Form extension="customer.form" form={{} as any} onSubmit={()=>undefined}><Button action={actions.save}>One</Button><Button action={actions.save}>Two</Button></Form>;`,
    issueCodes: ["duplicate_action_identity"],
  },
  {
    name: "translated and dynamic identities remain invalid",
    source: `import {Card} from "@plugmatica/ui-kit"; const t=(s:string)=>s; export const Translated=()=> <Card extension={t("customer.card")}/>; export const Dynamic=()=> <Card extension={String(Math.random())}/>;`,
    issueCodes: ["translated_label_identity", "dynamic_explicit_identity"],
  },
  {
    name: "non-shipping test files stay excluded",
    source: `import {Card} from "@plugmatica/ui-kit"; export const Page=()=> <Card extension="customer.shipping"/>;`,
    keys: ["customer.shipping"],
    excluded: true,
  },
  {
    name: "historical manifests are never identity input",
    source: dialog('{key:"save"}'),
    keys: ["customer.dialog", "customer.dialog.save"],
    history: true,
  },
]);

function scratch(run) {
  const root = fs.mkdtempSync(
    path.join(os.tmpdir(), "plugmatica-semantic-replay-"),
  );
  try {
    return run(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
function json(value) {
  return JSON.parse(JSON.stringify(value));
}
function normalize(value, root) {
  if (typeof value === "string") return value.split(root).join("<SOURCE>");
  if (Array.isArray(value)) return value.map((item) => normalize(item, root));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, normalize(item, root)]),
    );
  return value;
}
function compileFixture(api, fixture, location = "first") {
  return scratch((temp) => {
    const root = path.join(temp, location);
    fs.mkdirSync(root);
    fs.writeFileSync(path.join(root, "Page.tsx"), fixture.source);
    if (fixture.excluded) {
      fs.mkdirSync(path.join(root, "__tests__"));
      for (const file of [
        "Page.test.tsx",
        "Page.spec.jsx",
        "__tests__/Hidden.tsx",
      ])
        fs.writeFileSync(path.join(root, file), fixture.source);
    }
    if (fixture.history) {
      for (const file of [
        "plugmatica.contract.json",
        "registry-cache/published-manifest.json",
        "dist/manifest.json",
      ]) {
        fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        fs.writeFileSync(
          path.join(root, file),
          JSON.stringify({ surfaces: [{ key: "historical.must.not.win" }] }),
        );
      }
    }
    const result = api.compilePluginSource(root);
    if (fixture.issueCodes) {
      for (const code of fixture.issueCodes)
        assert(
          result.issues.some((issue) => issue.code === code),
          `${fixture.name}: missing diagnostic ${code}`,
        );
      for (const issue of result.issues) {
        assert.equal(typeof issue.message, "string");
        assert.equal(typeof issue.file, "string");
      }
    } else assert.deepEqual(result.issues, [], fixture.name);
    if (fixture.keys)
      assert.deepEqual(
        result.surfaces.map((value) => value.key).sort(),
        [...fixture.keys].sort(),
        fixture.name,
      );
    if (fixture.anchors)
      assert.deepEqual(
        result.nodes
          .filter((node) => !node.emitsSurface)
          .map((node) => node.key)
          .sort(),
        [...fixture.anchors].sort(),
      );
    if (fixture.excluded)
      assert.deepEqual(
        result.files.map((file) => file.file),
        ["Page.tsx"],
      );
    const transformations = result.files.map((file) => ({
      file: file.file,
      text: api.transformCompiledSource(file.sourceText, file),
    }));
    if (!fixture.issueCodes)
      for (const node of result.nodes.filter((node) => node.runtime)) {
        assert(
          transformations.some((file) =>
            file.text.includes(`key: "${node.key}"`),
          ),
          `Missing runtime carrier for ${node.key}`,
        );
      }
    const targets = api.generateExtensionTargets({
      pluginKey: "plugmatica.customer",
      pluginVersion: "1.0.0",
      contract: result.currentExtensionContract,
    });
    const contractJson = JSON.stringify(result.currentExtensionContract);
    assert(
      !contractJson.includes(root) && !contractJson.includes("Page.tsx"),
      "Compiler diagnostics leaked into the contract",
    );
    assert(
      !contractJson.includes("historical.must.not.win"),
      "Historical identity leaked",
    );
    // Compare the whole IR, diagnostics and transform, not just public keys.
    return normalize(json({ result, transformations, targets }), root);
  });
}

export function semanticReplayCases(api) {
  const core = api.core;
  const cases = COMPILER_FIXTURES.map((fixture) => ({
    name: fixture.name,
    run() {
      const output = compileFixture(api, fixture);
      assert.deepEqual(
        compileFixture(api, fixture, "relocated"),
        output,
        `${fixture.name}: checkout path changes semantics`,
      );
      if (fixture.sameContractAs) {
        const original = compileFixture(
          api,
          COMPILER_FIXTURES.find(
            (value) => value.name === fixture.sameContractAs,
          ),
        );
        assert.deepEqual(
          output.result.currentExtensionContract,
          original.result.currentExtensionContract,
        );
        assert.deepEqual(output.targets, original.targets);
      }
      if (fixture.history) {
        const clean = compileFixture(api, { ...fixture, history: false });
        assert.deepEqual(output, clean);
      }
      return output;
    },
  }));
  cases.push({
    name: "identity precedence, nested scopes and failure codes",
    run() {
      const explicit = core.derivePublicExtensionIdentity({
        scope: "customer.form",
        explicit: core.staticExtensionIdentity("billing"),
        semantic: core.staticExtensionIdentity("ignored"),
      });
      assert.equal(explicit.key, "customer.form.billing");
      const nested = core.derivePublicExtensionIdentity({
        scope: ["customer.detail", "form"],
        allowEnclosingScope: true,
      });
      assert.equal(nested.key, "customer.detail.form");
      const errors = [];
      for (const [code, invoke] of [
        [
          "ambiguous_identity",
          () =>
            core.derivePublicExtensionIdentity({ scope: "customer.detail" }),
        ],
        [
          "dynamic_explicit_identity",
          () =>
            core.derivePublicExtensionIdentity({
              scope: "customer",
              explicit: core.dynamicExtensionIdentity("name"),
              semantic: core.staticExtensionIdentity("card"),
            }),
        ],
        [
          "duplicate_identity",
          () =>
            core.deriveUniquePublicExtensionIdentities(
              [1, 2].map(() => ({
                scope: "customer.form",
                semantic: core.staticExtensionIdentity("email"),
              })),
            ),
        ],
      ])
        assert.throws(invoke, (error) => {
          assert(error instanceof core.ExtensionIdentityError);
          assert.equal(error.code, code);
          errors.push({ code: error.code, message: error.message });
          return true;
        });
      return json({ explicit, nested, errors });
    },
  });
  cases.push({
    name: "target discrimination rejects mixed ownership",
    run() {
      const base = {
        __pmTarget: "ui",
        surface: "tabs",
        key: "customer.related",
        point: "items",
        contract: { id: "plugmatica.ui.tabs", version: "^1.0.0" },
      };
      const direct = {
        ...base,
        plugin: "plugmatica.customer",
        pluginVersion: "1.0.0",
      };
      const capability = { ...base, resolution: "capability", required: true };
      assert(core.isExtensionTargetToken(direct));
      assert(core.isDirectExtensionTargetToken(direct));
      assert(core.isExtensionTargetToken(capability));
      assert(core.isCapabilityResolvedExtensionTargetToken(capability));
      const rejected = [
        { ...direct, resolution: "unexpected" },
        {
          ...capability,
          plugin: "plugmatica.customer",
          pluginVersion: "1.0.0",
        },
        { ...direct, required: true },
      ];
      for (const value of rejected) assert(!core.isExtensionTargetToken(value));
      return { direct, capability, rejected };
    },
  });
  cases.push({
    name: "all standard surfaces generate unchanged typed targets",
    run() {
      const names = Object.keys(core.standardExtensionSurfaces).sort();
      assert(names.length > 5, "Missing canonical surface registry");
      const surfaces = names.map((name) =>
        core.standardSurfaceDefinition(
          name,
          `customer.${name.replaceAll("_", "-")}`,
        ),
      );
      const contract = core.createCurrentExtensionContract({
        surfaces,
        events: [],
        providers: [],
      });
      const reordered = core.createCurrentExtensionContract({
        surfaces: [...surfaces].reverse().map((surface) => ({
          ...surface,
          metadata: { file: "Elsewhere.tsx", label: "Other" },
        })),
        events: [],
        providers: [],
      });
      assert.deepEqual(contract, reordered);
      return {
        contract,
        targets: api.generateExtensionTargets({
          pluginKey: "plugmatica.customer",
          pluginVersion: "1.0.0",
          contract,
        }),
      };
    },
  });
  return cases;
}

export function assertCanonicalReexports(core, canonical) {
  const names = Object.keys(canonical).sort();
  assert(names.length > 10, "No substantive canonical runtime exports loaded");
  for (const name of names)
    assert.strictEqual(
      core[name],
      canonical[name],
      `Core must exactly re-export canonical ${name}, never copy it`,
    );
  return names;
}
