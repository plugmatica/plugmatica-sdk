import { test } from "vitest";
import assert from "node:assert/strict";
import {
  compatibleConnectionOptions,
  currentPickerSelection,
  searchConnectionOptions,
} from "../src/components/connectionPickerModel.ts";

const type = (key, capabilities = []) => ({ key, title: key, capabilities });
const profile = (pid, resourceType, other = {}) => ({
  pid,
  profileKey: pid,
  resourceType,
  enabled: true,
  ownerAvailable: true,
  health: "ready",
  config: { private: "do-not-search" },
  secretMetadata: [],
  ...other,
});

test("filters using the declared type descriptor and ALL required capabilities", () => {
  const types = [
    type("sftp", ["read", "write"]),
    type("mail", ["send"]),
    type("unknown", []),
  ];
  const profiles = [
    profile("one", "sftp"),
    profile("two", "mail"),
    profile("three", "missing"),
  ];
  assert.deepEqual(
    compatibleConnectionOptions(profiles, types, {
      compatibleCapabilities: ["read", "write"],
    }).map((item) => item.profile.pid),
    ["one"],
  );
  assert.deepEqual(
    compatibleConnectionOptions(profiles, types, {
      compatibleTypes: ["mail"],
    }).map((item) => item.profile.pid),
    ["two"],
  );
  assert.deepEqual(
    compatibleConnectionOptions(profiles, types, {
      compatibleCapabilities: ["send", "read"],
    }),
    [],
  );
});

test("disabled, unhealthy, deleted-provider and missing-provider connections are visible but not selectable", () => {
  const types = [type("sftp", ["read"])];
  const records = [
    profile("disabled", "sftp", { enabled: false }),
    profile("gone", "missing"),
    profile("owner-gone", "sftp", { ownerAvailable: false }),
    profile("unhealthy", "sftp", { health: "unhealthy" }),
    profile("missing-secret", "sftp", { health: "missing" }),
    profile("incompatible", "sftp", { health: "incompatible" }),
    profile("unknown-health", "sftp", { health: "unknown" }),
  ];
  const options = compatibleConnectionOptions(records, types);
  assert.deepEqual(
    options.filter((item) => item.selectable).map((item) => item.profile.pid),
    ["unknown-health"],
  );
  assert.equal(
    options.find((item) => item.profile.pid === "gone").unavailableReason,
    "provider",
  );
  assert.equal(
    options.find((item) => item.profile.pid === "disabled").unavailableReason,
    "disabled",
  );
});

test("explicit default has a distinct identity from an actual connection and cannot be invented", () => {
  assert.deepEqual(currentPickerSelection(null, "email.delivery", true), {
    kind: "platform-default",
    bindingKey: "email.delivery",
  });
  assert.deepEqual(currentPickerSelection("pid-1", "email.delivery", true), {
    kind: "connection",
    pid: "pid-1",
  });
  assert.equal(currentPickerSelection(null, undefined, true), null);
  assert.equal(currentPickerSelection(null, "email.delivery", false), null);
});

test("searches safe metadata only and scales deterministically to large catalogues", () => {
  const connections = Array.from({ length: 2500 }, (_, index) =>
    profile(`connection-${String(index).padStart(4, "0")}`, "mail", {
      profileKey: `Mailbox ${String(index).padStart(4, "0")}`,
    }),
  );
  const options = compatibleConnectionOptions(connections, [
    { ...type("mail", ["send"]), description: "Email delivery" },
  ]);
  assert.equal(options.length, 2500);
  assert.deepEqual(
    searchConnectionOptions(options, "mAiLbOx 2499").map(
      (option) => option.profile.pid,
    ),
    ["connection-2499"],
  );
  assert.equal(searchConnectionOptions(options, "do-not-search").length, 0);
  assert.equal(searchConnectionOptions(options, "missing").length, 0);
  assert.equal(searchConnectionOptions(options, "email delivery").length, 2500);
});

test("ambiguous provider type descriptors fail closed regardless of resolution order", () => {
  const legitimate = type("plugmatica.mail:delivery", ["email.send"]);
  const impostor = {
    ...legitimate,
    title: "Wrong provider",
    capabilities: ["admin"],
  };
  const connection = profile("delivery-1", legitimate.key);
  for (const descriptors of [
    [legitimate, impostor],
    [impostor, legitimate],
  ]) {
    const options = compatibleConnectionOptions([connection], descriptors);
    assert.equal(options.length, 1);
    assert.equal(options[0].descriptor, null);
    assert.equal(options[0].selectable, false);
    assert.equal(options[0].unavailableReason, "provider");
    assert.deepEqual(
      compatibleConnectionOptions([connection], descriptors, {
        compatibleCapabilities: ["email.send"],
      }),
      [],
    );
  }
});

test("an unbounded user search cannot do unbounded token scanning", () => {
  const options = compatibleConnectionOptions(
    [profile("mailbox", "mail")],
    [type("mail", ["send"])],
  );
  assert.deepEqual(
    searchConnectionOptions(
      options,
      "mailbox " + " unmatched".repeat(100_000),
    ).map((v) => v.profile.pid),
    [],
  );
  assert.deepEqual(
    searchConnectionOptions(options, "mailbox").map((v) => v.profile.pid),
    ["mailbox"],
  );
});
