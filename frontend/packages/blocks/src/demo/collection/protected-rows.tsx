import * as React from "react";
import { CollectionBlock } from "@plugmatica/blocks";
import { Button, Stack, Typography } from "@plugmatica/ui-kit";

type RecordRow = { id: string; name: string };
const rows: RecordRow[] = [
  { id: "northwind", name: "Northwind" },
  { id: "contoso", name: "Contoso" },
];
type Failure = "none" | "refresh" | "forbidden";

/** Local simulation: no private transport messages appear in the UI. */
export default function ProtectedRowsDemo() {
  const [failure, setFailure] = React.useState<Failure>("none");
  const error =
    failure === "refresh"
      ? Object.assign(new Error("private refresh response"), {
          response: { status: 503 },
        })
      : failure === "forbidden"
        ? Object.assign(new Error("private permission response"), {
            response: { status: 403 },
          })
        : null;
  return (
    <Stack gap="md">
      <Stack direction="row" gap="sm" wrap>
        <Button
          size="sm"
          variant={failure === "none" ? "solid" : "outlined"}
          onClick={() => setFailure("none")}
        >
          Ready
        </Button>
        <Button
          size="sm"
          variant={failure === "refresh" ? "solid" : "outlined"}
          onClick={() => setFailure("refresh")}
        >
          Refresh failed
        </Button>
        <Button
          size="sm"
          variant={failure === "forbidden" ? "solid" : "outlined"}
          onClick={() => setFailure("forbidden")}
        >
          Access denied
        </Button>
      </Stack>
      <Typography.Text color="muted" role="status">
        {failure === "refresh"
          ? "A refresh failed; existing rows stay visible."
          : failure === "forbidden"
            ? "Access is denied; stale rows are hidden."
            : "The collection is ready."}
      </Typography.Text>
      <CollectionBlock<RecordRow>
        extension="examples.collection.permissions"
        data={rows}
        columns={[{ accessorKey: "name", header: "Customer" }]}
        getRowId={(row) => row.id}
        error={error}
        hidePagination
        onRefresh={() => setFailure("none")}
      />
    </Stack>
  );
}
