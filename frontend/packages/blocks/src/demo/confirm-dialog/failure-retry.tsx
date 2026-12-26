import * as React from "react";
import { ConfirmDialog } from "@plugmatica/blocks";
import { Button, Stack, Typography } from "@plugmatica/ui-kit";

export default function ConfirmationFailureDemo() {
  const [open, setOpen] = React.useState(false);
  const [attempts, setAttempts] = React.useState(0);
  const failNext = React.useRef(true);

  return (
    <Stack gap="md">
      <Button onClick={() => setOpen(true)}>Archive customer</Button>
      <Typography.Text color="muted">
        Successful attempts: {attempts}
      </Typography.Text>
      <ConfirmDialog
        extension="customers.archive"
        open={open}
        onOpenChange={setOpen}
        title="Archive Northwind?"
        description="The first confirmation fails in this demo. Retry to complete it."
        confirmLabel="Archive customer"
        onConfirm={async () => {
          if (failNext.current) {
            failNext.current = false;
            throw new Error("Private simulated backend response");
          }
          setAttempts((value) => value + 1);
          failNext.current = true;
        }}
      />
    </Stack>
  );
}
