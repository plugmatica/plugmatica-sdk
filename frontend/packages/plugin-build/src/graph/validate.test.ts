import { test as vitestTest } from "vitest";
import assert from "node:assert/strict";
import { validateExtensionDependencyGraph } from "./validate";
import type { EcosystemPluginManifest } from "./types";

vitestTest("graph — validate contracts", async () => {
  function provider(key: string): EcosystemPluginManifest {
    return {
      key,
      version: "1.0.0",
      dependencies: { plugins: [] },
      frontend: {
        exposes: [],
        extensionSurfaces: [
          {
            surface: "tabs",
            key: "customer.detail.related",
            contract: { id: "plugmatica.ui.tabs", version: "1.0.0" },
            points: [{ key: "items", multiple: true }],
            operations: [],
          },
        ],
        extensionEvents: [],
        extensionProviders: [],
        extensions: [],
      },
    };
  }
  function consumer(required = true): EcosystemPluginManifest {
    return {
      key: "plugmatica.customer-contacts",
      version: "1.0.0",
      dependencies: { plugins: [] },
      frontend: {
        exposes: ["./CustomerContactsTab"],
        extensionSurfaces: [],
        extensionEvents: [],
        extensionProviders: [],
        extensions: [
          {
            kind: "ui",
            key: "customer-contacts-related",
            target: {
              capability: { required },
              surface: "tabs",
              key: "customer.detail.related",
              point: "items",
            },
            module: "./CustomerContactsTab",
            order: 100,
            contract: { id: "plugmatica.ui.tabs", version: "^1.0.0" },
          },
        ],
      },
    };
  }
  assert.deepEqual(
    validateExtensionDependencyGraph([
      consumer(),
      provider("plugmatica.customer"),
    ]).issues,
    [],
  );
  assert.equal(
    validateExtensionDependencyGraph([consumer()]).issues[0]?.code,
    "unavailable_required_capability",
  );
  assert.deepEqual(
    validateExtensionDependencyGraph([consumer(false)]).issues,
    [],
  );
  const ambiguous = validateExtensionDependencyGraph([
    consumer(),
    provider("plugmatica.customer-a"),
    provider("plugmatica.customer-b"),
  ]);
  assert.equal(ambiguous.issues[0]?.code, "ambiguous_capability_provider");

  function shellProvider(key: string): EcosystemPluginManifest {
    return {
      key,
      version: "1.0.0",
      dependencies: { plugins: [] },
      shell: {
        apps: [
          {
            key: "customers",
            label: "Customers",
            path: "/customers",
            navigation: [],
          },
        ],
        navigation: [],
        pages: [],
      },
    };
  }

  function shellConsumer(required = true): EcosystemPluginManifest {
    return {
      key: "plugmatica.customer-contacts-shell",
      version: "1.0.0",
      dependencies: { plugins: [] },
      shell: {
        apps: [],
        navigation: [
          {
            key: "customer.contacts",
            label: "Contacts",
            path: "/customers/contacts",
            appTarget: { key: "customers", required },
            children: [],
          },
        ],
        pages: [
          {
            key: "customer.contacts",
            appTarget: { key: "customers", required },
            path: "/customers/contacts",
            module: "./ContactsPage",
          },
        ],
      },
    };
  }

  assert.deepEqual(
    validateExtensionDependencyGraph([
      shellConsumer(),
      shellProvider("plugmatica.customer"),
    ]).issues,
    [],
  );
  assert.equal(
    validateExtensionDependencyGraph([shellConsumer()]).issues[0]?.code,
    "unavailable_required_shell_app",
  );
  assert.deepEqual(
    validateExtensionDependencyGraph([shellConsumer(false)]).issues,
    [],
  );
  const ambiguousShell = validateExtensionDependencyGraph([
    shellConsumer(),
    shellProvider("plugmatica.customer-a"),
    shellProvider("plugmatica.customer-b"),
  ]);
  assert.equal(ambiguousShell.issues[0]?.code, "ambiguous_shell_app_owner");
});
