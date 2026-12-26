import fs from "node:fs";
import path from "node:path";

/** Descriptor-facing workflow changes in the public backend build lifecycle. */
export type BackendWorkflowCompatibilityChange = {
  kind: "workflow_node" | "workflow_event";
  identity: string;
  change: string;
  breaking: boolean;
  reason: string;
};

export type BackendWorkflowCompatibilityReport = {
  formatVersion: 1;
  status: "compatible" | "breaking";
  breaking: number;
  changes: BackendWorkflowCompatibilityChange[];
};

type WorkflowNode = {
  nodeType: string;
  contractVersion?: number;
  contractFingerprint?: string;
};

type WorkflowEvent = {
  key: string;
  contractVersion?: number;
  contractFingerprint?: string;
  workflow?: { triggerable?: boolean; publishable?: boolean };
};

function records<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

function workflowVisible(event: WorkflowEvent): boolean {
  return (
    event?.workflow?.triggerable === true ||
    event?.workflow?.publishable === true
  );
}

/**
 * Compare the Workflow-facing backend contract using the same version/fingerprint
 * rules enforced by plugmatica-protocol's authoritative upgrade checker.
 */
export function compareBackendWorkflowCompatibility(
  previous: Record<string, unknown>,
  candidate: Record<string, unknown>,
): BackendWorkflowCompatibilityReport {
  const changes: BackendWorkflowCompatibilityChange[] = [];
  const currentNodes = new Map(
    records<WorkflowNode>(candidate.workflowNodes).map((node) => [
      node.nodeType,
      node,
    ]),
  );
  for (const oldNode of records<WorkflowNode>(previous.workflowNodes)) {
    const next = currentNodes.get(oldNode.nodeType);
    if (!next) {
      changes.push({
        kind: "workflow_node",
        identity: oldNode.nodeType,
        change: "removed",
        breaking: true,
        reason: "Published workflows may pin this node type.",
      });
      continue;
    }
    if ((next.contractVersion ?? 1) < (oldNode.contractVersion ?? 1)) {
      changes.push({
        kind: "workflow_node",
        identity: oldNode.nodeType,
        change: "version_regressed",
        breaking: true,
        reason: `contractVersion regressed from ${oldNode.contractVersion ?? 1} to ${next.contractVersion ?? 1}.`,
      });
    } else if (
      oldNode.contractFingerprint !== next.contractFingerprint &&
      (oldNode.contractVersion ?? 1) === (next.contractVersion ?? 1)
    ) {
      changes.push({
        kind: "workflow_node",
        identity: oldNode.nodeType,
        change: "contract_changed_without_version",
        breaking: true,
        reason: `Executable fingerprint changed without increasing contractVersion from ${oldNode.contractVersion ?? 1}.`,
      });
    } else if (oldNode.contractFingerprint !== next.contractFingerprint) {
      changes.push({
        kind: "workflow_node",
        identity: oldNode.nodeType,
        change: "contract_changed",
        breaking: false,
        reason: `Executable fingerprint changed with contractVersion ${oldNode.contractVersion ?? 1} -> ${next.contractVersion ?? 1}.`,
      });
    }
  }

  const currentEvents = new Map(
    records<WorkflowEvent>(candidate.events).map((event) => [event.key, event]),
  );
  for (const oldEvent of records<WorkflowEvent>(previous.events).filter(
    workflowVisible,
  )) {
    const next = currentEvents.get(oldEvent.key);
    if (!next) {
      changes.push({
        kind: "workflow_event",
        identity: oldEvent.key,
        change: "removed",
        breaking: true,
        reason: "A Workflow-visible owned event contract was removed.",
      });
      continue;
    }
    if (
      oldEvent.workflow?.triggerable === true &&
      next.workflow?.triggerable !== true
    ) {
      changes.push({
        kind: "workflow_event",
        identity: oldEvent.key,
        change: "trigger_delegation_removed",
        breaking: true,
        reason: "Workflow trigger delegation was removed.",
      });
    }
    if (
      oldEvent.workflow?.publishable === true &&
      next.workflow?.publishable !== true
    ) {
      changes.push({
        kind: "workflow_event",
        identity: oldEvent.key,
        change: "publish_delegation_removed",
        breaking: true,
        reason: "Workflow publication delegation was removed.",
      });
    }
    if ((next.contractVersion ?? 1) < (oldEvent.contractVersion ?? 1)) {
      changes.push({
        kind: "workflow_event",
        identity: oldEvent.key,
        change: "version_regressed",
        breaking: true,
        reason: `contractVersion regressed from ${oldEvent.contractVersion ?? 1} to ${next.contractVersion ?? 1}.`,
      });
    } else if (
      oldEvent.contractFingerprint !== next.contractFingerprint &&
      (oldEvent.contractVersion ?? 1) === (next.contractVersion ?? 1)
    ) {
      changes.push({
        kind: "workflow_event",
        identity: oldEvent.key,
        change: "contract_changed_without_version",
        breaking: true,
        reason: `Executable fingerprint changed without increasing contractVersion from ${oldEvent.contractVersion ?? 1}.`,
      });
    } else if (oldEvent.contractFingerprint !== next.contractFingerprint) {
      changes.push({
        kind: "workflow_event",
        identity: oldEvent.key,
        change: "contract_changed",
        breaking: false,
        reason: `Executable fingerprint changed with contractVersion ${oldEvent.contractVersion ?? 1} -> ${next.contractVersion ?? 1}.`,
      });
    }
  }

  const addedNodes = records<WorkflowNode>(candidate.workflowNodes).filter(
    (node) =>
      !records<WorkflowNode>(previous.workflowNodes).some(
        (old) => old.nodeType === node.nodeType,
      ),
  );
  for (const node of addedNodes) {
    changes.push({
      kind: "workflow_node",
      identity: node.nodeType,
      change: "added",
      breaking: false,
      reason: "New Workflow node contract.",
    });
  }
  const addedEvents = records<WorkflowEvent>(candidate.events).filter(
    (event) =>
      workflowVisible(event) &&
      !records<WorkflowEvent>(previous.events).some(
        (old) => old.key === event.key,
      ),
  );
  for (const event of addedEvents) {
    changes.push({
      kind: "workflow_event",
      identity: event.key,
      change: "added",
      breaking: false,
      reason: "New Workflow-visible event contract.",
    });
  }

  changes.sort((a, b) =>
    `${a.kind}:${a.identity}:${a.change}`.localeCompare(
      `${b.kind}:${b.identity}:${b.change}`,
    ),
  );
  const breaking = changes.filter((change) => change.breaking).length;
  return {
    formatVersion: 1,
    status: breaking > 0 ? "breaking" : "compatible",
    breaking,
    changes,
  };
}

export function formatBackendWorkflowCompatibility(
  report: BackendWorkflowCompatibilityReport,
): string {
  if (report.changes.length === 0)
    return "Workflow compatibility: no Workflow-facing contract changes.";
  const lines = [
    `Workflow compatibility: ${report.status} (${report.breaking} breaking change(s)).`,
  ];
  for (const change of report.changes) {
    lines.push(
      `- ${change.kind} ${change.identity}: ${change.change}${change.breaking ? " [BREAKING]" : ""} — ${change.reason}`,
    );
  }
  return lines.join("\n");
}

export function writeBackendWorkflowCompatibilityReport(
  file: string,
  report: BackendWorkflowCompatibilityReport,
): string {
  const resolved = path.resolve(file);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, `${JSON.stringify(report, null, 2)}\n`);
  return resolved;
}
