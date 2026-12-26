import * as React from "react";
import { DetailsBlock } from "@plugmatica/blocks";
import { Button, Stack, Typography } from "@plugmatica/ui-kit";

/** Compare native horizontal/vertical DescriptionList layouts and conditional fields. */
export default function DetailLayoutDemo() {
  const [compact, setCompact] = React.useState(false);
  const [horizontal, setHorizontal] = React.useState(false);
  const [showInternal, setShowInternal] = React.useState(false);
  return (
    <Stack gap="md" align="stretch">
      <Stack direction="row" wrap gap="sm">
        <Button
          variant="outlined"
          onClick={() => setCompact((value) => !value)}
        >
          Density: {compact ? "compact" : "default"}
        </Button>
        <Button
          variant="outlined"
          onClick={() => setHorizontal((value) => !value)}
        >
          Layout: {horizontal ? "horizontal" : "vertical"}
        </Button>
        <Button
          variant="outlined"
          onClick={() => setShowInternal((value) => !value)}
        >
          {showInternal ? "Hide" : "Show"} internal note
        </Button>
      </Stack>
      <Typography.Text color="muted" role="status">
        Display only; the hidden field remains in the stable definition list.
      </Typography.Text>
      <DetailsBlock
        extension="customers.layout"
        title="Account details"
        density={compact ? "compact" : "default"}
        orientation={horizontal ? "horizontal" : "vertical"}
        columns={2}
        emptyValue="Not provided"
        items={[
          { key: "name", label: "Customer", value: "Northwind" },
          { key: "requests", label: "Requests", value: 0 },
          { key: "active", label: "Enabled", value: false },
          { key: "owner", label: "Owner", value: null },
          {
            key: "internal",
            label: "Internal note",
            value: "Reviewed locally",
            hidden: !showInternal,
            span: "full",
          },
        ]}
      />
    </Stack>
  );
}
