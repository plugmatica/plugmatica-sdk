import type { RuntimeNodeStatus } from "../enums/runtime";
import type { ClusterId, RuntimeNodeId } from "../ids/runtime";

/**
 * Runtime node descriptor and health status.
 * @category Runtime contracts
 */
export type RuntimeNode = {
  /** Stable identifier for this runtime node. */
  id: RuntimeNodeId;
  /** Cluster identifier that owns the runtime node, when assigned. */
  clusterId?: ClusterId | null;
  /** Human-readable name for this runtime node. */
  name: string;
  /** Current status of this runtime node. */
  status: RuntimeNodeStatus;
};
