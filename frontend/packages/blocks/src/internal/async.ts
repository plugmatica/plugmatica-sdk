/** Keep HTTP status information even when a transport rejects with a plain object. */
export function toError(reason: unknown): Error {
  if (reason instanceof Error) return reason;
  const detail = reason as { message?: unknown; status?: unknown } | null;
  const error = new Error(
    typeof detail?.message === "string" ? detail.message : String(reason),
    { cause: reason },
  );
  if (typeof detail?.status === "number") {
    Object.defineProperty(error, "status", { value: detail.status });
  }
  return error;
}

export type RequestResult<T> =
  | { status: "success"; value: T }
  | { status: "error"; error: Error }
  | { status: "cancelled" };

/**
 * Latest-request-wins execution, independent of React. A transport may ignore
 * AbortSignal; the generation check still prevents stale state commits.
 */
export class LatestRequest {
  private generation = 0;
  private controller: AbortController | null = null;

  cancel(): void {
    this.generation += 1;
    this.controller?.abort();
    this.controller = null;
  }

  async run<T>(
    load: (signal: AbortSignal) => T | Promise<T>,
    commit: (
      result: Exclude<RequestResult<T>, { status: "cancelled" }>,
    ) => void,
  ): Promise<RequestResult<T>> {
    this.cancel();
    const generation = this.generation;
    const controller = new AbortController();
    this.controller = controller;
    const current = () =>
      generation === this.generation && !controller.signal.aborted;

    // StrictMode can clean up its probe before a read-only POST hits the wire.
    await Promise.resolve();
    if (!current()) return { status: "cancelled" };

    let result: Exclude<RequestResult<T>, { status: "cancelled" }>;
    try {
      result = { status: "success", value: await load(controller.signal) };
    } catch (reason) {
      result = { status: "error", error: toError(reason) };
    }
    if (!current()) return { status: "cancelled" };
    this.controller = null;
    commit(result);
    return result;
  }
}

/** An action result distinguishes failure from a refused duplicate invocation. */
export type ActionResult<T> =
  | { status: "success"; value: T }
  | { status: "error"; error: Error }
  | { status: "busy" };

/** Mutations are never silently cancelled: cancellation cannot undo a write. */
export class SingleFlight {
  pending = false;

  async run<T>(action: () => T | Promise<T>): Promise<ActionResult<T>> {
    if (this.pending) return { status: "busy" };
    this.pending = true;
    try {
      return { status: "success", value: await action() };
    } catch (reason) {
      return { status: "error", error: toError(reason) };
    } finally {
      this.pending = false;
    }
  }
}
