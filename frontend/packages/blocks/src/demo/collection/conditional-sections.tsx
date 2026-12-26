import * as React from "react";
import { CollectionPage } from "@plugmatica/blocks";
import { Button, Stack, Typography } from "@plugmatica/ui-kit";

type Invoice = { id: string; customer: string; amount: number };
const invoices: Invoice[] = [
  { id: "inv-1", customer: "Northwind", amount: 120 },
  { id: "inv-2", customer: "Contoso", amount: 80 },
];

function LocalNotes() {
  const [count, setCount] = React.useState(0);
  return (
    <Stack direction="row" gap="sm" align="center" wrap>
      <Button
        variant="outlined"
        size="sm"
        onClick={() => setCount((value) => value + 1)}
      >
        Add local note
      </Button>
      <Typography.Text role="status">
        {count} local notes (not persisted)
      </Typography.Text>
    </Stack>
  );
}

/** Toggle a summary without resetting the independent after-table section. */
export default function ConditionalSectionsDemo() {
  const [showSummary, setShowSummary] = React.useState(true);
  return (
    <CollectionPage<Invoice>
      extension="examples.invoices.list"
      header={{
        title: "Invoices",
        description: "Optional sections do not reset adjacent local content.",
        actions: [
          {
            key: "summary",
            label: showSummary ? "Hide summary" : "Show summary",
            variant: "outlined",
          },
        ],
        onAction: (action) => {
          if (action.key === "summary") setShowSummary((value) => !value);
        },
      }}
      beforeTable={
        showSummary ? (
          <Typography.Text color="muted">
            Total: £200 across two local invoices.
          </Typography.Text>
        ) : null
      }
      table={{
        data: invoices,
        getRowId: (row) => row.id,
        columns: [
          { accessorKey: "customer", header: "Customer" },
          {
            accessorKey: "amount",
            header: "Amount",
            cell: ({ row }) => `£${row.original.amount}`,
          },
        ],
        hidePagination: true,
      }}
      afterTable={<LocalNotes />}
    />
  );
}
