import { DetailsBlock } from "@plugmatica/blocks";

export default function DetailValuesDemo() {
  return (
    <DetailsBlock
      extension="customers.values"
      title="Value handling"
      columns={3}
      items={[
        { key: "requests", label: "Requests today", value: 0 },
        { key: "enabled", label: "Enabled", value: false },
        { key: "owner", label: "Owner", value: null },
        { key: "region", label: "Region", value: "Northern Europe" },
        {
          key: "private",
          label: "Private note",
          value: "Hidden",
          hidden: true,
        },
      ]}
    />
  );
}
