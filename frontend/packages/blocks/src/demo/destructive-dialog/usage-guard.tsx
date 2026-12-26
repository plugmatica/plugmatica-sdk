import * as React from "react";
import { DestructiveConfirmationDialog } from "@plugmatica/blocks";
import { Button, Stack, Typography } from "@plugmatica/ui-kit";

const actions = [{ key: "cancel" }, { key: "delete" }] as const;
const initialReferences = [
  { id: "wf-1", name: "Invoice sync" },
  { id: "wf-2", name: "Daily export" },
];

/** The owner resolves references and permissions before it enables a destructive write. */
export default function UsageGuardDemo() {
  const [open, setOpen] = React.useState(false);
  const [references, setReferences] = React.useState(initialReferences);
  const [checking, setChecking] = React.useState(false);
  const [removed, setRemoved] = React.useState(false);
  return (
    <Stack gap="md" align="stretch">
      <Typography.Text role="status">
        Variable: {removed ? "Deleted locally" : "Available"}; dependencies:{" "}
        {references.length}
      </Typography.Text>
      <Stack direction="row" wrap gap="sm">
        <Button
          color="destructive"
          disabled={removed}
          variant="outlined"
          onClick={() => setOpen(true)}
        >
          Delete variable
        </Button>
        <Button variant="outlined" onClick={() => setReferences([])}>
          Unlink workflows locally
        </Button>
        <Button variant="text" onClick={() => setReferences(initialReferences)}>
          Restore sample links
        </Button>
      </Stack>
      <DestructiveConfirmationDialog
        extension="variables.remove"
        open={open}
        onOpenChange={setOpen}
        title="Delete the export token?"
        description="This permanently removes the demo variable. Linked workflows must be addressed first."
        actions={actions}
        canConfirm={!checking && references.length === 0 && !removed}
        pending={false}
        confirmLabel="Delete variable"
        usageLoading={checking}
        checkingLabel="Checking linked workflows"
        usage={{ referenceCount: references.length, references }}
        blockedLabel="Remove these links before deleting:"
        safeLabel="No workflows reference this variable."
        renderReference={(reference) => ({
          key: reference.id,
          label: reference.name,
          detail: reference.id,
        })}
        onConfirm={() => {
          setRemoved(true);
          setOpen(false);
        }}
      >
        <Button
          variant="outlined"
          size="sm"
          onClick={() => setChecking((value) => !value)}
        >
          {checking ? "Complete usage check" : "Simulate usage check"}
        </Button>
      </DestructiveConfirmationDialog>
    </Stack>
  );
}
