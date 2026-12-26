export type WorkflowStatus = "draft" | "active" | "paused" | "archived";
export type WorkflowRunStatus =
  "pending" | "running" | "waiting" | "succeeded" | "failed" | "cancelled";
export type WorkflowNodeRunStatus =
  WorkflowRunStatus | "skipped" | "retrying" | "handled_error";

export type WorkflowInputMapping = { expression: string };

export type WorkflowErrorCategory =
  | "mapping"
  | "validation"
  | "execution"
  | "subworkflow"
  | "limit"
  | "explicit"
  | "runtime";
export type WorkflowError = {
  code: string;
  category: WorkflowErrorCategory;
  message: string;
  sourceNodeId: string;
  sourceNodeType: string;
  attempt: number;
  maxAttempts: number;
  retryExhausted: boolean;
  correlationId: string | null;
  causationId: string;
};

/** Current portable workflow authoring graph schema. Keep in sync with plugmatica-protocol. */
export const WORKFLOW_GRAPH_SCHEMA_VERSION = 1 as const;

export type WorkflowGraphNode = {
  id: string;
  /** Optional human-readable author label. Falls back to the descriptor title. */
  label?: string;
  /** Stable registered workflow node type. Serialized as `type` by the Rust protocol. */
  type: string;
  config: unknown;
  inputMappings?: Record<string, WorkflowInputMapping>;
  position?: { x: number; y: number };
};

export type WorkflowGraphEdge = {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
};

export type WorkflowGraph = {
  schemaVersion: typeof WORKFLOW_GRAPH_SCHEMA_VERSION;
  nodes: WorkflowGraphNode[];
  edges: WorkflowGraphEdge[];
};

export type WorkflowDefinition = {
  pid: string;
  workflowKey: string;
  name: string;
  description: string | null;
  status: WorkflowStatus;
  scopeKind: string;
  scopeKey: string;
  draftVersion: number;
  publishedVersion: number | null;
  activeVersion: number | null;
  revision: number;
  createdAt: string;
  updatedAt: string;
};

export type WorkflowVersion = {
  pid: string;
  version: number;
  state: "draft" | "published" | "test";
  graph: WorkflowGraph;
  checksum: string | null;
  createdBy: unknown | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type WorkflowVersionSummary = {
  pid: string;
  version: number;
  checksum: string | null;
  publishedAt: string | null;
  createdAt: string;
  createdBy: unknown | null;
  isLatest: boolean;
  isActive: boolean;
};

export type WorkflowAuthoringSnapshot = {
  definition: WorkflowDefinition;
  draft: WorkflowVersion;
  defaultTestData: unknown | null;
  /** Opt-in diagnostic projection returned by an editor autosave. */
  editorDiagnostics?: WorkflowEditorDiagnostics;
};
export type WorkflowPublishedOutput = {
  nodeId: string;
  label: string | null;
  nodeType: string;
  outputSchema: Record<string, unknown>;
};
export type WorkflowPublishedContract = {
  workflowPid: string;
  version: number;
  graph: WorkflowGraph;
  inputSchema: Record<string, unknown>;
  outputs: WorkflowPublishedOutput[];
};

export type WorkflowRetryPolicy = {
  maxAttempts: number;
  initialBackoffSeconds: number;
  maxBackoffSeconds: number;
};

export type WorkflowManagedResourceKind =
  | "connection"
  | "config_variable"
  | "event_contract"
  | "workflow"
  | "trigger"
  | "schedule"
  | "webhook"
  | "template";

export type WorkflowManagedResourceRef = {
  kind: WorkflowManagedResourceKind;
  id: string;
};

export type WorkflowResourceBindingDescriptor = {
  configPath: string;
  kind: WorkflowManagedResourceKind;
  required?: boolean;
  compatibleTypes?: string[];
  compatibleCapabilities?: string[];
  requiredScopes?: string[];
  defaultBindingKey?: string;
};

export type WorkflowDependencyKind =
  | "node_contract"
  | "plugin"
  | "event_contract"
  | "managed_resource"
  | "child_workflow";

export type WorkflowDependencyHealth =
  "ready" | "missing" | "incompatible" | "disabled" | "unhealthy" | "unknown";

export type WorkflowVersionDependency = {
  pid: string;
  graphNodeId: string | null;
  scopeKind: string;
  scopeKey: string;
  dependencyKind: WorkflowDependencyKind;
  resourceKind: WorkflowManagedResourceKind | null;
  resourceId: string;
  requiredVersion: number | null;
  requiredFingerprint: string | null;
  metadata: Record<string, unknown>;
  health: WorkflowDependencyHealth;
  healthDetail: string | null;
  createdAt: string;
};

export type WorkflowTriggerSource =
  | { kind: "event"; event: string }
  | { kind: "manual" }
  | { kind: "schedule" }
  | { kind: "webhook" };

export type WorkflowNodeSummarySource = "config" | "input";
export type WorkflowNodeSummaryDisplay = "state" | "value" | "count";
export type WorkflowNodeSummaryField = {
  source: WorkflowNodeSummarySource;
  path: string;
  label?: string;
  labelKey?: string | null;
  display?: WorkflowNodeSummaryDisplay;
};
export type WorkflowNodeSummaryDescriptor = {
  fields?: WorkflowNodeSummaryField[];
  requiredInputs?: boolean;
};

export type WorkflowNodeDescriptor = {
  nodeType: string;
  kind: "trigger" | "action" | "logic";
  title: string;
  titleKey?: string | null;
  description?: string | null;
  descriptionKey?: string | null;
  category?: string;
  categoryKey?: string | null;
  icon?: string | null;
  contractVersion: number;
  contractFingerprint: string;
  inputSchema?: Record<string, unknown> | null;
  outputSchema?: Record<string, unknown> | null;
  configSchema?: Record<string, unknown> | null;
  requiredScopes?: string[];
  resourceBindings?: WorkflowResourceBindingDescriptor[];
  trigger?: WorkflowTriggerSource;
  executor?: unknown;
  idempotency?: "idempotent" | "at_most_once";
  retryPolicy?: WorkflowRetryPolicy;
  summary?: WorkflowNodeSummaryDescriptor | null;
};

/** Runtime projection used by authoring surfaces without mutating the plugin-owned descriptor contract. */
export type WorkflowNodeAuthoringDescriptor = WorkflowNodeDescriptor & {
  authorable: boolean;
  /** Host-provided safe authoring capability. V1 is reserved for pure core nodes. */
  previewable: boolean;
};

export type WorkflowNodePreviewRequest = {
  nodeType: string;
  config: unknown;
  input: unknown;
};

export type WorkflowNodePreviewPhase =
  "config" | "input" | "execution" | "output" | "runtime";
export type WorkflowNodePreviewError = {
  code: string;
  message: string;
  phase: WorkflowNodePreviewPhase;
  field?: string;
};
export type WorkflowNodePreviewResult = {
  status: "succeeded" | "failed";
  output: unknown | null;
  error: WorkflowNodePreviewError | null;
  durationMs: number;
};

export type WorkflowRunSummary = {
  pid: string;
  workflowPid: string;
  workflowName: string;
  workflowVersion: number;
  status: WorkflowRunStatus;
  scopeKind: string;
  scopeKey: string;
  triggerPid: string | null;
  triggerType: "manual" | "event" | "schedule" | "webhook" | string;
  triggerKey: string | null;
  correlationId: string | null;
  causationId: string | null;
  eventHopCount: number;
  parentRunPid: string | null;
  parentNodeId: string | null;
  childRunCount: number;
  attempt: number;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  errorSummary: string | null;
  payloadScrubbedAt: string | null;
  rerunnable: boolean;
  rerunBlockedReason: string | null;
};

export type WorkflowNodeRunProjection = {
  pid: string;
  graphNodeId: string;
  nodeType: string;
  label: string | null;
  status: WorkflowNodeRunStatus;
  attempt: number;
  retried: boolean;
  input: unknown | null;
  output: unknown | null;
  error: WorkflowError | null;
  startedAt: string | null;
  finishedAt: string | null;
};

export type WorkflowApprovalStatus =
  "pending" | "approved" | "rejected" | "expired" | "cancelled";
export type WorkflowApprovalAssignmentKind = "any" | "user" | "role";
export type WorkflowApprovalTask = {
  pid: string;
  runPid: string;
  workflowPid: string;
  workflowName: string;
  workflowVersion: number;
  graphNodeId: string;
  scopeKind: string;
  scopeKey: string;
  title: string;
  instructions: string | null;
  request: unknown | null;
  assignmentKind: WorkflowApprovalAssignmentKind;
  assignmentKey: string | null;
  status: WorkflowApprovalStatus;
  dueAt: string | null;
  escalationAssignmentKind: WorkflowApprovalAssignmentKind | null;
  escalationAssignmentKey: string | null;
  escalatedAt: string | null;
  decision: string | null;
  decisionActor: unknown | null;
  decisionComment: string | null;
  decisionPayload: unknown | null;
  decidedAt: string | null;
  createdAt: string;
  updatedAt: string;
  canDecide: boolean;
};
export type WorkflowApprovalListView = "all" | "mine" | "available" | "history";
export type WorkflowApprovalDecisionInput = {
  decision: "approved" | "rejected";
  comment?: string | null;
  payload?: unknown;
};

export type WorkflowConfigVariableValueType =
  "string" | "number" | "integer" | "boolean" | "object" | "array";
export type WorkflowConfigVariable = {
  pid: string;
  scopeKind: string;
  scopeKey: string;
  variableKey: string;
  name: string;
  description: string | null;
  valueType: WorkflowConfigVariableValueType;
  schema: Record<string, unknown>;
  schemaFingerprint: string;
  value: unknown;
  allowOverride: boolean;
  revision: number;
  createdBy: unknown | null;
  updatedBy: unknown | null;
  createdAt: string;
  updatedAt: string;
};
export type CreateWorkflowConfigVariableInput = {
  scopeKind: string;
  scopeKey: string;
  variableKey: string;
  name: string;
  description?: string | null;
  valueType: WorkflowConfigVariableValueType;
  schema: Record<string, unknown>;
  value: unknown;
  allowOverride?: boolean;
};
export type UpdateWorkflowConfigVariableInput = {
  expectedRevision: number;
  name: string;
  description?: string | null;
  value: unknown;
  allowOverride: boolean;
};
export type WorkflowConfigVariableUsageReference = {
  dependencyPid: string;
  workflowPid: string;
  workflowKey: string;
  workflowName: string;
  workflowStatus: WorkflowStatus;
  version: number;
  graphNodeId: string | null;
  mappingKey: string | null;
  isLatest: boolean;
  isActive: boolean;
};
export type WorkflowConfigVariableUsageReport = {
  variablePid: string;
  referenceCount: number;
  activeReferenceCount: number;
  references: WorkflowConfigVariableUsageReference[];
};
export type WorkflowConfigVariableAuditEvent = {
  pid: string;
  variablePid: string;
  scopeKind: string;
  scopeKey: string;
  variableKey: string;
  action: string;
  revision: number;
  before: unknown | null;
  after: unknown | null;
  actor: unknown | null;
  createdAt: string;
};
export type WorkflowCustomEventContract = {
  pid: string;
  scopeKind: string;
  scopeKey: string;
  eventKey: string;
  name: string;
  description?: string | null;
  payloadSchema: Record<string, unknown>;
  contractVersion: number;
  contractFingerprint: string;
  revision: number;
  createdBy?: unknown;
  updatedBy?: unknown;
  createdAt: string;
  updatedAt: string;
};
export type CreateWorkflowCustomEventContractInput = {
  scopeKind: string;
  scopeKey: string;
  eventKey: string;
  name: string;
  description?: string | null;
  payloadSchema: Record<string, unknown>;
};
export type UpdateWorkflowCustomEventContractInput = {
  expectedRevision: number;
  name: string;
  description?: string | null;
  payloadSchema: Record<string, unknown>;
};
export type WorkflowCustomEventUsageReference = {
  dependencyPid: string;
  workflowPid: string;
  workflowKey: string;
  workflowName: string;
  workflowStatus: string;
  version: number;
  graphNodeId?: string | null;
  mode?: string | null;
  isLatest: boolean;
  isActive: boolean;
};
export type WorkflowCustomEventUsageReport = {
  contractPid: string;
  referenceCount: number;
  activeReferenceCount: number;
  references: WorkflowCustomEventUsageReference[];
};
export type WorkflowCustomEventContractAuditEvent = {
  pid: string;
  contractPid: string;
  scopeKind: string;
  scopeKey: string;
  eventKey: string;
  action: string;
  revision: number;
  before?: unknown;
  after?: unknown;
  actor?: unknown;
  createdAt: string;
};

export type WorkflowRunConfigVariable = {
  variablePid: string;
  variableKey: string;
  revision: number;
  schemaFingerprint: string;
  sourceScopeKind: string;
  sourceScopeKey: string;
};

export type WorkflowRunDetail = {
  run: WorkflowRunSummary;
  nodes: WorkflowNodeRunProjection[];
  children: WorkflowRunSummary[];
  configVariables: WorkflowRunConfigVariable[];
};

export type WorkflowRunListQuery = {
  scopeKind: string;
  scopeKey: string;
  status?: WorkflowRunStatus;
  workflowPid?: string;
  triggerType?: string;
  correlationId?: string;
  createdFrom?: string;
  createdTo?: string;
  /** Scope-checked keyset cursor: return runs older than this run PID. */
  beforeRunPid?: string;
  /** Return the nearest newer runs, still ordered newest first. Mutually exclusive with beforeRunPid. */
  afterRunPid?: string;
  limit?: number;
};

export type WorkflowOperationsOverview = {
  generatedAt: string;
  workflows: {
    total: number;
    active: number;
    paused: number;
    archived: number;
    draftOnly: number;
    draftChanged: number;
  };
  runs: {
    pending: number;
    running: number;
    waiting: number;
    failedLast24h: number;
    succeededLast24h: number;
  };
  approvals: { pending: number };
  resources: {
    unhealthyTriggers: number;
    overdueSchedules: number;
    webhooksNeedingCredentials: number;
    unhealthyConnections: number;
  };
};

export type WorkflowOperationalHealth = {
  workflowPid: string;
  status: WorkflowStatus;
  publishedVersion: number | null;
  activeVersion: number | null;
  draftDiffersFromPublished: boolean;
  draftDiffersFromActive: boolean;
  dependencyTotal: number;
  unhealthyDependencies: number;
  triggerTotal: number;
  unhealthyTriggers: number;
  runningRuns: number;
  waitingRuns: number;
  failedLast24h: number;
  latestRunPid: string | null;
  latestRunStatus: WorkflowRunStatus | null;
  latestRunCreatedAt: string | null;
};

export type CreateWorkflowInput = {
  workflowKey: string;
  name: string;
  description?: string | null;
  scopeKind: string;
  scopeKey: string;
  graph: WorkflowGraph;
};
export type UpdateWorkflowInput = {
  expectedRevision: number;
  name: string;
  description?: string | null;
  graph: WorkflowGraph;
  /** Return current validation + actor-specific execution readiness with the save. */
  editorDiagnostics?: boolean;
};
export type UpdateWorkflowTestDataInput = {
  expectedRevision: number;
  defaultTestData: unknown;
};
export type WorkflowRevisionInput = { expectedRevision: number };

export type WorkflowValidationIssue = {
  code: string;
  message: string;
  severity: "error" | "warning";
  nodeId?: string;
  edgeId?: string;
  field?: string;
};
export type WorkflowValidationResult = {
  valid: boolean;
  issues: WorkflowValidationIssue[];
};

/** Read-only host authority for the current user and the submitted draft graph. */
export type WorkflowNodeExecutionReadiness = {
  nodeId: string;
  canExecute: boolean;
  missingPermissions: string[];
};
export type WorkflowExecutionReadiness = {
  canExecute: boolean;
  workflowCanExecute: boolean;
  /** False when the draft cannot yet be compiled (validation is separate). */
  evaluationAvailable: boolean;
  nodes: WorkflowNodeExecutionReadiness[];
};

/** Diagnostics returned only when the editor explicitly requests them on save. */
export type WorkflowEditorDiagnostics = {
  validation: WorkflowValidationResult;
  executionReadiness: WorkflowExecutionReadiness;
};

export type WorkflowWebhookAuthMode = "bearer" | "hmacSha256";
export type WorkflowWebhookCredential = {
  webhookPid: string;
  endpointId: string;
  endpointPath: string;
  authMode: WorkflowWebhookAuthMode;
  secret: string;
  rotatedAt: string;
};
export type WorkflowWebhookHealth =
  "ready" | "disabled" | "misconfigured" | "needsCredential";
export type WorkflowWebhookHealthReason =
  "notLive" | "operatorDisabled" | "bindingDisabled" | "credentialMissing";
export type WorkflowWebhookRegistration = {
  webhookPid: string;
  endpointId: string;
  endpointPath: string;
  workflowPid: string;
  workflowKey: string;
  workflowName: string;
  workflowStatus: WorkflowStatus;
  workflowVersion: number;
  isLatest: boolean;
  isLive: boolean;
  graphNodeId: string;
  configFingerprint: string;
  authMode: WorkflowWebhookAuthMode;
  configured: boolean;
  operationalEnabled: boolean;
  enabled: boolean;
  health: WorkflowWebhookHealth;
  healthReason?: WorkflowWebhookHealthReason | null;
  lastReceivedAt?: string | null;
  secretRotatedAt?: string | null;
  lastFiredAt?: string | null;
  lastRunPid?: string | null;
  lastRunStatus?: WorkflowRunStatus | null;
  createdAt: string;
  updatedAt: string;
};

export type WorkflowTriggerHealth =
  "ready" | "disabled" | "misconfigured" | "needsCredential";
export type WorkflowTriggerDiagnostics = {
  triggerPid: string;
  graphNodeId: string;
  triggerType: string;
  ownerPlugin: string;
  triggerKey: string;
  enabled: boolean;
  health: WorkflowTriggerHealth;
  lastFiredAt?: string | null;
  lastRunPid?: string | null;
  lastRunStatus?: WorkflowRunStatus | null;
  nextFireAt?: string | null;
  scheduleLeaseUntil?: string | null;
  webhookConfigured?: boolean | null;
  webhookLastReceivedAt?: string | null;
  webhookSecretRotatedAt?: string | null;
  contractCompatible?: boolean | null;
  /** Safe event-contract diagnostics; fingerprints/payloads are intentionally omitted. */
  eventContract?: {
    pinnedVersion: number | null;
    installedVersion: number | null;
    status: "compatible" | "changed" | "unavailable";
  } | null;
};

export type WorkflowTriggerHealthReason =
  | "notLive"
  | "operatorDisabled"
  | "bindingDisabled"
  | "eventContractChanged"
  | "eventSourceUnavailable"
  | "scheduleMissingNextFire"
  | "scheduleWindowEnded"
  | "webhookCredentialMissing";

export type WorkflowTriggerRegistration = WorkflowTriggerDiagnostics & {
  workflowPid: string;
  workflowKey: string;
  workflowName: string;
  workflowStatus: WorkflowStatus;
  workflowVersion: number;
  isLatest: boolean;
  isLive: boolean;
  configFingerprint: string;
  operationalEnabled: boolean;
  healthReason?: WorkflowTriggerHealthReason | null;
  createdAt: string;
  updatedAt: string;
};

/** Bounded, read-only activity for one authorized materialized trigger.
 * Ingress failures rejected before admission have no Workflow run record.
 */
export type WorkflowTriggerActivity = {
  triggerPid: string;
  since: string;
  until: string;
  admissions: {
    total: number;
    pending: number;
    running: number;
    waiting: number;
    succeeded: number;
    failed: number;
    cancelled: number;
  };
  /** Most recent 12 admitted runs, including runs older than the summary window. */
  recentRuns: {
    runPid: string;
    status: WorkflowRunStatus;
    createdAt: string;
  }[];
  /** Event queue totals are for owner+event in the whole authorized scope,
   * not an individual trigger/version or a count of successful Workflow runs.
   */
  eventSource: null | {
    total: number;
    queued: number;
    delivered: number;
    dead: number;
  };
};

export type WorkflowScheduleHealth =
  "ready" | "disabled" | "delayed" | "ended" | "misconfigured";
export type WorkflowScheduleHealthReason =
  | "notLive"
  | "operatorDisabled"
  | "bindingDisabled"
  | "windowEnded"
  | "missingNextFire"
  | "schedulerDelayed";
export type WorkflowScheduleResolution =
  "exact" | "springForward" | "autumnFirst";
export type WorkflowScheduleOutcome =
  "fired" | "missedFired" | "missedSkipped" | "overlapSkipped" | "recovered";
export type WorkflowScheduleRegistration = {
  schedulePid: string;
  workflowPid: string;
  workflowKey: string;
  workflowName: string;
  workflowStatus: WorkflowStatus;
  workflowVersion: number;
  isLatest: boolean;
  isLive: boolean;
  graphNodeId: string;
  configFingerprint: string;
  mode: "interval" | "daily";
  timezone: string;
  everyMinutes?: number | null;
  localTime?: string | null;
  startAt?: string | null;
  endAt?: string | null;
  overlapPolicy: "skip" | "allow";
  missedRunPolicy: "fireOnce" | "skip";
  operationalEnabled: boolean;
  enabled: boolean;
  health: WorkflowScheduleHealth;
  healthReason?: WorkflowScheduleHealthReason | null;
  nextFireAt?: string | null;
  nextResolution?: WorkflowScheduleResolution | null;
  overdueBySeconds?: number | null;
  leaseActive: boolean;
  leaseUntil?: string | null;
  lastFiredAt?: string | null;
  lastScheduledFor?: string | null;
  lastEvaluatedAt?: string | null;
  lastLagSeconds?: number | null;
  lastOutcome?: WorkflowScheduleOutcome | null;
  missedCount: number;
  overlapSkippedCount: number;
  lastRunPid?: string | null;
  lastRunStatus?: WorkflowRunStatus | null;
  createdAt: string;
  updatedAt: string;
};
export type WorkflowTemplateInputTarget = {
  nodeId: string;
  target: "config" | "input_mapping";
  path: string;
};
export type WorkflowTemplateInputDefinition = {
  key: string;
  label: string;
  description?: string | null;
  schema: Record<string, unknown>;
  defaultValue?: unknown;
  required?: boolean;
  targets: WorkflowTemplateInputTarget[];
};
export type WorkflowTemplateResourceRequirement = {
  key: string;
  nodeId: string;
  bindingType:
    | "managed_resource"
    | "config_variable"
    | "custom_event_trigger"
    | "custom_event_emit"
    | "child_workflow";
  resourceKind: WorkflowManagedResourceKind;
  configPath: string | null;
  mappingKey: string | null;
  required: boolean;
  compatibleTypes: string[];
  compatibleCapabilities: string[];
  requiredScopes: string[];
  sourceHint: string | null;
};
export type WorkflowTemplate = {
  pid: string;
  scopeKind: string;
  scopeKey: string;
  templateKey: string;
  name: string;
  description: string | null;
  latestVersion: number;
  revision: number;
  createdBy: unknown | null;
  updatedBy: unknown | null;
  createdAt: string;
  updatedAt: string;
};
export type WorkflowTemplateVersionSummary = {
  pid: string;
  version: number;
  checksum: string;
  sourceWorkflowPid: string | null;
  createdBy: unknown | null;
  createdAt: string;
};
export type WorkflowTemplateVersion = WorkflowTemplateVersionSummary & {
  graph: WorkflowGraph;
  inputs: WorkflowTemplateInputDefinition[];
  resourceRequirements: WorkflowTemplateResourceRequirement[];
};
export type WorkflowTemplateDetail = {
  template: WorkflowTemplate;
  latest: WorkflowTemplateVersion;
  versions: WorkflowTemplateVersionSummary[];
};
export type CreateWorkflowTemplateInput = {
  scopeKind: string;
  scopeKey: string;
  templateKey: string;
  name: string;
  description?: string | null;
  sourceWorkflowPid: string;
  inputs?: WorkflowTemplateInputDefinition[];
};
export type CreateWorkflowTemplateVersionInput = {
  expectedRevision: number;
  name: string;
  description?: string | null;
  sourceWorkflowPid: string;
  inputs?: WorkflowTemplateInputDefinition[];
};
export type WorkflowTemplateResourceBindingValue = {
  resourceId: string;
  outputNodeId?: string | null;
};
export type InstantiateWorkflowTemplateInput = {
  scopeKind: string;
  scopeKey: string;
  version?: number | null;
  workflowKey: string;
  name: string;
  description?: string | null;
  inputs?: Record<string, unknown>;
  resourceBindings?: Record<string, WorkflowTemplateResourceBindingValue>;
};

export type WorkflowPortableArtifactKind = "workflow" | "template";
export type WorkflowPortableMetadata = {
  name: string;
  description: string | null;
  sourceKey: string | null;
  sourceVersion: number | null;
};
export type WorkflowPortablePackage = {
  format: "plugmatica.workflow.portable";
  formatVersion: 1;
  artifactKind: WorkflowPortableArtifactKind;
  metadata: WorkflowPortableMetadata;
  graph: WorkflowGraph;
  inputs: WorkflowTemplateInputDefinition[];
  resourceRequirements: WorkflowTemplateResourceRequirement[];
  checksum: string;
};
export type ImportWorkflowPortablePackageInput = {
  scopeKind: string;
  scopeKey: string;
  package: WorkflowPortablePackage;
  workflowKey: string;
  name: string;
  description?: string | null;
  resourceBindings?: Record<string, WorkflowTemplateResourceBindingValue>;
};
export type ImportWorkflowTemplatePackageInput = {
  scopeKind: string;
  scopeKey: string;
  package: WorkflowPortablePackage;
  templateKey: string;
  name: string;
  description?: string | null;
};

export type WorkflowAnalyticsPeriod = "24h" | "7d" | "30d";
export type WorkflowAnalyticsRunBucket = {
  bucketStart: string;
  bucketEnd: string;
  total: number;
  succeeded: number;
  failed: number;
  cancelled: number;
};
export type WorkflowAnalyticsNodeHotspot = {
  workflowPid: string;
  workflowName: string;
  graphNodeId: string;
  nodeType: string;
  label: string | null;
  failures: number;
  retryAttempts: number;
};
export type WorkflowAnalyticsTriggerVolume = {
  triggerType:
    "manual" | "event" | "schedule" | "webhook" | "subworkflow" | "other";
  runs: number;
};
export type WorkflowAnalyticsConnectionFailure = {
  connectionPid: string;
  connectionKey: string;
  failures: number;
  workflowsAffected: number;
};
export type WorkflowAnalytics = {
  generatedAt: string;
  period: WorkflowAnalyticsPeriod;
  periodStart: string;
  periodEnd: string;
  summary: {
    totalRuns: number;
    succeededRuns: number;
    failedRuns: number;
    cancelledRuns: number;
    runningNow: number;
    waitingNow: number;
    successRate: number | null;
  };
  duration: {
    sampleCount: number;
    p50Ms: number | null;
    p95Ms: number | null;
    p99Ms: number | null;
  };
  runBuckets: WorkflowAnalyticsRunBucket[];
  failureHotspots: WorkflowAnalyticsNodeHotspot[];
  retryHotspots: WorkflowAnalyticsNodeHotspot[];
  triggerVolume: WorkflowAnalyticsTriggerVolume[];
  schedules: {
    liveSchedules: number;
    delayedSchedules: number;
    lagSampleCount: number;
    averageLastLagMs: number | null;
    p95LastLagMs: number | null;
    maxLastLagMs: number | null;
    missedRuns: number;
    overlapSkips: number;
  };
  approvals: {
    created: number;
    approved: number;
    rejected: number;
    expired: number;
    pendingNow: number;
    overdueNow: number;
    resolvedSampleCount: number;
    averageWaitMs: number | null;
    p95WaitMs: number | null;
    slaEvaluated: number;
    slaBreached: number;
  };
  connections: {
    totalFailures: number;
    hotspots: WorkflowAnalyticsConnectionFailure[];
  };
};

export type WorkflowPayloadRetentionMode = "redacted" | "metadata_only";
export type WorkflowSettings = {
  pid: string;
  scopeKind: string;
  scopeKey: string;
  revision: number;
  retention: {
    runRetentionDays: number;
    testRunRetentionDays: number;
    payloadRetentionDays: number;
    payloadMode: WorkflowPayloadRetentionMode;
    lastSweepAt: string | null;
  };
  runtime: {
    maxRunDurationSeconds: number;
    maxNodeAttempts: number;
  };
  notifications: {
    failureThreshold: number;
    approvalExpired: boolean;
    resourceFailure: boolean;
    recipientPolicy: "workflow_owners";
  };
  httpEgress: { allowedHosts: string[] };
  updatedAt: string;
};
export type UpdateWorkflowSettingsInput = {
  expectedRevision: number;
  runRetentionDays: number;
  testRunRetentionDays: number;
  payloadRetentionDays: number;
  payloadMode: WorkflowPayloadRetentionMode;
  maxRunDurationSeconds: number;
  maxNodeAttempts: number;
  failureNotificationThreshold: number;
  notifyOnApprovalExpired: boolean;
  notifyOnResourceFailure: boolean;
  httpAllowedHosts: string[];
};
export type WorkflowRetentionSweepResult = {
  payloadsScrubbed: number;
  productionRunsDeleted: number;
  testRunsDeleted: number;
  testSnapshotsDeleted: number;
  completedAt: string;
};
