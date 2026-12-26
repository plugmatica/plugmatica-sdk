import {
  defineActions,
  defineEventHandler,
  defineExtension,
  defineOperationHook,
  defineProvider,
  defineRepeatedInstances,
  extensionTarget,
  type EventHandlerTarget,
  type OperationHookTarget,
  type ProviderDefinition,
  type ProviderTarget,
  type UiExtensionTarget,
} from "./definitions";
import type { ProviderModule } from "./advanced";
import { test } from "vitest";

test("definitions runtime and contract behavior", async () => {
  function assertEqual(left: unknown, right: unknown): void {
    if (left !== right)
      throw new Error(`Expected ${String(left)} to equal ${String(right)}.`);
  }

  function assertDeepEqual(left: unknown, right: unknown): void {
    if (JSON.stringify(left) !== JSON.stringify(right)) {
      throw new Error(
        `Expected ${JSON.stringify(left)} to equal ${JSON.stringify(right)}.`,
      );
    }
  }

  const save = async (id: string) => ({ id });
  const refresh = async () => "ok" as const;
  const actions = defineActions({ save, refresh });
  assertEqual(actions.save, save);
  assertEqual(actions.refresh, refresh);
  assertDeepEqual(Object.keys(actions), ["save", "refresh"]);
  const actionKey: keyof typeof actions = "save";
  assertEqual(actionKey, "save");

  const repeatedInstances = defineRepeatedInstances([
    { key: "one" },
    { key: "two" },
  ] as const);
  assertEqual(repeatedInstances[0].key, "one");
  assertEqual(repeatedInstances[1].key, "two");

  function CustomerDocuments() {
    return null;
  }

  const directExtensionTarget: UiExtensionTarget = {
    __pmTarget: "ui",
    plugin: "plugmatica.customer",
    pluginVersion: "2.4.0",
    surface: "tabs",
    key: "customer.detail.tabs",
    point: "items",
    contract: { id: "plugmatica.ui.tabs", version: "^1.0.0" },
  };
  const extension = defineExtension({
    target: directExtensionTarget,
    component: CustomerDocuments,
  });
  assertEqual(extension, CustomerDocuments);

  const providerTarget: ProviderTarget<{ customerId: string }, string> = {
    __pmTarget: "provider",
    plugin: "plugmatica.customer",
    pluginVersion: "2.4.0",
    provider: "customer.display-name",
    contract: {
      id: "plugmatica.provider.customer-display-name",
      version: "^1.0.0",
    },
  };
  const providerDefinition: ProviderDefinition<typeof providerTarget> = {
    target: providerTarget,
    provide: ({ request }) => `Customer ${request.customerId}`,
  };
  const provider = defineProvider(providerDefinition);
  assertEqual(provider, providerDefinition);
  const providerModule: ProviderModule<{ customerId: string }, string> =
    provider;
  void providerModule;

  const eventTarget: EventHandlerTarget<{ customerId: string }> = {
    __pmTarget: "event",
    plugin: "plugmatica.customer",
    pluginVersion: "2.4.0",
    event: "customer.saved",
    contract: { id: "plugmatica.event.customer-saved", version: "^1.0.0" },
  };
  const eventHandler = defineEventHandler({
    target: eventTarget,
    handle: async ({ payload }) => {
      void payload.customerId;
    },
  });
  assertEqual(eventHandler.target, eventTarget);

  const operationTarget: OperationHookTarget<
    { customerId: string },
    { saved: boolean }
  > = {
    __pmTarget: "operation",
    plugin: "plugmatica.customer",
    pluginVersion: "2.4.0",
    surface: "form",
    key: "customer.detail.form",
    operation: "submit",
    contract: { id: "plugmatica.ui.form", version: "^1.0.0" },
  };
  const hook = defineOperationHook({
    target: operationTarget,
    phases: ["before", "after"] as const,
    before: ({ payload }) => ({
      kind: "continue",
      payload: {
        ...payload,
        customerId: payload.customerId.trim(),
      },
    }),
    after: ({ result }) => result,
  });
  assertEqual(hook.target, operationTarget);

  defineExtension({
    // @ts-expect-error UI helpers cannot consume an event target token.
    target: eventTarget,
    component: CustomerDocuments,
  });

  defineProvider({
    // @ts-expect-error Provider targets require the generated provider discriminator/version/contract.
    target: {
      plugin: "plugmatica.customer",
      provider: "customer.display-name",
    },
    provide: () => "customer",
  });

  defineOperationHook({
    // @ts-expect-error Operation hooks require an operation target token.
    target: directExtensionTarget,
    before: () => ({ kind: "continue" }),
  });

  const formFieldsTarget: UiExtensionTarget = {
    __pmTarget: "ui",
    plugin: "plugmatica.customer",
    pluginVersion: "2.4.0",
    surface: "form",
    key: "customer.detail.form",
    point: "fields",
    contract: { id: "plugmatica.ui.form", version: "^1.0.0" },
  };
  const structured = defineExtension({
    target: formFieldsTarget,
    module: "./CustomerExtraFields",
    contribution: "customer-extra-fields",
    contribute: () => ({
      key: "reference-code",
      placement: { after: "email" },
      render: () => null,
    }),
  });
  assertEqual(typeof structured.contribute, "function");
  assertEqual("target" in structured, false);
  assertEqual("module" in structured, false);

  const capabilityUiTarget = extensionTarget.ui({
    surface: "tabs",
    key: "customer.detail.related",
    point: "items",
    contract: { id: "plugmatica.ui.tabs", version: "^1.0.0" },
  });
  assertDeepEqual(capabilityUiTarget, {
    __pmTarget: "ui",
    resolution: "capability",
    required: true,
    surface: "tabs",
    key: "customer.detail.related",
    point: "items",
    contract: { id: "plugmatica.ui.tabs", version: "^1.0.0" },
  });
  const optionalCapabilityProvider = extensionTarget.provider({
    provider: "customer.display-name",
    required: false,
    contract: {
      id: "plugmatica.provider.customer-display-name",
      version: "^1.0.0",
    },
  });
  assertDeepEqual(optionalCapabilityProvider, {
    __pmTarget: "provider",
    resolution: "capability",
    required: false,
    provider: "customer.display-name",
    contract: {
      id: "plugmatica.provider.customer-display-name",
      version: "^1.0.0",
    },
  });
  defineExtension({ target: capabilityUiTarget, component: CustomerDocuments });
});
