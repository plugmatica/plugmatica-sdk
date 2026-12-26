import { defineExtension, extensionTarget } from "@plugmatica/plugin-sdk";
import type { TabContribution } from "@plugmatica/ui-kit";

const relatedItems = extensionTarget.ui({
  surface: "{{targetSurface}}",
  key: "{{targetKey}}",
  point: "{{targetPoint}}",
  contract: {
    id: "{{targetContractId}}",
    version: "{{targetContractVersion}}",
  },
});

export default defineExtension({
  target: relatedItems,
  module: "./CustomerNotes",
  contribution: "notes",
  order: 3300,
  contribute: ({ context, t }) =>
    ({
      key: "notes",
      label: t("notes.tab"),
      render: () => (
        <p>{t("notes.contributedBy", { plugin: context.plugin.identifier })}</p>
      ),
    }) satisfies TabContribution,
});
