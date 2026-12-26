import * as React from "react";
import { CollectionBlock } from "@plugmatica/blocks";
import { Button, Stack } from "@plugmatica/ui-kit";

type Customer = { id: string; name: string };
type DemoState = "ready" | "loading" | "empty" | "error";

const customers: Customer[] = [
  { id: "northwind", name: "Northwind" },
  { id: "contoso", name: "Contoso" },
];

export default function CollectionStatesDemo() {
  const [state, setState] = React.useState<DemoState>("ready");
  const [items, setItems] = React.useState<Customer[]>(customers);

  return (
    <Stack gap="md">
      <Stack direction="row" gap="sm" wrap>
        {(["ready", "loading", "empty", "error"] as const).map((next) => (
          <Button
            key={next}
            size="sm"
            variant={state === next ? "solid" : "outlined"}
            onClick={() => setState(next)}
          >
            {next[0].toUpperCase() + next.slice(1)}
          </Button>
        ))}
      </Stack>
      <CollectionBlock<Customer>
        extension="customers.states"
        data={state === "empty" || state === "loading" ? [] : items}
        columns={[{ accessorKey: "name", header: "Name" }]}
        getRowId={(customer) => customer.id}
        loading={state === "loading"}
        error={state === "error" ? new Error("Private transport detail") : null}
        onRefresh={() => setState("ready")}
        hidePagination
        empty={{
          title: "No customers yet",
          description: "Create the first customer when you are ready.",
          actions: [{ key: "create", label: "Create customer" }],
          onAction: (action) => {
            if (action.key === "create") {
              setItems((previous) => [
                ...previous,
                { id: `new-${previous.length}`, name: "New customer" },
              ]);
              setState("ready");
            }
          },
        }}
      />
    </Stack>
  );
}
