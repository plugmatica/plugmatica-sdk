import { expect, test } from "vitest";
import * as core from "./index";
import * as semantic from "@plugmatica/semantic-contracts";

// Bidirectional assignment must compile: the private unique-symbol brand has
// exactly one declaration owner, not two structurally similar copies.
const toCanonical = (
  key: core.ExtensionSurfaceKey,
): semantic.ExtensionSurfaceKey => key;
const toCore = (key: semantic.ExtensionSurfaceKey): core.ExtensionSurfaceKey =>
  key;

test("Core exports the same semantic functions, catalogues and wire arrays", () => {
  for (const name of [
    "derivePublicExtensionIdentity",
    "createCurrentExtensionContract",
    "resolveQualifiedExtensionPublicKey",
    "standardExtensionSurfaces",
    "standardSurfaceDefinition",
    "isExtensionTargetToken",
    "ExtensionIdentityError",
    "EXTENSION_KINDS",
    "EXTENSION_SURFACES",
    "OPERATION_EXTENSION_PHASES",
  ] as const)
    expect(core[name]).toBe(semantic[name]);
});

test("Core and canonical branded identities remain mutually assignable", () => {
  const key = core.derivePublicExtensionIdentity({
    scope: "customer.detail.form",
    semantic: core.staticExtensionIdentity("email"),
  }).key;
  expect(toCore(toCanonical(key))).toBe("customer.detail.form.email");
});

test("shared errors retain instanceof identity across the Core adapter", () => {
  expect(() =>
    core.derivePublicExtensionIdentity({ scope: "customer.detail" }),
  ).toThrow(semantic.ExtensionIdentityError);
  expect(() =>
    semantic.derivePublicExtensionIdentity({ scope: "customer.detail" }),
  ).toThrow(core.ExtensionIdentityError);
});
