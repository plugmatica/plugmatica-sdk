import * as React from "react";
import {
  DataTable,
  EmptyState,
  Stack,
  type DataTableProps,
  type EmptyStateProps,
} from "@plugmatica/ui-kit";
import { ResourceError } from "../ResourceFeedback";
import { showBackgroundCollectionError } from "../internal/resourceErrorStatus";

/** Props-first table composition. Columns, filters and actions stay UI-kit APIs. */
export interface CollectionBlockProps<TRow> extends Omit<
  DataTableProps<TRow>,
  "getRowId"
> {
  /** Required: stable domain identity, never the visible row index. */
  getRowId: NonNullable<DataTableProps<TRow>["getRowId"]>;
  /** First-use/no-data feedback. DataTable still owns its filtered no-results state. */
  empty?: Omit<EmptyStateProps, "children">;
}

/**
 * DataTable plus safe request feedback and a props-driven empty state.
 * Bind resources with useResourceTable; transport and pagination policy remain local.
 * Its extension identity is the underlying standard table, not a new surface type.
 */
export function CollectionBlock<TRow>({
  empty,
  emptyState,
  error,
  errorState,
  onRefresh,
  data,
  ...table
}: CollectionBlockProps<TRow>) {
  const backgroundFailure = showBackgroundCollectionError(error, data.length);

  const feedback: React.ReactNode = error
    ? typeof errorState === "function"
      ? errorState(error)
      : (errorState ?? <ResourceError error={error} retry={onRefresh} />)
    : undefined;

  return (
    <Stack gap="md">
      {backgroundFailure ? feedback : null}

      <DataTable<TRow>
        {...table}
        onRefresh={onRefresh}
        data={data}
        error={backgroundFailure ? undefined : error}
        errorState={feedback}
        emptyState={
          emptyState ?? (empty ? <EmptyState {...empty} /> : undefined)
        }
      />
    </Stack>
  );
}
