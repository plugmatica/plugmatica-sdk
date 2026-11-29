import { defineEventHandler, extensionTarget } from "@plugmatica/plugin-sdk";

const customerSaved = extensionTarget.event({
  event: "{{eventKey}}",
  contract: {
    id: "{{eventContractId}}",
    version: "{{eventContractVersion}}",
  },
});

export default defineEventHandler({
  target: customerSaved,
  module: "./CustomerSavedHandler",
  handle: async ({ payload }) => {
    if (payload && typeof payload === "object" && "customerId" in payload) {
      console.info(
        "Customer saved",
        String((payload as { customerId: unknown }).customerId),
      );
    }
  },
});
