import type { PluginId } from "../ids/plugin";

/**
 * Persisted plugin descriptor used by shared administration contracts.
 * @category Domain contracts
 */
export type Plugin = {
  /** Stable identifier for this plugin. */
  id: PluginId;
  /** Human-readable name for this plugin. */
  name: string;
  /** Machine-readable code for this plugin. */
  code: string;
  /** Version associated with this plugin. */
  version?: string | null;
  /** Creation timestamp in the shared API representation. */
  createdAt?: string;
  /** Last-update timestamp in the shared API representation. */
  updatedAt?: string;
};
