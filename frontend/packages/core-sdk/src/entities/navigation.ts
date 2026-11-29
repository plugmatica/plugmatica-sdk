import type { RuntimeLayoutMode } from "./runtimeApp";

/**
 * Navigation entry contributed to an application runtime.
 * @category Navigation contracts
 */
export type RuntimeNavigationItem = {
  /** Stable key identifying this runtime navigation item. */
  key: string;
  /** Human-readable label displayed for this runtime navigation item. */
  label: string;
  /** Runtime route or navigation path associated with this runtime navigation item. */
  path: string;
  /** Optional icon identifier associated with this runtime navigation item. */
  icon: string | null;
  /** Relative ordering value for this runtime navigation item. */
  order: number;
  /** Shell layout mode applied to this runtime navigation item. */
  layout: RuntimeLayoutMode | null;
  /** Permission keys required by the backend shell contract. */
  permissions: string[];
  /** Explicit target app for plugin-level shell navigation contributions. */
  appKey?: string | null;
  /** Ordered placement metadata retained for devtools/runtime inspection. */
  placement?: { before?: string | null; after?: string | null } | null;
  /** Nested navigation entries beneath this runtime navigation item. */
  children: RuntimeNavigationItem[];
};
