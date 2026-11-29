import { defineEventHandler, extensionTarget } from "@plugmatica/plugin-sdk";

const customerSaved = extensionTarget.event({
  event: "customer.saved",
  contract: {
    id: "plugmatica.fixture.customer.saved",
    version: "^1.0.0-event",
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
