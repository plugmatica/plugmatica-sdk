import * as React from "react";
import { ResourceError, useAsyncAction } from "@plugmatica/blocks";
import { Button, Stack, Typography } from "@plugmatica/ui-kit";

export default function AsyncActionDemo() {
  const [count, setCount] = React.useState(0);
  const [fail, setFail] = React.useState(false);
  const action = useAsyncAction(async () => {
    await new Promise((resolve) => window.setTimeout(resolve, 500));
    if (fail) throw new Error("Private simulated backend response");
    setCount((value) => value + 1);
  });

  return (
    <Stack gap="md">
      <Stack direction="row" gap="sm" wrap>
        <Button
          loading={action.pending}
          disabled={action.pending}
          onClick={() => void action.run()}
        >
          Run action
        </Button>
        <Button
          variant="outlined"
          disabled={action.pending}
          onClick={() => setFail((value) => !value)}
        >
          {fail ? "Make next action succeed" : "Make next action fail"}
        </Button>
      </Stack>
      <Typography.Text>Successful runs: {count}</Typography.Text>
      {action.error ? <ResourceError error={action.error} /> : null}
    </Stack>
  );
}
