import * as React from "react";
import { useAsyncAction, type AsyncActionResult } from "./useAsyncAction";

/** Exactly one editor mode can be active; no null/undefined sentinel protocol. */
export type CrudEditorState<TRecord> =
  { mode: "closed" } | { mode: "create" } | { mode: "edit"; record: TRecord };

/** The plugin owns authorization, validation, URLs, DTOs, and persistence. */
export interface CrudEditorOptions<TRecord, TValues, TResult> {
  create(values: TValues): TResult | Promise<TResult>;
  update?(record: TRecord, values: TValues): TResult | Promise<TResult>;
}

/** Editing controls and guarded submission, independent of form/dialog choice. */
export interface CrudEditor<TRecord, TValues, TResult> {
  state: CrudEditorState<TRecord>;
  isOpen: boolean;
  pending: boolean;
  error: Error | null;
  openCreate(): boolean;
  openEdit(record: TRecord): boolean;
  close(): boolean;
  /** A closed editor cannot perform a write. Failure leaves current values open. */
  submit(
    values: TValues,
  ): Promise<AsyncActionResult<TResult> | { status: "closed" }>;
}

/**
 * Create/edit lifecycle with single-flight saves and close-while-saving guards.
 * On success, the editor closes. Refresh/toast/reset happens in the plugin
 * after a successful result, so a failed refresh cannot turn a committed create
 * into a retryable mutation error (and accidentally create a duplicate).
 */
export function useCrudEditor<TRecord, TValues, TResult = unknown>(
  options: CrudEditorOptions<TRecord, TValues, TResult>,
): CrudEditor<TRecord, TValues, TResult> {
  const [state, setState] = React.useState<CrudEditorState<TRecord>>({
    mode: "closed",
  });
  const current = React.useRef(state);
  const mounted = React.useRef(false);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const mutation = useAsyncAction(
    async (
      selection: Exclude<CrudEditorState<TRecord>, { mode: "closed" }>,
      values: TValues,
    ) => {
      if (selection.mode === "create") return options.create(values);
      if (!options.update) throw new Error("This editor has no update handler");
      return options.update(selection.record, values);
    },
  );
  const transition = (next: CrudEditorState<TRecord>): boolean => {
    if (mutation.isPending()) return false;
    current.current = next;
    setState(next);
    mutation.reset();
    return true;
  };

  return {
    state,
    isOpen: state.mode !== "closed",
    pending: mutation.pending,
    error: mutation.error,
    openCreate: () => transition({ mode: "create" }),
    openEdit: (record) =>
      Boolean(options.update) && transition({ mode: "edit", record }),
    close: () => transition({ mode: "closed" }),
    submit: async (values) => {
      const selection = current.current;
      if (selection.mode === "closed") return { status: "closed" };
      const result = await mutation.run(selection, values);
      if (
        result.status === "success" &&
        mounted.current &&
        current.current === selection
      )
        transition({ mode: "closed" });
      return result;
    },
  };
}
