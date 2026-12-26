import assert from "node:assert/strict";
import { test } from "vitest";
import {
  buildConnectionCatalogue,
  connectionCataloguePresentation,
  connectionCatalogueTypeGroups,
  connectionCatalogueSearchFields,
} from "./connectionCatalogueModel.ts";

const type = (key, category, provider, capabilities = []) => ({
  key,
  title: `Integration ${provider}`,
  description: `Connect using ${provider}`,
  transport: "http",
  capabilities,
  configSchema: {},
  secretSchema: {},
  catalogue: {
    category,
    providerName: provider,
    icon: "Mail",
    documentationUrl: "https://docs.example.com/start",
  },
});
const conn = (
  pid,
  resourceType,
  profileKey,
  health = "ready",
  enabled = true,
) => ({
  pid,
  resourceType,
  profileKey,
  health,
  enabled,
  ownerAvailable: true,
  transport: "http",
  capabilities: ["not-trustworthy"],
  // The user's secrets and ordinary config must never be searchable.
  config: { credential: "hidden-config-needle" },
  secretMetadata: [{ key: "hidden-secret-needle", updatedAt: "..." }],
});
const descriptors = [
  type("plugmatica.r:resend", "email", "Resend", ["email.delivery"]),
  type("plugmatica.z:zoho", "email", "Zoho Mail", ["email.delivery"]),
  type("plugmatica.s:sftp", "file-transfer", "SFTP"),
];
const profiles = [
  conn("2", descriptors[1].key, "marketing"),
  conn("1", descriptors[0].key, "billing", "unknown"),
  conn("3", descriptors[2].key, "files", "ready", false),
];

test("installed metadata defines provider groups even before any connection has been created", () => {
  assert.deepEqual(
    connectionCatalogueTypeGroups(descriptors, "email.delivery").map(
      (group) => [
        group.category,
        group.types.map((type) => type.catalogue.providerName),
      ],
    ),
    [["email", ["Resend", "Zoho Mail"]]],
  );
  assert.deepEqual(
    connectionCatalogueTypeGroups(descriptors).map((group) => group.label),
    ["Email", "File Transfer"],
  );
  assert.deepEqual(
    connectionCatalogueTypeGroups(descriptors, "", "Zoho").flatMap((group) =>
      group.types.map((type) => type.key),
    ),
    [descriptors[1].key],
  );
  assert.equal(
    connectionCatalogueTypeGroups(descriptors, "", "hidden-secret-needle")
      .length,
    0,
  );
  assert.equal(
    connectionCatalogueTypeGroups([descriptors[0], descriptors[0]]).length,
    0,
    "ambiguous installed type must not be offered for authoring",
  );
});

test("groups are deterministic and search uses public descriptor metadata only", () => {
  const first = buildConnectionCatalogue(profiles, descriptors);
  assert.deepEqual(
    first.groups.map(({ label, entries }) => [
      label,
      entries.map(({ profile }) => profile.profileKey),
    ]),
    [
      ["Email", ["billing", "marketing"]],
      ["File Transfer", ["files"]],
    ],
  );
  assert.deepEqual(
    buildConnectionCatalogue([...profiles].reverse(), descriptors).entries.map(
      (item) => item.profile.pid,
    ),
    first.entries.map((item) => item.profile.pid),
  );
  for (const query of [
    "hidden-config-needle",
    "hidden-secret-needle",
    "not-trustworthy",
  ]) {
    assert.equal(
      buildConnectionCatalogue(profiles, descriptors, { query }).entries.length,
      0,
    );
  }
  assert.deepEqual(
    buildConnectionCatalogue(profiles, descriptors, {
      query: "zoho marketing",
    }).entries.map((e) => e.profile.pid),
    ["2"],
  );
  assert.deepEqual(
    buildConnectionCatalogue(profiles, descriptors, {
      query: "email.delivery billing",
    }).entries.map((e) => e.profile.pid),
    ["1"],
  );
  assert.ok(
    connectionCatalogueSearchFields(profiles[0], descriptors[1]).includes(
      "Zoho Mail",
    ),
  );
});

test("the type descriptor, not a stale Connection snapshot, controls capability filtering", () => {
  assert.deepEqual(
    buildConnectionCatalogue(profiles, descriptors, {
      capability: "email.delivery",
    }).entries.map((item) => item.profile.pid),
    ["1", "2"],
  );
  assert.equal(
    buildConnectionCatalogue(profiles, descriptors, {
      capability: "not-trustworthy",
    }).entries.length,
    0,
  );
  assert.equal(
    buildConnectionCatalogue(profiles, [descriptors[0], descriptors[0]], {
      capability: "email.delivery",
    }).entries.length,
    0,
  );
});

test("category and health filters compose with search, including disabled/unknown/owner missing", () => {
  assert.deepEqual(
    buildConnectionCatalogue(profiles, descriptors, {
      category: "email",
      health: "ready",
    }).entries.map((entry) => entry.profile.pid),
    ["2"],
  );
  assert.deepEqual(
    buildConnectionCatalogue(profiles, descriptors, {
      health: "attention",
    }).entries.map((e) => e.profile.pid),
    ["1"],
  );
  assert.deepEqual(
    buildConnectionCatalogue(profiles, descriptors, {
      health: "disabled",
    }).entries.map((e) => e.profile.pid),
    ["3"],
  );
  const missingOwner = { ...profiles[0], ownerAvailable: false };
  assert.deepEqual(
    buildConnectionCatalogue([missingOwner], descriptors, {
      health: "attention",
    }).entries.map((e) => e.profile.pid),
    ["2"],
  );
});

test("legacy provider without presentation remains usable as Other; missing provider is not invented", () => {
  const legacy = { ...descriptors[0], catalogue: undefined };
  assert.deepEqual(
    connectionCataloguePresentation(legacy).categoryLabel,
    "Other",
  );
  assert.equal(connectionCataloguePresentation(legacy).provider, legacy.title);
  const missing = buildConnectionCatalogue(
    [conn("9", "missing:missing", "old")],
    descriptors,
  );
  assert.equal(missing.entries[0].descriptor, null);
  assert.equal(
    missing.entries[0].presentation.provider,
    "Provider unavailable",
  );
  assert.equal(
    buildConnectionCatalogue(
      [conn("9", "missing:missing", "old")],
      descriptors,
      { capability: "email.delivery" },
    ).entries.length,
    0,
  );
});

test("browser refuses untrusted icon/documentation metadata and long or malformed URLs", () => {
  assert.equal(
    connectionCataloguePresentation({
      ...descriptors[0],
      catalogue: {
        category: "email",
        providerName: "Resend",
        icon: "../unsafe",
        documentationUrl: "javascript:alert(1)",
      },
    }).icon,
    "Plug",
  );
  assert.equal(
    connectionCataloguePresentation({
      ...descriptors[0],
      catalogue: {
        category: "email",
        providerName: "Resend",
        documentationUrl: "https://evil.example.com@attacker.invalid",
      },
    }).documentationUrl,
    null,
  );
  assert.equal(
    connectionCataloguePresentation({
      ...descriptors[0],
      catalogue: {
        category: "email",
        providerName: "Resend",
        documentationUrl: "http://docs.example.com",
      },
    }).documentationUrl,
    null,
  );
  assert.equal(
    connectionCataloguePresentation(descriptors[0]).documentationUrl,
    "https://docs.example.com/start",
  );
});
