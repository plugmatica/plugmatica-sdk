/** Descriptor-owned fields materialized into every backend plugin manifest. */
export type BackendManifestProjection = {
  connectionTypes: Record<string, unknown>[];
  configurationVariables: Record<string, unknown>[];
  workflowNodes: Record<string, unknown>[];
};
export function synthesizeWorkflowEventTriggers(
  pluginKey: string,
  backendDescriptor: Record<string, unknown>,
): Record<string, unknown>[];
export function workflowActionContractFingerprint(
  node: Record<string, unknown>,
): string;
export function workflowEventContractFingerprint(
  event: Record<string, unknown>,
): string;
export function assertBackendProjectionSourceOwnership(
  source: Record<string, unknown>,
): void;
export function projectBackendManifest(
  source: Record<string, unknown>,
  descriptor: Record<string, unknown>,
): BackendManifestProjection;
export function assertBackendManifestProjection(
  manifest: Record<string, unknown>,
  descriptor: Record<string, unknown>,
): void;

export function workflowLocalizationKeys(
  manifest: Record<string, unknown>,
): string[];
export function assertWorkflowLocalizationCatalog(
  manifest: Record<string, unknown>,
  messages: Record<string, unknown>,
): void;
