/**
 * Health/lifecycle statuses reported for runtime nodes.
 * @category Runtime primitives
 */
export type RuntimeNodeStatus =
  "online" | "offline" | "degraded" | "draining" | "unknown";

/**
 * CRUD actions represented by the shared authorization contract.
 * @category Runtime primitives
 */
export type PermissionAction = "read" | "create" | "update" | "delete";

/**
 * Supported access levels used by runtime authorization and administrative contracts.
 * @category Runtime primitives
 */
export type AccessLevel = "none" | "viewer" | "editor" | "admin" | "custom";
