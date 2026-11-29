import type { PermissionId } from "../ids/permission";
import type { PluginId } from "../ids/plugin";

/**
 * Persisted permission record associated with a plugin and scope.
 * @category Domain contracts
 */
export type Permission = {
  /** Stable identifier for this permission. */
  id: PermissionId;
  /** Scope value associated with this contract. */
  scope: string;
  /** Plugin record associated with this permission. */
  pluginId: PluginId;
  /** Creation timestamp in the shared API representation. */
  createdAt?: string;
  /** Last-update timestamp in the shared API representation. */
  updatedAt?: string;
};
