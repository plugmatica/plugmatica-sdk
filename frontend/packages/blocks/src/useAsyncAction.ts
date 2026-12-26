import * as React from "react";
import { SingleFlight, type ActionResult } from "./internal/async";

/** Non-throwing outcome; inspect status before closing forms or refreshing. */
export type AsyncActionResult<T> = ActionResult<T>;

/** State and execution for one logical mutation. */
export interface AsyncAction<TArgs extends unknown[], TResult> {
  pending: boolean;
  error: Error | null;
  run(...args: TArgs): Promise<AsyncActionResult<TResult>>;
  /** Synchronous guard, including before React commits a pending render. */
  isPending(): boolean;
  /** Clears an old error; does nothing while the write is running. */
  reset(): void;
}

/**
 * Single-flight mutation state without endpoint, cache, toast, or form policy.
 * All rejection paths are captured, including synchronous exceptions. Writes
 * are not aborted on unmount; only subsequent React state updates are skipped.
 */
export function useAsyncAction<TArgs extends unknown[], TResult>(
  action: (...args: TArgs) => TResult | Promise<TResult>,
): AsyncAction<TArgs, TResult> {
  const [flight] = React.useState(() => new SingleFlight());
  const mounted = React.useRef(false);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<Error | null>(null);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const run = React.useCallback(
    async (...args: TArgs): Promise<ActionResult<TResult>> => {
      if (flight.pending) return { status: "busy" };
      if (mounted.current) {
        setPending(true);
        setError(null);
      }
      const result = await flight.run(() => action(...args));
      if (mounted.current) {
        setPending(false);
        setError(result.status === "error" ? result.error : null);
      }
      return result;
    },
    [action, flight],
  );
  const reset = React.useCallback(() => {
    if (!flight.pending && mounted.current) setError(null);
  }, [flight]);
  const isPending = React.useCallback(() => flight.pending, [flight]);
  return { pending, error, run, isPending, reset };
}
