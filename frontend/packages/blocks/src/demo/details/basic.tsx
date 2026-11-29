import { DetailsBlock } from "@plugmatica/blocks";

export default function BasicDetailsDemo() {
  return (
    <DetailsBlock
      extension="customers.summary"
      title="Customer summary"
      description="Read-only account information."
      items={[
        { key: "name", label: "Name", value: "Northwind" },
        { key: "plan", label: "Plan", value: "Scale" },
        { key: "enabled", label: "Enabled", value: true },
        { key: "region", label: "Region", value: "Europe" },
      ]}
    />
  );
}
