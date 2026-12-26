import { test } from "vitest";
import assert from "node:assert/strict";
import {
  connectionAuthoringTypes,
  applyConnectionConfigPreset,
  connectionConfigHasPreset,
  createConnectionDraft,
  defaultConnectionConfig,
  editConnectionDraft,
  saveConnectionDraft,
  splitConnectionHostPort,
} from "../src/components/connectionEditorModel.ts";

const mail = {
  key: "plugmatica.mail:resend",
  title: "Resend",
  capabilities: ["email.send"],
  configSchema: {
    type: "object",
    properties: {
      host: { type: "string", default: "mail.example.com" },
      ssl: { type: "boolean", default: true },
      params: {
        type: "object",
        properties: { port: { type: "integer", const: 587 } },
      },
    },
  },
  secretSchema: {
    type: "object",
    properties: { apiKey: { type: "string", title: "API key" } },
  },
};
const sftp = {
  key: "plugmatica.sftp:sftp",
  title: "SFTP",
  capabilities: ["sftp.read", "sftp.write"],
  configSchema: {},
  secretSchema: {},
};
const profile = {
  pid: "pid-42",
  resourceType: mail.key,
  ownerPlugin: "plugmatica.mail",
  profileKey: "Finance",
  config: { host: "changed" },
  enabled: true,
  secretMetadata: [{ key: "apiKey", updatedAt: "today" }],
};

test("schema defaults initialise nested structures without mutating provider schemas", () => {
  const draft = createConnectionDraft(mail);
  assert.deepEqual(draft.config, {
    host: "mail.example.com",
    ssl: true,
    params: { port: 587 },
  });
  draft.config.params.port = 123;
  assert.equal(mail.configSchema.properties.params.properties.port.const, 587);
  assert.deepEqual(draft.secretValues, {});
});

test("editing uses public config only; secret metadata cannot hydrate secret values", () => {
  assert.deepEqual(editConnectionDraft(profile), {
    resourceType: mail.key,
    profileKey: "Finance",
    config: { host: "changed" },
    enabled: true,
    secretValues: {},
  });
  assert.deepEqual(defaultConnectionConfig({ properties: {} }), {});
});

test("authoring is restricted to types AND all required capabilities", () => {
  assert.deepEqual(
    connectionAuthoringTypes([mail, sftp], {
      compatibleCapabilities: ["email.send"],
    }).map((t) => t.key),
    [mail.key],
  );
  assert.deepEqual(
    connectionAuthoringTypes([mail, sftp], {
      compatibleCapabilities: ["sftp.write", "sftp.read"],
    }).map((t) => t.key),
    [sftp.key],
  );
  assert.deepEqual(
    connectionAuthoringTypes([mail, sftp], {
      compatibleTypes: [mail.key],
      compatibleCapabilities: ["sftp.read"],
    }),
    [],
  );
});

test("host:port UX respects IPv6, port bounds and plain host values", () => {
  assert.deepEqual(splitConnectionHostPort("storage.example:2222"), {
    host: "storage.example",
    port: 2222,
  });
  assert.deepEqual(splitConnectionHostPort("[2001:db8::1]:22"), {
    host: "2001:db8::1",
    port: 22,
  });
  assert.equal(splitConnectionHostPort("storage.example"), null);
  assert.equal(splitConnectionHostPort("storage.example:70000"), null);
});

test("write-only save posts config separately from secrets and does not write blank credentials", async () => {
  const calls = [];
  const api = {
    upsertConnection: async (value) => {
      calls.push(["upsert", value]);
      return { ...profile, config: value.config };
    },
    setConnectionSecret: async (pid, key, value) => {
      calls.push(["secret", pid, key, value]);
      return profile;
    },
  };
  const draft = editConnectionDraft(profile);
  draft.secretValues = { apiKey: "replacement-secret", unused: "" };
  const result = await saveConnectionDraft(api, draft);
  assert.equal(result.pid, profile.pid);
  assert.deepEqual(calls, [
    [
      "upsert",
      {
        ownerPlugin: "plugmatica.mail",
        profileKey: "Finance",
        resourceType: mail.key,
        config: { host: "changed" },
        enabled: true,
      },
    ],
    ["secret", "pid-42", "apiKey", "replacement-secret"],
  ]);
  assert.equal(JSON.stringify(calls[0]).includes("replacement-secret"), false);
});

test("a failed secret write leaves the error visible to the caller; retry is idempotent by owner + name", async () => {
  let upserts = 0,
    secretWrites = 0;
  const api = {
    upsertConnection: async () => {
      upserts++;
      return profile;
    },
    setConnectionSecret: async () => {
      secretWrites++;
      if (secretWrites === 1)
        throw Object.assign(new Error("permission denied"), { status: 403 });
      return profile;
    },
  };
  const draft = {
    ...editConnectionDraft(profile),
    secretValues: { apiKey: "new-secret" },
  };
  await assert.rejects(saveConnectionDraft(api, draft), /permission denied/);
  const saved = await saveConnectionDraft(api, draft);
  assert.equal(saved.pid, profile.pid);
  assert.equal(upserts, 2);
  assert.equal(secretWrites, 2);
});

test("invalid name or type is rejected before persistence", async () => {
  let invoked = 0;
  const api = {
    upsertConnection: async () => {
      invoked++;
      return profile;
    },
    setConnectionSecret: async () => profile,
  };
  await assert.rejects(
    saveConnectionDraft(api, {
      ...createConnectionDraft(mail),
      profileKey: " ",
    }),
    /required/,
  );
  await assert.rejects(
    saveConnectionDraft(api, {
      ...createConnectionDraft(mail),
      profileKey: "Named",
      resourceType: "invalid",
    }),
    /required/,
  );
  assert.equal(invoked, 0);
});

test("a colliding provider type cannot enter shared inline authoring in either order", () => {
  const duplicate = { ...mail, title: "Impersonator" };
  assert.deepEqual(
    connectionAuthoringTypes([mail, duplicate, sftp], {
      compatibleCapabilities: ["email.send"],
    }),
    [],
  );
  assert.deepEqual(
    connectionAuthoringTypes([duplicate, mail, sftp], {
      compatibleCapabilities: ["email.send"],
    }),
    [],
  );
  assert.deepEqual(
    connectionAuthoringTypes([mail, duplicate, sftp], {
      compatibleCapabilities: ["sftp.read"],
    }).map((type) => type.key),
    [sftp.key],
  );
});

const genericPreset = {
  type: "object",
  properties: {
    region: {
      type: "string",
      enum: ["us", "eu"],
      default: "us",
      "x-plugmatica-presets": {
        us: {
          authUrl: "https://accounts.example.com/oauth/auth",
          apiUrl: "https://mail.example.com",
        },
        eu: {
          authUrl: "https://accounts.example.eu/oauth/auth",
          apiUrl: "https://mail.example.eu",
        },
      },
    },
    authUrl: {
      type: "string",
      default: "wrong-default",
      "x-plugmatica-ui": "readonly",
    },
    apiUrl: {
      type: "string",
      default: "wrong-default",
      "x-plugmatica-ui": "readonly",
    },
    from: { type: "string" },
    fixed: { type: "string", const: "locked" },
    hidden: { type: "string", "x-plugmatica-ui": "hidden" },
  },
};

test("provider-owned region presets override stale defaults for new Connections", () => {
  assert.deepEqual(defaultConnectionConfig(genericPreset), {
    region: "us",
    authUrl: "https://accounts.example.com/oauth/auth",
    apiUrl: "https://mail.example.com",
    fixed: "locked",
  });
  assert.equal(connectionConfigHasPreset(genericPreset, "region"), true);
  assert.equal(connectionConfigHasPreset(genericPreset, "from"), false);
});

test("switching region updates related endpoints atomically and leaves other config alone", () => {
  const initial = {
    ...defaultConnectionConfig(genericPreset),
    from: "billing@example.com",
    accountId: "123",
  };
  const updated = applyConnectionConfigPreset(
    genericPreset,
    initial,
    "region",
    "eu",
  );
  assert.deepEqual(updated, {
    region: "eu",
    authUrl: "https://accounts.example.eu/oauth/auth",
    apiUrl: "https://mail.example.eu",
    fixed: "locked",
    from: "billing@example.com",
    accountId: "123",
  });
  assert.equal(initial.region, "us");
  assert.equal(initial.apiUrl, "https://mail.example.com");
  assert.equal(
    genericPreset.properties.region["x-plugmatica-presets"].eu.apiUrl,
    "https://mail.example.eu",
  );
});

test("unknown preset choice never changes related fields", () => {
  const initial = defaultConnectionConfig(genericPreset);
  const updated = applyConnectionConfigPreset(
    genericPreset,
    initial,
    "region",
    "unrecognised",
  );
  assert.equal(updated.apiUrl, initial.apiUrl);
  assert.equal(updated.authUrl, initial.authUrl);
});

test("preset cannot write undeclared, secret, hidden, constant or prototype keys", () => {
  const schema = structuredClone(genericPreset);
  schema.properties.region["x-plugmatica-presets"].eu = JSON.parse(`{
    "authUrl":"https://allowed.example.eu","clientSecret":"credential",
    "fixed":"overridden","hidden":"exposed","from":123,
    "__proto__":{"polluted":true},"constructor":"test","prototype":"test"
  }`);
  const initial = defaultConnectionConfig(schema);
  const updated = applyConnectionConfigPreset(schema, initial, "region", "eu");
  assert.equal(updated.authUrl, "https://allowed.example.eu");
  assert.equal(updated.apiUrl, initial.apiUrl);
  assert.equal(updated.fixed, "locked");
  assert.equal(updated.hidden, undefined);
  assert.equal(updated.from, undefined);
  assert.equal(updated.clientSecret, undefined);
  assert.equal(
    Object.prototype.hasOwnProperty.call(updated, "__proto__"),
    false,
  );
  assert.equal({}.polluted, undefined);
});

test("preset cannot alter the separate write-only Connection secret draft", () => {
  const type = {
    key: "plugmatica.email-zoho:zoho-mail",
    configSchema: genericPreset,
  };
  const draft = createConnectionDraft(type);
  draft.secretValues.clientSecret = "private";
  const updated = {
    ...draft,
    config: applyConnectionConfigPreset(
      genericPreset,
      draft.config,
      "region",
      "eu",
    ),
  };
  assert.equal(updated.secretValues.clientSecret, "private");
  assert.equal(JSON.stringify(updated.config).includes("private"), false);
});
