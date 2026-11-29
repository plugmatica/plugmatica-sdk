/**
 * Shared public platform contracts used by the shell, SDKs, and plugins.
 * Treat exported types/constants as externally consumable unless deliberately retired.
 */

export * from "./api/errors";
export * from "./api/filtering";
export * from "./api/mutations";
export * from "./api/pagination";
export * from "./api/responses";
export * from "./api/sorting";
export * from "./auth/actor";
export * from "./auth/scope";
export * from "./entities/bootstrap";
export * from "./entities/extension";
export * from "./entities/i18n";
export * from "./entities/navigation";
export * from "./entities/permission";
export * from "./entities/plugin";
export * from "./entities/role";
export * from "./entities/runtimeApp";
export * from "./entities/runtimeContext";
export * from "./entities/runtimeNode";
export * from "./entities/runtimeScope";
export * from "./entities/user";
export * from "./enums/common";
export * from "./enums/protocol";
export * from "./enums/runtime";
export * from "./ids/context";
export * from "./ids/permission";
export * from "./ids/plugin";
export * from "./ids/role";
export * from "./ids/runtime";
export * from "./ids/scope";
export * from "./ids/user";

export * from "@plugmatica/semantic-contracts";
export * from "./extensions/devtools";
export * from "./query/keyOf";
export * from "./utils/dto";
export * from "./utils/nullable";
export * from "./utils/records";

export type { WorkflowVersionDependency } from "./workflows/types";
export * from "./workflows";
export * from "./managedResources";
