import assert from "node:assert/strict";
import { test } from "vitest";
import { LatestRequest, SingleFlight, toError } from "../src/internal/async";
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
test("latest read wins even when transport ignores cancellation", async () => {
  const runner = new LatestRequest();
  const first = deferred<number>();
  const seen: unknown[] = [];
  let signal!: AbortSignal;
  const old = runner.run(
    (s) => {
      signal = s;
      return first.promise;
    },
    (value) => seen.push(value),
  );
  await Promise.resolve();
  const current = runner.run(
    () => 2,
    (value) => seen.push(value),
  );
  assert.equal(signal.aborted, true);
  assert.deepEqual(await current, { status: "success", value: 2 });
  first.resolve(1);
  assert.deepEqual(await old, { status: "cancelled" });
  assert.deepEqual(seen, [{ status: "success", value: 2 }]);
});
test("a stale rejection cannot replace a successful current read", async () => {
  const runner = new LatestRequest();
  const first = deferred<number>();
  const seen: unknown[] = [];
  const old = runner.run(
    () => first.promise,
    (value) => seen.push(value),
  );
  await Promise.resolve();
  await runner.run(
    () => 2,
    (value) => seen.push(value),
  );
  first.reject(new Error("old"));
  assert.equal((await old).status, "cancelled");
  assert.deepEqual(seen, [{ status: "success", value: 2 }]);
});
test("cleanup before the microtask prevents StrictMode probe transport", async () => {
  const runner = new LatestRequest();
  let called = 0;
  const probe = runner.run(
    () => ++called,
    () => assert.fail("cancelled commit"),
  );
  runner.cancel();
  assert.equal((await probe).status, "cancelled");
  assert.equal(called, 0);
});
test("cleanup during an active read prevents commits", async () => {
  const runner = new LatestRequest();
  const work = deferred<number>();
  const result = runner.run(
    () => work.promise,
    () => assert.fail("unmounted commit"),
  );
  await Promise.resolve();
  runner.cancel();
  work.resolve(5);
  assert.equal((await result).status, "cancelled");
});
test("synchronous loader exceptions preserve status and never reject safe execution", async () => {
  const result = await new LatestRequest().run(
    () => {
      throw { status: 403, message: "Denied" };
    },
    () => {},
  );
  assert.equal(result.status, "error");
  if (result.status === "error") {
    assert.equal(result.error.message, "Denied");
    assert.equal((result.error as Error & { status: number }).status, 403);
  }
});
test("single-flight blocks immediate double-submit before any render", async () => {
  const action = new SingleFlight();
  const work = deferred<number>();
  let calls = 0;
  const first = action.run(() => {
    calls++;
    return work.promise;
  });
  assert.equal(action.pending, true);
  assert.deepEqual(await action.run(() => ++calls), { status: "busy" });
  work.resolve(42);
  assert.deepEqual(await first, { status: "success", value: 42 });
  assert.equal(action.pending, false);
  assert.equal(calls, 1);
});
test("failed mutation releases the lock for an explicit retry", async () => {
  const action = new SingleFlight();
  assert.equal(
    (
      await action.run(() => {
        throw "failed";
      })
    ).status,
    "error",
  );
  assert.equal(action.pending, false);
  assert.deepEqual(await action.run(() => "saved"), {
    status: "success",
    value: "saved",
  });
});
test("toError keeps real errors and HTTP status-bearing rejection objects", () => {
  const original = new Error("original");
  assert.equal(toError(original), original);
  assert.equal(toError(null).message, "null");
  assert.equal(
    (toError({ status: 404 }) as Error & { status: number }).status,
    404,
  );
});
