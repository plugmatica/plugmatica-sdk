import type { DataTableProps } from "@plugmatica/ui-kit";
import * as React from "react";
import { ResourceError } from "./ResourceFeedback";
import type { ResourceState } from "./useAsyncResource";

/** Only lifecycle props are owned here; table contracts/columns stay local. */
export type ResourceTableProps<TRow> = Pick<
  DataTableProps<TRow>,
  "data" | "loading" | "error" | "errorState" | "onRefresh"
>;

type TableResource<T> = Pick<
  ResourceState<T>,
  "value" | "loading" | "error"
> & {
  refresh(): unknown | Promise<unknown>;
};

/** Bind an array resource to a compiler-visible DataTable without wrapper JSX. */
export function useResourceTable<TRow>(
  resource: TableResource<TRow[]>,
): ResourceTableProps<TRow>;
/** Bind a domain response envelope while keeping its mapping in the plugin. */
export function useResourceTable<TValue, TRow>(
  resource: TableResource<TValue>,
  selectRows: (value: TValue) => TRow[],
): ResourceTableProps<TRow>;
export function useResourceTable<TValue, TRow>(
  resource: TableResource<TValue>,
  selectRows?: (value: TValue) => TRow[],
): ResourceTableProps<TRow> {
  const data = React.useMemo(
    () =>
      resource.value === null
        ? []
        : selectRows
          ? selectRows(resource.value)
          : (resource.value as TRow[]),
    [resource.value, selectRows],
  );
  return {
    data,
    loading: resource.loading,
    error: resource.error,
    errorState: resource.error ? (
      <ResourceError error={resource.error} retry={resource.refresh} />
    ) : undefined,
    onRefresh: resource.refresh,
  };
}
