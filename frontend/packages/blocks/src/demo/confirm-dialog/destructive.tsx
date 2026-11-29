import * as React from "react";
import { ConfirmDialog } from "@plugmatica/blocks";
import { Button, Stack, Typography } from "@plugmatica/ui-kit";

export default function DestructiveConfirmationDemo() {
  const [open, setOpen] = React.useState(false);
  const [enabled, setEnabled] = React.useState(true);

  return (
    <Stack gap="md">
      <Typography.Text>
        Customer status: {enabled ? "enabled" : "disabled"}
      </Typography.Text>
      <Button
        color="destructive"
        variant="outlined"
        disabled={!enabled}
        onClick={() => setOpen(true)}
      >
        Disable customer
      </Button>
      <ConfirmDialog
        extension="customers.disable"
        open={open}
        onOpenChange={setOpen}
        title="Disable Northwind?"
        description="Northwind will lose access until an administrator enables it again."
        confirmLabel="Disable customer"
        color="destructive"
        onConfirm={() => setEnabled(false)}
      />
    </Stack>
  );
}
