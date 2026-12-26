import * as React from "react";
import { CollectionPage } from "@plugmatica/blocks";
import { Typography } from "@plugmatica/ui-kit";

type Customer = {
  id: string;
  name: string;
  plan: string;
  enabled: boolean;
};

const customers: Customer[] = [
  { id: "northwind", name: "Northwind", plan: "Scale", enabled: true },
  { id: "contoso", name: "Contoso", plan: "Growth", enabled: true },
  { id: "adventure", name: "Adventure Works", plan: "Starter", enabled: false },
];

export default function BasicCollectionDemo() {
  const [rows, setRows] = React.useState<Customer[]>(customers);
  const [created, setCreated] = React.useState(0);
  return (
    <CollectionPage<Customer>
      extension="customers.list"
      header={{
        title: "Customers",
        description:
          "Manage the customer accounts available to this workspace.",
        actions: [
          { key: "create", label: "Create customer", color: "primary" },
        ],
        onAction: (action) => {
          if (action.key !== "create") return;
          setRows((current) => {
            const next = current.length - customers.length + 1;
            return [
              ...current,
              {
                id: `new-${next}`,
                name: `Example customer ${next}`,
                plan: "Starter",
                enabled: true,
              },
            ];
          });
          setCreated((current) => current + 1);
        },
      }}
      table={{
        data: rows,
        columns: [
          { accessorKey: "name", header: "Name" },
          { accessorKey: "plan", header: "Plan" },
          {
            accessorKey: "enabled",
            header: "Enabled",
            cell: ({ row }) => (row.original.enabled ? "Yes" : "No"),
          },
        ],
        getRowId: (customer) => customer.id,
        hidePagination: true,
      }}
      afterTable={
        <Typography.Text role="status" color="muted">
          {created === 0
            ? "Create a customer to add a local row."
            : `${created} example customer${created === 1 ? "" : "s"} added locally.`}
        </Typography.Text>
      }
    />
  );
}
