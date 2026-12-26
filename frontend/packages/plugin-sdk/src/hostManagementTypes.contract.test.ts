import { expect, test } from "vitest";
import {
  createManagedResourceApi,
  createWorkflowApi,
} from "@plugmatica/core-sdk";
import type {
  ConnectionProfileUpsert,
  CreateWorkflowInput,
  WorkflowAuthoringSnapshot,
  WorkflowRunListQuery,
  WorkflowRunSummary,
} from "@plugmatica/core-sdk";
import type {
  PluginManagedResourceApi,
  PluginWorkflowManagementApi,
} from "./types";

type Assert<Condition extends true> = Condition;
type Equal<Left, Right> =
  (<T>() => T extends Left ? 1 : 2) extends <T>() => T extends Right ? 1 : 2
    ? true
    : false;

// Contract-level assertions: changes to canonical signatures must not silently
// re-introduce scope arguments or change the browser-facing host capability.
type _WorkflowCreation = Assert<
  Equal<
    Parameters<PluginWorkflowManagementApi["createWorkflow"]>,
    [input: Omit<CreateWorkflowInput, "scopeKind" | "scopeKey">]
  >
>;
type _WorkflowCreationResult = Assert<
  Equal<
    ReturnType<PluginWorkflowManagementApi["createWorkflow"]>,
    Promise<WorkflowAuthoringSnapshot>
  >
>;
type _TemplateVersion = Assert<
  Equal<
    Parameters<PluginWorkflowManagementApi["getTemplateVersion"]>,
    [pid: string, version: number]
  >
>;
type _OptionalRuns = Assert<
  Equal<
    Parameters<PluginWorkflowManagementApi["listRuns"]>,
    [query?: Omit<WorkflowRunListQuery, "scopeKind" | "scopeKey">]
  >
>;
type _RunsResult = Assert<
  Equal<
    ReturnType<PluginWorkflowManagementApi["listRuns"]>,
    Promise<WorkflowRunSummary[]>
  >
>;
type _ConnectionSelection = Assert<
  Equal<
    Parameters<PluginManagedResourceApi["listConnections"]>,
    [compatibleType?: string, signal?: AbortSignal]
  >
>;
type _ResourceUpsert = Assert<
  Equal<
    Parameters<PluginManagedResourceApi["upsertConnection"]>,
    [input: Omit<ConnectionProfileUpsert, "scopeKind" | "scopeKey">]
  >
>;
type _NoRawTriggerNames = Assert<
  Equal<
    Extract<
      keyof PluginWorkflowManagementApi,
      | "listTriggerRegistrations"
      | "setTriggerOperationalEnabled"
      | "listScheduleRegistrations"
      | "setScheduleOperationalEnabled"
      | "listWebhookRegistrations"
      | "setWebhookOperationalEnabled"
    >,
    never
  >
>;

const transport = {
  get: async <T>() => undefined as T,
  post: async <T>() => undefined as T,
  put: async <T>() => undefined as T,
  delete: async <T>() => undefined as T,
};

test("Workflow Core SDK retains the host capability's 68 method inventory", () => {
  const methods = Object.keys(createWorkflowApi(transport));
  expect(methods).toHaveLength(68);
  expect(methods).toContain("listTriggerRegistrations");
  expect(methods).toContain("setTriggerOperationalEnabled");
  expect(methods).toContain("getTemplateVersion");
});

test("managed-resource Core SDK retains the 21 host capability methods", () => {
  const methods = Object.keys(createManagedResourceApi(transport));
  expect(methods).toHaveLength(21);
  expect(methods).toContain("listConnections");
  expect(methods).toContain("upsertConnection");
  expect(methods).toContain("startConnectionOAuth");
});
