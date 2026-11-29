import { defineProvider, extensionTarget } from "@plugmatica/plugin-sdk";

const badgeProvider = extensionTarget.provider({
  provider: "customer.badge",
  contract: {
    id: "plugmatica.fixture.customer.badge",
    version: "^1.0.0-provider",
  },
});

export default defineProvider({
  target: badgeProvider,
  module: "./CustomerBadgeProvider",
  provide: ({ context, request }) => {
    const customerId =
      typeof request === "object" && request && "customerId" in request
        ? String((request as { customerId: unknown }).customerId)
        : "unknown";
    return {
      customerId,
      label: context.i18n.t("provider.customerLabel"),
    };
  },
});
