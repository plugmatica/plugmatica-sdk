import * as React from "react";
import {
  Button,
  Dialog,
  useUiI18n,
  type SemanticExtensionProps,
  type ButtonColor,
} from "@plugmatica/ui-kit";
import { useAsyncAction } from "../useAsyncAction";
import { ResourceError } from "../ResourceFeedback";
import { useOverlayFocus } from "../internal/useOverlayFocus";

/** Controlled confirmation. `extension` identifies the confirm action itself. */
export interface ConfirmDialogProps extends SemanticExtensionProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  title: React.ReactNode;
  /** State the affected record and consequences in the owning plugin's wording. */
  description: React.ReactNode;
  confirmLabel: React.ReactNode;
  cancelLabel?: React.ReactNode;
  color?: ButtonColor;
  disabled?: boolean;
  /** Change when retargeting an already-open confirmation to a different record. */
  requestKey?: string | number;
  /** Reject on failure. Success closes; failure stays open with safe feedback. */
  onConfirm(): unknown | Promise<unknown>;
  /** Connected return-focus target; if removed, fall back to the original opener. */
  returnFocusRef?: React.RefObject<HTMLElement | null>;
}

/** Dialog + guarded async confirm/cancel actions. Destructive color is explicit. */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel,
  color = "primary",
  disabled = false,
  onConfirm,
  returnFocusRef,
  requestKey,
  ...semantic
}: ConfirmDialogProps) {
  const { t } = useUiI18n();
  const action = useAsyncAction(onConfirm);
  const focus = useOverlayFocus(open, returnFocusRef);
  const cancel = React.useRef<HTMLButtonElement>(null);
  const [failure, setFailure] = React.useState<Error | null>(null);
  const session = React.useMemo(
    () => Symbol("confirmation"),
    [open, requestKey],
  );
  const activeSession = React.useRef(session);
  React.useLayoutEffect(() => {
    activeSession.current = session;
    setFailure(null);
  }, [session]);
  const mounted = React.useRef(false);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  React.useEffect(() => {
    if (!open) action.reset();
  }, [open, action.reset]);
  const dismiss = () => {
    if (!action.isPending()) onOpenChange(false);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) dismiss();
      }}
      title={title}
      description={description}
      closeButton={!action.pending}
      aria-busy={action.pending || undefined}
      onOpenAutoFocus={(event) => {
        focus.onOpenAutoFocus();
        // Enter must not accidentally confirm a destructive operation on open.
        event.preventDefault();
        cancel.current?.focus();
      }}
      onCloseAutoFocus={focus.onCloseAutoFocus}
      onEscapeKeyDown={(event) => {
        if (action.isPending()) event.preventDefault();
      }}
      onInteractOutside={(event) => event.preventDefault()}
      footer={
        <>
          <Button
            ref={cancel}
            variant="outlined"
            disabled={action.pending}
            onClick={dismiss}
          >
            {cancelLabel ?? t("actions.cancel")}
          </Button>
          <Button
            {...semantic}
            color={color}
            loading={action.pending}
            disabled={disabled || action.pending}
            action={async () => {
              if (
                disabled ||
                !mounted.current ||
                activeSession.current !== session
              )
                return;
              setFailure(null);
              const result = await action.run();
              if (!mounted.current || activeSession.current !== session) return;
              if (result.status === "error") throw result.error;
              if (result.status === "success") onOpenChange(false);
            }}
            onActionError={(error) => {
              if (mounted.current && activeSession.current === session)
                setFailure(error);
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {failure ? <ResourceError error={failure} /> : null}
    </Dialog>
  );
}
