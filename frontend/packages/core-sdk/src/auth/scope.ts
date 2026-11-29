/**
 * Authorization boundary attached to an authenticated actor.
 * @category Authorization
 */
export type RuntimeAccessScope =
  | { type: "platform" }
  | { type: "scope"; scopeId: number }
  | { type: "context"; scopeId: number; contextId: number };
