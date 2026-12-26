import type {
  WorkflowAuthoringSnapshot,
  WorkflowDefinition,
  WorkflowVersion,
  WorkflowVersionSummary,
  WorkflowVersionDependency,
  WorkflowNodeAuthoringDescriptor,
  WorkflowRunDetail,
  WorkflowRunListQuery,
  WorkflowRunSummary,
  CreateWorkflowInput,
  UpdateWorkflowInput,
  UpdateWorkflowTestDataInput,
  WorkflowGraph,
  WorkflowValidationResult,
  WorkflowExecutionReadiness,
  WorkflowWebhookCredential,
  WorkflowTriggerDiagnostics,
  WorkflowTriggerRegistration,
  WorkflowTriggerActivity,
  WorkflowScheduleRegistration,
  WorkflowWebhookRegistration,
  WorkflowPublishedContract,
  WorkflowNodePreviewRequest,
  WorkflowNodePreviewResult,
  WorkflowOperationsOverview,
  WorkflowOperationalHealth,
  WorkflowAnalytics,
  WorkflowAnalyticsPeriod,
  WorkflowConfigVariable,
  CreateWorkflowConfigVariableInput,
  UpdateWorkflowConfigVariableInput,
  WorkflowConfigVariableUsageReport,
  WorkflowConfigVariableAuditEvent,
  WorkflowCustomEventContract,
  CreateWorkflowCustomEventContractInput,
  UpdateWorkflowCustomEventContractInput,
  WorkflowCustomEventUsageReport,
  WorkflowCustomEventContractAuditEvent,
  WorkflowApprovalTask,
  WorkflowApprovalListView,
  WorkflowApprovalDecisionInput,
  WorkflowTemplate,
  WorkflowTemplateDetail,
  WorkflowTemplateVersion,
  CreateWorkflowTemplateInput,
  CreateWorkflowTemplateVersionInput,
  InstantiateWorkflowTemplateInput,
  WorkflowPortablePackage,
  ImportWorkflowPortablePackageInput,
  ImportWorkflowTemplatePackageInput,
  WorkflowSettings,
  UpdateWorkflowSettingsInput,
  WorkflowRetentionSweepResult,
} from "./types";

export interface WorkflowApiTransport {
  get<T>(path: string, options?: { signal?: AbortSignal }): Promise<T>;
  post<T>(path: string, body?: unknown): Promise<T>;
  put<T>(path: string, body?: unknown): Promise<T>;
  delete<T>(path: string): Promise<T>;
}

const qs = (query: Record<string, string | number | undefined>) => {
  const value = new URLSearchParams();
  for (const [key, item] of Object.entries(query))
    if (item !== undefined) value.set(key, String(item));
  return value.toString();
};

export function createWorkflowApi(transport: WorkflowApiTransport) {
  return {
    listWorkflows(scopeKind: string, scopeKey: string, signal?: AbortSignal) {
      return transport.get<WorkflowDefinition[]>(
        `/api/workflows?${qs({ scopeKind, scopeKey })}`,
        { signal },
      );
    },
    getWorkflow(pid: string, signal?: AbortSignal) {
      return transport.get<WorkflowAuthoringSnapshot>(
        `/api/workflows/${encodeURIComponent(pid)}`,
        { signal },
      );
    },
    getPublishedContract(pid: string) {
      return transport.get<WorkflowPublishedContract>(
        `/api/workflows/${encodeURIComponent(pid)}/published-contract`,
      );
    },
    listWorkflowVersions(pid: string, signal?: AbortSignal) {
      return transport.get<WorkflowVersionSummary[]>(
        `/api/workflows/${encodeURIComponent(pid)}/versions`,
        { signal },
      );
    },
    getWorkflowVersion(pid: string, version: number, signal?: AbortSignal) {
      return transport.get<WorkflowVersion>(
        `/api/workflows/${encodeURIComponent(pid)}/versions/${version}`,
        { signal },
      );
    },
    listWorkflowVersionDependencies(pid: string, version: number) {
      return transport.get<WorkflowVersionDependency[]>(
        `/api/workflows/${encodeURIComponent(pid)}/versions/${version}/dependencies`,
      );
    },
    createWorkflow(input: CreateWorkflowInput) {
      return transport.post<WorkflowAuthoringSnapshot>("/api/workflows", input);
    },
    exportWorkflow(pid: string) {
      return transport.get<WorkflowPortablePackage>(
        `/api/workflows/${encodeURIComponent(pid)}/export`,
      );
    },
    importWorkflow(input: ImportWorkflowPortablePackageInput) {
      return transport.post<WorkflowAuthoringSnapshot>(
        "/api/workflows/import",
        input,
      );
    },
    updateWorkflow(pid: string, input: UpdateWorkflowInput) {
      return transport.put<WorkflowAuthoringSnapshot>(
        `/api/workflows/${encodeURIComponent(pid)}`,
        input,
      );
    },
    updateWorkflowTestData(pid: string, input: UpdateWorkflowTestDataInput) {
      return transport.put<WorkflowAuthoringSnapshot>(
        `/api/workflows/${encodeURIComponent(pid)}/test-data`,
        input,
      );
    },
    validateWorkflow(pid: string, graph: WorkflowGraph) {
      return transport.post<WorkflowValidationResult>(
        `/api/workflows/${encodeURIComponent(pid)}/validate`,
        { graph },
      );
    },
    getWorkflowExecutionReadiness(pid: string, graph: WorkflowGraph) {
      return transport.post<WorkflowExecutionReadiness>(
        `/api/workflows/${encodeURIComponent(pid)}/execution-readiness`,
        { graph },
      );
    },
    previewNode(pid: string, request: WorkflowNodePreviewRequest) {
      return transport.post<WorkflowNodePreviewResult>(
        `/api/workflows/${encodeURIComponent(pid)}/preview-node`,
        request,
      );
    },
    publishWorkflow(pid: string, expectedRevision: number) {
      return transport.post<WorkflowAuthoringSnapshot>(
        `/api/workflows/${encodeURIComponent(pid)}/publish`,
        { expectedRevision },
      );
    },
    rollbackWorkflow(
      pid: string,
      targetVersion: number,
      expectedRevision: number,
    ) {
      return transport.post<WorkflowDefinition>(
        `/api/workflows/${encodeURIComponent(pid)}/rollback`,
        { targetVersion, expectedRevision },
      );
    },
    activateWorkflow(pid: string, expectedRevision: number) {
      return transport.post<WorkflowDefinition>(
        `/api/workflows/${encodeURIComponent(pid)}/activate`,
        { expectedRevision },
      );
    },
    pauseWorkflow(pid: string, expectedRevision: number) {
      return transport.post<WorkflowDefinition>(
        `/api/workflows/${encodeURIComponent(pid)}/pause`,
        {
          expectedRevision,
        },
      );
    },
    archiveWorkflow(pid: string, expectedRevision: number) {
      return transport.post<WorkflowDefinition>(
        `/api/workflows/${encodeURIComponent(pid)}/archive`,
        { expectedRevision },
      );
    },
    getTriggerDiagnostics(pid: string) {
      return transport.get<WorkflowTriggerDiagnostics[]>(
        `/api/workflows/${encodeURIComponent(pid)}/triggers`,
      );
    },
    listTriggerRegistrations(scopeKind: string, scopeKey: string) {
      return transport.get<WorkflowTriggerRegistration[]>(
        `/api/workflow-triggers?${qs({ scopeKind, scopeKey })}`,
      );
    },
    getTriggerActivity(pid: string, scopeKind: string, scopeKey: string) {
      return transport.get<WorkflowTriggerActivity>(
        `/api/workflow-triggers/${encodeURIComponent(pid)}/activity?${qs({ scopeKind, scopeKey })}`,
      );
    },
    setTriggerOperationalEnabled(
      pid: string,
      scopeKind: string,
      scopeKey: string,
      enabled: boolean,
    ) {
      return transport.put<WorkflowTriggerRegistration>(
        `/api/workflow-triggers/${encodeURIComponent(pid)}/enabled`,
        { scopeKind, scopeKey, enabled },
      );
    },
    listScheduleRegistrations(scopeKind: string, scopeKey: string) {
      return transport.get<WorkflowScheduleRegistration[]>(
        `/api/workflow-schedules?${qs({ scopeKind, scopeKey })}`,
      );
    },
    setScheduleOperationalEnabled(
      pid: string,
      scopeKind: string,
      scopeKey: string,
      enabled: boolean,
    ) {
      return transport.put<WorkflowScheduleRegistration>(
        `/api/workflow-schedules/${encodeURIComponent(pid)}/enabled`,
        { scopeKind, scopeKey, enabled },
      );
    },
    listWebhookRegistrations(scopeKind: string, scopeKey: string) {
      return transport.get<WorkflowWebhookRegistration[]>(
        `/api/workflow-webhooks?${qs({ scopeKind, scopeKey })}`,
      );
    },
    setWebhookOperationalEnabled(
      pid: string,
      scopeKind: string,
      scopeKey: string,
      enabled: boolean,
    ) {
      return transport.put<WorkflowWebhookRegistration>(
        `/api/workflow-webhooks/${encodeURIComponent(pid)}/enabled`,
        { scopeKind, scopeKey, enabled },
      );
    },
    rotateWebhookCredential(pid: string, scopeKind: string, scopeKey: string) {
      return transport.post<WorkflowWebhookCredential>(
        `/api/workflow-webhooks/${encodeURIComponent(pid)}/rotate?${qs({ scopeKind, scopeKey })}`,
      );
    },
    testWebhook(pid: string, payload: unknown = {}) {
      return transport.post<WorkflowRunSummary>(
        `/api/workflows/${encodeURIComponent(pid)}/webhook/test`,
        { payload },
      );
    },
    listNodeTypes(
      scopeKind: string,
      scopeKey: string,
      locale: string,
      signal?: AbortSignal,
    ) {
      return transport.get<WorkflowNodeAuthoringDescriptor[]>(
        `/api/workflow-node-types?${qs({ scopeKind, scopeKey, locale })}`,
        { signal },
      );
    },
    getOperationsOverview(scopeKind: string, scopeKey: string) {
      return transport.get<WorkflowOperationsOverview>(
        `/api/workflow-operations/overview?${qs({ scopeKind, scopeKey })}`,
      );
    },
    getAnalytics(
      scopeKind: string,
      scopeKey: string,
      period: WorkflowAnalyticsPeriod = "7d",
    ) {
      return transport.get<WorkflowAnalytics>(
        `/api/workflow-operations/analytics?${qs({ scopeKind, scopeKey, period })}`,
      );
    },
    getWorkflowSettings(scopeKind: string, scopeKey: string) {
      return transport.get<WorkflowSettings>(
        `/api/workflow-settings?${qs({ scopeKind, scopeKey })}`,
      );
    },
    updateWorkflowSettings(
      scopeKind: string,
      scopeKey: string,
      input: UpdateWorkflowSettingsInput,
    ) {
      return transport.put<WorkflowSettings>(
        `/api/workflow-settings?${qs({ scopeKind, scopeKey })}`,
        input,
      );
    },
    runWorkflowRetentionSweep(scopeKind: string, scopeKey: string) {
      return transport.post<WorkflowRetentionSweepResult>(
        `/api/workflow-settings/retention-sweep?${qs({ scopeKind, scopeKey })}`,
      );
    },
    listWorkflowOperations(scopeKind: string, scopeKey: string) {
      return transport.get<WorkflowOperationalHealth[]>(
        `/api/workflow-operations/workflows?${qs({ scopeKind, scopeKey })}`,
      );
    },
    getWorkflowOperations(pid: string, signal?: AbortSignal) {
      return transport.get<WorkflowOperationalHealth>(
        `/api/workflows/${encodeURIComponent(pid)}/operations`,
        { signal },
      );
    },
    listCustomEventContracts(scopeKind: string, scopeKey: string) {
      return transport.get<WorkflowCustomEventContract[]>(
        `/api/workflow-event-contracts?${qs({ scopeKind, scopeKey })}`,
      );
    },
    getCustomEventContract(pid: string, scopeKind: string, scopeKey: string) {
      return transport.get<WorkflowCustomEventContract>(
        `/api/workflow-event-contracts/${encodeURIComponent(pid)}?${qs({ scopeKind, scopeKey })}`,
      );
    },
    createCustomEventContract(input: CreateWorkflowCustomEventContractInput) {
      return transport.post<WorkflowCustomEventContract>(
        "/api/workflow-event-contracts",
        input,
      );
    },
    updateCustomEventContract(
      pid: string,
      scopeKind: string,
      scopeKey: string,
      input: UpdateWorkflowCustomEventContractInput,
    ) {
      return transport.put<WorkflowCustomEventContract>(
        `/api/workflow-event-contracts/${encodeURIComponent(pid)}?${qs({ scopeKind, scopeKey })}`,
        input,
      );
    },
    deleteCustomEventContract(
      pid: string,
      scopeKind: string,
      scopeKey: string,
      expectedRevision: number,
    ) {
      return transport.delete<{ deleted: true }>(
        `/api/workflow-event-contracts/${encodeURIComponent(pid)}?${qs({ scopeKind, scopeKey, expectedRevision })}`,
      );
    },
    getCustomEventContractUsage(
      pid: string,
      scopeKind: string,
      scopeKey: string,
    ) {
      return transport.get<WorkflowCustomEventUsageReport>(
        `/api/workflow-event-contracts/${encodeURIComponent(pid)}/usage?${qs({ scopeKind, scopeKey })}`,
      );
    },
    getCustomEventContractHistory(
      pid: string,
      scopeKind: string,
      scopeKey: string,
    ) {
      return transport.get<WorkflowCustomEventContractAuditEvent[]>(
        `/api/workflow-event-contracts/${encodeURIComponent(pid)}/history?${qs({ scopeKind, scopeKey })}`,
      );
    },
    listTemplates(scopeKind: string, scopeKey: string) {
      return transport.get<WorkflowTemplate[]>(
        `/api/workflow-templates?${qs({ scopeKind, scopeKey })}`,
      );
    },
    getTemplate(pid: string, scopeKind: string, scopeKey: string) {
      return transport.get<WorkflowTemplateDetail>(
        `/api/workflow-templates/${encodeURIComponent(pid)}?${qs({ scopeKind, scopeKey })}`,
      );
    },
    getTemplateVersion(
      pid: string,
      version: number,
      scopeKind: string,
      scopeKey: string,
    ) {
      return transport.get<WorkflowTemplateVersion>(
        `/api/workflow-templates/${encodeURIComponent(pid)}/versions/${version}?${qs({ scopeKind, scopeKey })}`,
      );
    },
    createTemplate(input: CreateWorkflowTemplateInput) {
      return transport.post<WorkflowTemplateDetail>(
        "/api/workflow-templates",
        input,
      );
    },
    createTemplateVersion(
      pid: string,
      scopeKind: string,
      scopeKey: string,
      input: CreateWorkflowTemplateVersionInput,
    ) {
      return transport.post<WorkflowTemplateDetail>(
        `/api/workflow-templates/${encodeURIComponent(pid)}/versions?${qs({ scopeKind, scopeKey })}`,
        input,
      );
    },
    instantiateTemplate(pid: string, input: InstantiateWorkflowTemplateInput) {
      return transport.post<WorkflowAuthoringSnapshot>(
        `/api/workflow-templates/${encodeURIComponent(pid)}/instantiate`,
        input,
      );
    },
    exportTemplate(
      pid: string,
      version: number,
      scopeKind: string,
      scopeKey: string,
    ) {
      return transport.get<WorkflowPortablePackage>(
        `/api/workflow-templates/${encodeURIComponent(pid)}/versions/${version}/export?${qs({ scopeKind, scopeKey })}`,
      );
    },
    importTemplate(input: ImportWorkflowTemplatePackageInput) {
      return transport.post<WorkflowTemplateDetail>(
        "/api/workflow-templates/import",
        input,
      );
    },
    listApprovalTasks(
      scopeKind: string,
      scopeKey: string,
      view: WorkflowApprovalListView = "all",
      status?: string,
    ) {
      return transport.get<WorkflowApprovalTask[]>(
        `/api/workflow-approvals?${qs({ scopeKind, scopeKey, view, status })}`,
      );
    },
    getApprovalTask(pid: string, scopeKind: string, scopeKey: string) {
      return transport.get<WorkflowApprovalTask>(
        `/api/workflow-approvals/${encodeURIComponent(pid)}?${qs({ scopeKind, scopeKey })}`,
      );
    },
    decideApprovalTask(
      pid: string,
      scopeKind: string,
      scopeKey: string,
      input: WorkflowApprovalDecisionInput,
    ) {
      return transport.post<WorkflowApprovalTask>(
        `/api/workflow-approvals/${encodeURIComponent(pid)}/decision?${qs({ scopeKind, scopeKey })}`,
        input,
      );
    },
    listConfigVariables(
      scopeKind: string,
      scopeKey: string,
      signal?: AbortSignal,
    ) {
      return transport.get<WorkflowConfigVariable[]>(
        `/api/workflow-config-variables?${qs({ scopeKind, scopeKey })}`,
        { signal },
      );
    },
    getConfigVariable(pid: string, scopeKind: string, scopeKey: string) {
      return transport.get<WorkflowConfigVariable>(
        `/api/workflow-config-variables/${encodeURIComponent(pid)}?${qs({ scopeKind, scopeKey })}`,
      );
    },
    createConfigVariable(input: CreateWorkflowConfigVariableInput) {
      return transport.post<WorkflowConfigVariable>(
        "/api/workflow-config-variables",
        input,
      );
    },
    updateConfigVariable(
      pid: string,
      scopeKind: string,
      scopeKey: string,
      input: UpdateWorkflowConfigVariableInput,
    ) {
      return transport.put<WorkflowConfigVariable>(
        `/api/workflow-config-variables/${encodeURIComponent(pid)}?${qs({ scopeKind, scopeKey })}`,
        input,
      );
    },
    deleteConfigVariable(
      pid: string,
      scopeKind: string,
      scopeKey: string,
      expectedRevision: number,
    ) {
      return transport.delete<{ deleted: true }>(
        `/api/workflow-config-variables/${encodeURIComponent(pid)}?${qs({ scopeKind, scopeKey, expectedRevision })}`,
      );
    },
    getConfigVariableUsage(pid: string, scopeKind: string, scopeKey: string) {
      return transport.get<WorkflowConfigVariableUsageReport>(
        `/api/workflow-config-variables/${encodeURIComponent(pid)}/usage?${qs({ scopeKind, scopeKey })}`,
      );
    },
    getConfigVariableHistory(pid: string, scopeKind: string, scopeKey: string) {
      return transport.get<WorkflowConfigVariableAuditEvent[]>(
        `/api/workflow-config-variables/${encodeURIComponent(pid)}/history?${qs({ scopeKind, scopeKey })}`,
      );
    },
    listRuns(query: WorkflowRunListQuery) {
      return transport.get<WorkflowRunSummary[]>(
        `/api/workflow-runs?${qs(query)}`,
      );
    },
    getRun(pid: string) {
      return transport.get<WorkflowRunDetail>(
        `/api/workflow-runs/${encodeURIComponent(pid)}`,
      );
    },
    cancelRun(pid: string) {
      return transport.post<WorkflowRunSummary>(
        `/api/workflow-runs/${encodeURIComponent(pid)}/cancel`,
      );
    },
    rerunRun(pid: string) {
      return transport.post<WorkflowRunSummary>(
        `/api/workflow-runs/${encodeURIComponent(pid)}/rerun`,
      );
    },
    startRun(workflowPid: string, payload: unknown = {}) {
      return transport.post<WorkflowRunSummary>(
        `/api/workflows/${encodeURIComponent(workflowPid)}/runs`,
        { payload },
      );
    },
    startTestRun(workflowPid: string, payload: unknown = {}) {
      return transport.post<WorkflowRunSummary>(
        `/api/workflows/${encodeURIComponent(workflowPid)}/test-runs`,
        { payload },
      );
    },
  } as const;
}
