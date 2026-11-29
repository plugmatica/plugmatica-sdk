import * as React from "react";
import { CollectionBlock } from "@plugmatica/blocks";
import { Stack, Typography } from "@plugmatica/ui-kit";

type Customer = { id: string; name: string; enabled: boolean };

const initialCustomers: Customer[] = [
  { id: "northwind", name: "Northwind", enabled: true },
  { id: "contoso", name: "Contoso", enabled: false },
];

export default function CollectionActionsDemo() {
  const [customers, setCustomers] = React.useState(initialCustomers);
  const [lastAction, setLastAction] = React.useState("No action selected yet.");

  return (
    <Stack gap="md">
      <CollectionBlock<Customer>
        extension="customers.table"
        data={customers}
        columns={[
          { accessorKey: "name", header: "Name" },
          {
            accessorKey: "enabled",
            header: "Enabled",
            cell: ({ row }) => (row.original.enabled ? "Yes" : "No"),
          },
        ]}
        getRowId={(customer) => customer.id}
        hidePagination
        rowActionsMode="menu"
        rowActions={[
          {
            key: "open",
            onSelect: (customer) => setLastAction(`Opened ${customer.name}`),
          },
          {
            key: "enable",
            hidden: (customer) => customer.enabled,
            onSelect: (customer) => {
              setCustomers((current) =>
                current.map((item) =>
                  item.id === customer.id ? { ...item, enabled: true } : item,
                ),
              );
              setLastAction(`Enabled ${customer.name}`);
            },
          },
          {
            key: "disable",
            hidden: (customer) => !customer.enabled,
            onSelect: (customer) => {
              setCustomers((current) =>
                current.map((item) =>
                  item.id === customer.id ? { ...item, enabled: false } : item,
                ),
              );
              setLastAction(`Disabled ${customer.name}`);
            },
          },
        ]}
      />
      <Typography.Text color="muted">{lastAction}</Typography.Text>
    </Stack>
  );
}
