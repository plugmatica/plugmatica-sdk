import type { User } from "../entities/user";
import type { RuntimeAccessScope } from "./scope";

/**
 * Authenticated user and access scope associated with an operation.
 * @category Authorization
 */
export type ActorContext = {
  /** Authenticated user represented by the actor context. */
  user: User;
  /** Authorization boundary within which the actor is operating. */
  scope: RuntimeAccessScope;
};
