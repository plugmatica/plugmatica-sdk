import { defineProvider, extensionTarget } from "@plugmatica/plugin-sdk";

const badgeProvider = extensionTarget.provider({
  provider: "{{providerKey}}",
  contract: {
    id: "{{providerContractId}}",
    version: "{{providerContractVersion}}",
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
