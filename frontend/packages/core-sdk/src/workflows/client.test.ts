import { expect, test, vi } from "vitest";
import { createWorkflowApi, type WorkflowApiTransport } from "./client";
import { createManagedResourceApi } from "../managedResources/client";
import type { WorkflowGraph } from "./types";

// Only the network boundary is faked; exercise the real clients directly.
function transport() {
  const mocks = {
    get: vi
      .fn<WorkflowApiTransport["get"]>()
      .mockRejectedValue(new Error("unexpected GET")),
    post: vi
      .fn<WorkflowApiTransport["post"]>()
      .mockRejectedValue(new Error("unexpected POST")),
    put: vi
      .fn<WorkflowApiTransport["put"]>()
      .mockRejectedValue(new Error("unexpected PUT")),
    delete: vi
      .fn<WorkflowApiTransport["delete"]>()
      .mockRejectedValue(new Error("unexpected DELETE")),
  };
  // Vitest erases generic return parameters; restore the transport interface at this fake network boundary.
  return mocks as typeof mocks & WorkflowApiTransport;
}
const graph: WorkflowGraph = { schemaVersion: 1, nodes: [], edges: [] };

test("trigger activity encodes the identifier and explicit management scope", async () => {
  const http = transport();
  http.get.mockResolvedValue({ triggerPid: "id" });
  expect(
    await createWorkflowApi(http).getTriggerActivity(
      "trigger/1",
      "workspace",
      "acme/beta",
    ),
  ).toEqual({ triggerPid: "id" });
  expect(http.get.mock.calls).toEqual([
    [
      "/api/workflow-triggers/trigger%2F1/activity?scopeKind=workspace&scopeKey=acme%2Fbeta",
    ],
  ]);
});

test("draft revision and diagnostics use one update request", async () => {
  const http = transport();
  const diagnostics = {
    validation: { valid: true, issues: [] },
    executionReadiness: {
      canExecute: true,
      workflowCanExecute: true,
      evaluationAvailable: true,
      nodes: [],
    },
  };
  http.put.mockResolvedValue({
    definition: { revision: 8 },
    editorDiagnostics: diagnostics,
  });
  const body = {
    expectedRevision: 7,
    name: "Draft",
    description: "Description",
    graph,
    editorDiagnostics: true,
  };
  const response = await createWorkflowApi(http).updateWorkflow("wf-a", body);
  expect(http.put.mock.calls).toEqual([["/api/workflows/wf-a", body]]);
  expect(response.editorDiagnostics).toBe(diagnostics);
  expect(http.get).not.toHaveBeenCalled();
});

test("AbortSignal reaches Workflow and managed-resource reads", async () => {
  const http = transport();
  http.get.mockResolvedValue([]);
  const api = createWorkflowApi(http);
  const resources = createManagedResourceApi(http);
  const signal = new AbortController().signal;
  await Promise.all([
    api.getWorkflow("wf-1", signal),
    api.listWorkflowVersions("wf-1", signal),
    api.getWorkflowVersion("wf-1", 3, signal),
    api.listNodeTypes("oss", "default", "en", signal),
    api.listConfigVariables("oss", "default", signal),
    api.listWorkflows("oss", "default", signal),
    api.getWorkflowOperations("wf-1", signal),
    resources.listConnectionTypes(signal),
    resources.listConnections(
      { scopeKind: "oss", scopeKey: "default" },
      undefined,
      signal,
    ),
  ]);
  expect(http.get).toHaveBeenCalledTimes(9);
  for (const [path, options] of http.get.mock.calls) {
    expect(path).toMatch(/^\/api\//);
    expect(options?.signal).toBe(signal);
  }
});

test("readiness submits the exact graph without starting a run", async () => {
  const http = transport();
  const denied = {
    canExecute: false,
    workflowCanExecute: true,
    evaluationAvailable: true,
    nodes: [
      {
        nodeId: "http",
        canExecute: false,
        missingPermissions: ["connections.use"],
      },
    ],
  };
  http.post.mockResolvedValue(denied);
  expect(
    await createWorkflowApi(http).getWorkflowExecutionReadiness("wf-1", graph),
  ).toBe(denied);
  expect(http.post.mock.calls).toEqual([
    ["/api/workflows/wf-1/execution-readiness", { graph }],
  ]);
});

test("run-history query preserves the public cursor, status and limit", async () => {
  const http = transport();
  http.get.mockResolvedValue([]);
  const afterRunPid = "00000000-0000-4000-8000-000000000042";
  await createWorkflowApi(http).listRuns({
    scopeKind: "oss",
    scopeKey: "default",
    status: "waiting",
    afterRunPid,
    limit: 200,
  });
  expect(http.get).toHaveBeenCalledTimes(1);
  const url = new URL(http.get.mock.calls[0][0], "https://example.invalid");
  expect(url.pathname).toBe("/api/workflow-runs");
  expect(Object.fromEntries(url.searchParams)).toEqual({
    scopeKind: "oss",
    scopeKey: "default",
    status: "waiting",
    afterRunPid,
    limit: "200",
  });
});

test("workflow and run operations encode opaque IDs without changing normal IDs", async () => {
  const http = transport();
  http.get.mockResolvedValue({});
  http.post.mockResolvedValue({});
  http.put.mockResolvedValue({});
  const api = createWorkflowApi(http);
  await api.getWorkflow("team/wf?#one");
  await api.updateWorkflow("team/wf?#one", {
    expectedRevision: 1,
    name: "wf",
    graph,
  });
  await api.startTestRun("team/wf?#one");
  await api.cancelRun("run/with?chars");
  await api.getWorkflow("wf-1");
  expect(http.get.mock.calls.map((call: unknown[]) => call[0])).toEqual([
    "/api/workflows/team%2Fwf%3F%23one",
    "/api/workflows/wf-1",
  ]);
  expect(http.put.mock.calls[0]?.[0]).toBe("/api/workflows/team%2Fwf%3F%23one");
  expect(http.post.mock.calls.map((call: unknown[]) => call[0])).toEqual([
    "/api/workflows/team%2Fwf%3F%23one/test-runs",
    "/api/workflow-runs/run%2Fwith%3Fchars/cancel",
  ]);
});
