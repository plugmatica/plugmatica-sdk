import { ErrorState, Spinner, Stack, useUiI18n } from "@plugmatica/ui-kit";
import type * as React from "react";
import type { ResourceState } from "./useAsyncResource";
import { resourceErrorStatus } from "./internal/resourceErrorStatus";

/** Shared safe request feedback; raw transport/server messages are not exposed. */
export interface ResourceErrorProps {
  error: unknown;
  retry?: () => unknown | Promise<unknown>;
  title?: React.ReactNode;
  description?: React.ReactNode;
}

/** Permission/not-found-aware feedback using the platform's shared catalog. */
export function ResourceError({
  error,
  retry,
  title,
  description,
}: ResourceErrorProps) {
  const { t } = useUiI18n();
  const status = resourceErrorStatus(error);
  return (
    <ErrorState
      role="alert"
      title={
        title ??
        (status === 403
          ? t("states.forbiddenFeature")
          : status === 404
            ? t("states.recordNotFound")
            : t("states.requestFailed"))
      }
      description={description ?? t("states.errorHelp")}
      actions={
        retry ? [{ key: "retry", label: t("actions.retry") }] : undefined
      }
      onAction={retry ? () => retry() : undefined}
    />
  );
}

/** Accessible shared loading presentation; no new styling or design tokens. */
export function ResourceLoading() {
  const { t } = useUiI18n();
  return (
    <Stack align="center">
      <Spinner size="lg" aria-label={t("states.loadingInformation")} />
    </Stack>
  );
}

/** Props for non-table resource content. DataTable should use useResourceTable. */
export interface ResourceBoundaryProps<T> {
  resource: Pick<ResourceState<T>, "value" | "loading" | "error" | "refresh">;
  children(value: T): React.ReactNode;
  empty?: React.ReactNode;
  loading?: React.ReactNode;
}

/** Preserve existing content during refresh, and keep refresh failures visible. */
export function ResourceBoundary<T>({
  resource,
  children,
  empty = null,
  loading,
}: ResourceBoundaryProps<T>) {
  if (resource.value === null && resource.loading)
    return loading ?? <ResourceLoading />;
  return (
    <>
      {resource.error ? (
        <ResourceError error={resource.error} retry={resource.refresh} />
      ) : null}
      {resource.value !== null
        ? children(resource.value)
        : resource.error
          ? null
          : empty}
    </>
  );
}
