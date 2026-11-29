import type { ExtensionExecutionRuntime } from "@plugmatica/plugin-sdk/host";

/**
 * Runs an operation through the host execution runtime and asserts its execution,
 * completion status, and optional result.
 *
 * @param runtime - Extension execution runtime under test.
 * @param request - Operation request, including the owner execute callback.
 * @param expected - Expected execution source, status, and/or result.
 * @returns A promise that resolves when the assertion succeeds.
 */
export async function expectOperationResult<TPayload, TResult>(
  runtime: ExtensionExecutionRuntime,
  request: Parameters<ExtensionExecutionRuntime["runOperation"]>[0] & {
    payload: TPayload;
    execute(payload: TPayload): TResult | Promise<TResult>;
  },
  expected: {
    execution?: "owner" | "replacement" | "none";
    status?: "completed" | "cancelled";
    result?: TResult;
  },
): Promise<void> {
  const result = await runtime.runOperation(request as any);
  if (expected.execution && result.execution !== expected.execution)
    throw new Error(
      `Expected execution '${expected.execution}', got '${result.execution}'.`,
    );
  if (expected.status && result.status !== expected.status)
    throw new Error(
      `Expected status '${expected.status}', got '${result.status}'.`,
    );
  if ("result" in expected && !Object.is(result.result, expected.result))
    throw new Error("Unexpected operation result.");
}

/**
 * Creates a tiny ordered call recorder for extension execution assertions.
 *
 * @returns Mutable call state plus `record` and strict ordered `expect` helpers.
 */
export function createCallLog() {
  const calls: string[] = [];
  return {
    calls,
    record: (value: string) => {
      calls.push(value);
    },
    expect: (...expected: string[]) => {
      if (JSON.stringify(calls) !== JSON.stringify(expected))
        throw new Error(
          `Expected calls ${JSON.stringify(expected)}, got ${JSON.stringify(calls)}.`,
        );
    },
  };
}
