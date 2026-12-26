import * as React from "react";
import { ResourceBoundary, useAsyncResource } from "@plugmatica/blocks";
import { Button, Card, Stack, Typography } from "@plugmatica/ui-kit";

type Summary = { activeCustomers: number; updatedAt: string };

export default function ResourceLifecycleDemo() {
  const [shouldFail, setShouldFail] = React.useState(false);
  const load = React.useCallback(
    async (signal: AbortSignal): Promise<Summary> => {
      await new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(resolve, 450);
        signal.addEventListener(
          "abort",
          () => {
            window.clearTimeout(timer);
            reject(new DOMException("Aborted", "AbortError"));
          },
          { once: true },
        );
      });
      if (shouldFail) throw new Error("Private simulated backend response");
      return {
        activeCustomers: 24,
        updatedAt: new Date().toLocaleTimeString(),
      };
    },
    [shouldFail],
  );
  const resource = useAsyncResource(load, { keepPreviousData: true });

  return (
    <Stack gap="md">
      <Stack direction="row" gap="sm" wrap>
        <Button
          size="sm"
          variant="outlined"
          onClick={() => void resource.refresh()}
        >
          Refresh
        </Button>
        <Button
          size="sm"
          variant="outlined"
          onClick={() => setShouldFail((value) => !value)}
        >
          {shouldFail ? "Make next request succeed" : "Make next request fail"}
        </Button>
      </Stack>
      <ResourceBoundary
        resource={resource}
        empty={<Typography.Text>No summary.</Typography.Text>}
      >
        {(summary) => (
          <Card title="Workspace summary">
            <Stack gap="xs">
              <Typography.Text>
                Active customers: {summary.activeCustomers}
              </Typography.Text>
              <Typography.Text color="muted">
                Updated: {summary.updatedAt}
              </Typography.Text>
            </Stack>
          </Card>
        )}
      </ResourceBoundary>
    </Stack>
  );
}
