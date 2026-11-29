import { Button } from "@plugmatica/ui-kit";

const actions = { refresh: () => undefined };

export function WrappedPage() {
  return (
    <Button extension="wrapped-refresh" action={actions.refresh}>
      Refresh
    </Button>
  );
}
