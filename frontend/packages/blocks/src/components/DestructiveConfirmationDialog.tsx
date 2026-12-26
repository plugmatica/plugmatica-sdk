import * as React from "react";
import {
  Dialog,
  ErrorState,
  Spinner,
  Stack,
  Typography,
  useUiI18n,
  type DialogActionDefinition,
  type DialogSize,
  type ButtonVariant,
  type SemanticExtensionProps,
} from "@plugmatica/ui-kit";

import { ResourceError } from "../ResourceFeedback";
import { destructiveConfirmDisabled } from "./destructiveConfirmPolicy";

type ReferenceDisplay = {
  key: React.Key;
  label: React.ReactNode;
  detail?: React.ReactNode;
};
type UsageReport<T> = { referenceCount: number; references: readonly T[] };
type ActionIdentity = Pick<
  DialogActionDefinition,
  "key" | "label" | "extension"
>;

/** Dialog-level deletion composition; callers retain authorization, usage reads and mutations. */
export interface DestructiveConfirmationDialogProps<
  T,
> extends SemanticExtensionProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  title: React.ReactNode;
  description?: React.ReactNode;
  closeButtonLabel?: string;
  size?: DialogSize;
  cancelVariant?: ButtonVariant;
  /** Static owner action identities, preserved for plugin extension compilation. */
  actions: readonly [ActionIdentity, ActionIdentity];
  canConfirm: boolean;
  pending: boolean;
  confirmLabel: React.ReactNode;
  pendingLabel?: React.ReactNode;
  onConfirm(): unknown | Promise<unknown>;
  usage?: UsageReport<T> | null;
  usageLoading?: boolean;
  checkingLabel?: React.ReactNode;
  safeLabel?: React.ReactNode;
  blockedLabel?: React.ReactNode;
  renderReference?: (reference: T) => ReferenceDisplay;
  error?: string | null;
  errorTitle?: React.ReactNode;
  children?: React.ReactNode;
}

/** UI Kit Dialog retains async locking, ordered action regions and dismissal semantics. */
export function DestructiveConfirmationDialog<T>({
  open,
  onOpenChange,
  title,
  description,
  closeButtonLabel,
  size,
  cancelVariant,
  actions,
  canConfirm,
  pending,
  confirmLabel,
  pendingLabel,
  onConfirm,
  usage,
  usageLoading,
  checkingLabel,
  safeLabel,
  blockedLabel,
  renderReference,
  error,
  errorTitle,
  children,
  ...semantic
}: DestructiveConfirmationDialogProps<T>) {
  const [cancel, confirm] = actions;
  const { t } = useUiI18n();
  const [failure, setFailure] = React.useState<Error | null>(null);
  // Never carry a previous rejected mutation into the next dialog opening.
  React.useEffect(() => {
    if (!open) setFailure(null);
  }, [open]);
  const hasBody = Boolean(
    children || usageLoading || usage || error || failure,
  );
  return (
    <Dialog
      {...semantic}
      open={open}
      onOpenChange={(next) => {
        if (!next) setFailure(null);
        onOpenChange(next);
      }}
      size={size}
      title={title}
      description={description}
      closeButtonLabel={closeButtonLabel}
      busy={pending}
      actions={[
        {
          ...cancel,
          variant: cancelVariant ?? "outlined",
          disabled: pending,
          dismiss: false,
        },
        {
          ...confirm,
          label: pending ? (pendingLabel ?? confirmLabel) : confirmLabel,
          color: "destructive",
          disabled: destructiveConfirmDisabled(
            canConfirm,
            pending,
            Boolean(usageLoading),
          ),
          loading: pending,
          dismiss: false,
        },
      ]}
      onAction={({ key }) => {
        if (key === cancel.key) return onOpenChange(false);
        if (key === confirm.key) {
          setFailure(null);
          return onConfirm();
        }
      }}
      onActionError={(actionError, action) => {
        if (action.key === confirm.key) setFailure(actionError);
      }}
    >
      {hasBody ? (
        <Stack gap="sm" align="stretch">
          {children}
          {usageLoading ? (
            <Stack direction="row" gap="sm" align="center">
              <Spinner size="sm" aria-label={t("states.loadingInformation")} />
              {checkingLabel ? (
                <Typography.Text>{checkingLabel}</Typography.Text>
              ) : null}
            </Stack>
          ) : null}
          {usage?.referenceCount === 0 && safeLabel ? (
            <Typography.Text>{safeLabel}</Typography.Text>
          ) : null}
          {usage && usage.referenceCount > 0 ? (
            <Stack gap="xs" align="stretch">
              {blockedLabel ? (
                <Typography.Text>{blockedLabel}</Typography.Text>
              ) : null}
              {renderReference
                ? usage.references.slice(0, 8).map((reference) => {
                    const item = renderReference(reference);
                    return (
                      <Stack
                        key={item.key}
                        direction="row"
                        justify="between"
                        align="center"
                        gap="sm"
                      >
                        <Typography.Text>{item.label}</Typography.Text>
                        {item.detail ? (
                          <Typography.Text color="muted">
                            {item.detail}
                          </Typography.Text>
                        ) : null}
                      </Stack>
                    );
                  })
                : null}
            </Stack>
          ) : null}
          {error ? (
            <ErrorState title={errorTitle} description={error} role="alert" />
          ) : null}
          {failure ? <ResourceError error={failure} /> : null}
        </Stack>
      ) : null}
    </Dialog>
  );
}
