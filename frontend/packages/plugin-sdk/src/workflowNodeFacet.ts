/**
 * Match a Workflow UI facet using the extension runtime's authoritative point.
 * The host sends node identity in the payload but the selected extension point
 * belongs to ExtensionRenderContext, not to the arbitrary payload object.
 *
 * Keep this independent of React so authoring contract checks can run without
 * a built shell or Module Federation remote.
 */
export type WorkflowNodeFacetPayload = Readonly<{
  nodeType?: string;
  nodeTypes?: readonly string[];
}>;

export type WorkflowNodeFacetAvailability = Readonly<{
  catalog: boolean;
  editor: boolean;
  presentation: boolean;
}>;

export function workflowNodeFacetAccepts(
  point: string,
  payload: WorkflowNodeFacetPayload | undefined,
  nodeType: string,
  available: WorkflowNodeFacetAvailability,
): boolean {
  if (point === "catalog") {
    return (
      available.catalog &&
      Array.isArray(payload?.nodeTypes) &&
      payload.nodeTypes.includes(nodeType)
    );
  }
  if (payload?.nodeType !== nodeType) return false;
  if (point === "editor") return available.editor;
  if (point === "presentation") return available.presentation;
  return false;
}
