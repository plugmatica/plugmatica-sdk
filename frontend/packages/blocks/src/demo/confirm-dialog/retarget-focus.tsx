import * as React from "react";
import { ConfirmDialog } from "@plugmatica/blocks";
import { Button, Stack, Typography } from "@plugmatica/ui-kit";

const customers = ["Northwind", "Contoso"] as const;

/** A retargeted controlled dialog: requestKey follows the record identity. */
export default function RetargetFocusDemo() {
  const [target, setTarget] = React.useState<(typeof customers)[number] | null>(
    null,
  );
  const [lastAction, setLastAction] = React.useState("No customer archived.");
  const returnFocusRef = React.useRef<HTMLButtonElement>(null);
  return (
    <Stack gap="md">
      <Stack direction="row" gap="sm" wrap>
        {customers.map((name) => (
          <Button key={name} variant="outlined" onClick={() => setTarget(name)}>
            Archive {name}
          </Button>
        ))}
      </Stack>
      <Typography.Text color="muted" role="status">
        {lastAction}
      </Typography.Text>
      <Button
        ref={returnFocusRef}
        size="sm"
        variant="text"
        onClick={() => setTarget(null)}
      >
        Return focus target
      </Button>
      <ConfirmDialog
        extension="customers.archive.dialog"
        requestKey={target ?? undefined}
        returnFocusRef={returnFocusRef}
        open={target !== null}
        onOpenChange={(next) => {
          if (!next) setTarget(null);
        }}
        title={`Archive ${target ?? "customer"}?`}
        description={`Archive ${target ?? "the selected customer"} in this local example? You can cancel without a change.`}
        confirmLabel="Archive customer"
        onConfirm={() => {
          if (target) setLastAction(`${target} archived locally.`);
        }}
      />
    </Stack>
  );
}
