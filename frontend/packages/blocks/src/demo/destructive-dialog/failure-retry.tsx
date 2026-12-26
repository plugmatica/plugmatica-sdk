import * as React from "react";
import { DestructiveConfirmationDialog } from "@plugmatica/blocks";
import { Button, Stack, Typography } from "@plugmatica/ui-kit";

const actions = [{ key: "cancel" }, { key: "delete" }] as const;

/** A rejected owner mutation is presented safely and remains retryable. */
export default function DestructiveRetryDemo() {
  const [open, setOpen] = React.useState(false);
  const [attempt, setAttempt] = React.useState(0);
  const [deleted, setDeleted] = React.useState(false);
  return (
    <Stack gap="md">
      <Button
        variant="outlined"
        color="destructive"
        disabled={deleted}
        onClick={() => setOpen(true)}
      >
        Delete local record
      </Button>
      <Typography.Text role="status">
        {deleted
          ? "Record deleted in this local example."
          : `Simulated delete attempts: ${attempt}`}
      </Typography.Text>
      <DestructiveConfirmationDialog
        extension="records.delete"
        open={open}
        onOpenChange={setOpen}
        actions={actions}
        title="Delete the sample record?"
        description="The first attempt fails. Retry to complete the local-only deletion."
        confirmLabel="Delete record"
        canConfirm={!deleted}
        pending={false}
        onConfirm={async () => {
          setAttempt((count) => count + 1);
          if (attempt === 0)
            throw new Error("Private backend details must never be displayed");
          setDeleted(true);
          setOpen(false);
        }}
      />
    </Stack>
  );
}
