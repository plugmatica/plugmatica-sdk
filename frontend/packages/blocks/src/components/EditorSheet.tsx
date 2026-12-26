import * as React from "react";
import type { FieldValues } from "react-hook-form";
import {
  Button,
  Dialog,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  useUiI18n,
  type SheetSize,
} from "@plugmatica/ui-kit";
import { FormBlock, type FormBlockProps } from "./FormBlock";
import { useOverlayFocus } from "../internal/useOverlayFocus";

/** Right-hand record authoring. Its extension identity is the underlying Form. */
export interface EditorSheetProps<TValues extends FieldValues> extends Omit<
  FormBlockProps<TValues>,
  "title" | "presentation"
> {
  open: boolean;
  onOpenChange(open: boolean): void;
  title: React.ReactNode;
  description?: React.ReactNode;
  size?: SheetSize;
  /** Defaults to RHF isDirty. Set false only when discarding edits is intentional. */
  dirty?: boolean;
  /** This form action requests guarded dismissal rather than invoking onAction. */
  dismissActionKey?: string;
  /** Copy only: the safe dirty-close behaviour is enabled by default. */
  discard?: {
    title?: React.ReactNode;
    description?: React.ReactNode;
    confirmLabel?: React.ReactNode;
    cancelLabel?: React.ReactNode;
  };
  returnFocusRef?: React.RefObject<HTMLElement | null>;
}

/**
 * Sheet + FormBlock. Outside clicks never silently discard input. Escape/close
 * request confirmation for dirty forms and are refused while saving.
 * Programmatic parent closure (for example after save) remains parent-owned.
 */
export function EditorSheet<TValues extends FieldValues>({
  open,
  onOpenChange,
  title,
  description,
  size = "md",
  dirty,
  discard,
  returnFocusRef,
  dismissActionKey = "cancel",
  ...formProps
}: EditorSheetProps<TValues>) {
  const { t } = useUiI18n();
  const [discardOpen, setDiscardOpen] = React.useState(false);
  const focus = useOverlayFocus(open, returnFocusRef);
  const discardFocus = useOverlayFocus(open && discardOpen);
  // A previous closed session may still have a promise in flight. Track the
  // active submission by its session rather than a cross-session boolean.
  const submitting = React.useRef<symbol | null>(null);
  // Async validation or extension hooks may complete after the parent closes the
  // sheet. A stale form session must not start a new write into that old record.
  const session = React.useMemo(() => Symbol("editor"), [open]);
  const activeSession = React.useRef<symbol | null>(null);
  React.useLayoutEffect(() => {
    activeSession.current = open ? session : null;
    return () => {
      activeSession.current = null;
    };
  }, [open, session]);
  const keepEditing = React.useRef<HTMLButtonElement>(null);
  const busy = Boolean(
    formProps.pending ||
    formProps.form.formState.isSubmitting ||
    submitting.current === session,
  );
  const isDirty = dirty ?? formProps.form.formState.isDirty;
  React.useEffect(() => {
    if (!open) setDiscardOpen(false);
  }, [open]);
  const requestClose = () => {
    if (busy || submitting.current === session) return;
    if (isDirty) setDiscardOpen(true);
    else onOpenChange(false);
  };
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) requestClose();
      }}
    >
      <SheetContent
        side="right"
        size={size}
        closeButton={!busy}
        aria-busy={busy || undefined}
        {...(!description ? { "aria-describedby": undefined } : {})}
        onOpenAutoFocus={focus.onOpenAutoFocus}
        onCloseAutoFocus={focus.onCloseAutoFocus}
        onEscapeKeyDown={(event) => {
          if (busy || submitting.current === session || discardOpen)
            event.preventDefault();
        }}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          {description ? (
            <SheetDescription>{description}</SheetDescription>
          ) : null}
        </SheetHeader>
        <FormBlock<TValues>
          {...formProps}
          presentation="sheet"
          onSubmit={async (values, event) => {
            if (activeSession.current !== session) {
              const error = new Error("This editor session is no longer open.");
              error.name = "AbortError";
              throw error;
            }
            if (submitting.current === session) return;
            submitting.current = session;
            try {
              return await formProps.onSubmit(values, event);
            } finally {
              // A stale completion must never clear the lock of a reopened editor.
              if (submitting.current === session) submitting.current = null;
            }
          }}
          onAction={(action, payload) =>
            action.key === dismissActionKey
              ? requestClose()
              : formProps.onAction?.(action, payload)
          }
        />
        <Dialog
          open={open && discardOpen}
          onOpenChange={(next) => {
            if (!busy && submitting.current !== session) setDiscardOpen(next);
          }}
          title={discard?.title ?? t("form.discardTitle")}
          description={discard?.description ?? t("form.unsavedChanges")}
          onOpenAutoFocus={(event) => {
            discardFocus.onOpenAutoFocus();
            event.preventDefault();
            keepEditing.current?.focus();
          }}
          onCloseAutoFocus={discardFocus.onCloseAutoFocus}
          onEscapeKeyDown={(event) => {
            if (busy || submitting.current === session) event.preventDefault();
          }}
          closeButton={!busy}
          onInteractOutside={(event) => event.preventDefault()}
          footer={
            <>
              <Button
                ref={keepEditing}
                variant="outlined"
                disabled={busy}
                onClick={() => setDiscardOpen(false)}
              >
                {discard?.cancelLabel ?? t("form.keepEditing")}
              </Button>
              <Button
                color="destructive"
                disabled={busy}
                onClick={() => {
                  if (busy || submitting.current === session) return;
                  setDiscardOpen(false);
                  onOpenChange(false);
                }}
              >
                {discard?.confirmLabel ?? t("form.discardChanges")}
              </Button>
            </>
          }
        />
      </SheetContent>
    </Sheet>
  );
}
