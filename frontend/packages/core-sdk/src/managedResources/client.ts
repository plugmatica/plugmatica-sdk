import type {
  ConfigurationVariable,
  CreateCustomVariable,
  ConnectionProfile,
  ConnectionProfileUpsert,
  ConnectionTypeDescriptor,
  ConnectionCommandResult,
  ManagedResourceUsageReport,
  ManagedResourceScope,
  ManagedResourceDefaultBinding,
  OAuthConnectionStart,
  OAuthConnectionStatus,
} from "./types";

export interface ManagedResourceApiTransport {
  get<T>(path: string, options?: { signal?: AbortSignal }): Promise<T>;
  post<T>(path: string, body?: unknown): Promise<T>;
  put<T>(path: string, body?: unknown): Promise<T>;
  delete<T>(path: string): Promise<T>;
}

const query = (
  scope: ManagedResourceScope,
  extra?: Record<string, string | undefined>,
) => {
  const params = new URLSearchParams({
    scopeKind: scope.scopeKind,
    scopeKey: scope.scopeKey,
  });
  for (const [key, value] of Object.entries(extra ?? {})) {
    if (value) params.set(key, value);
  }
  return params.toString();
};

export function createManagedResourceApi(
  transport: ManagedResourceApiTransport,
) {
  return {
    /** Definitions and values are host-authoritative; secrets are metadata-only. */
    listConfigurationVariables(signal?: AbortSignal) {
      return transport.get<ConfigurationVariable[]>(
        "/api/managed-resources/variables",
        { signal },
      );
    },
    createCustomVariable(input: CreateCustomVariable) {
      return transport.post<ConfigurationVariable[]>(
        "/api/managed-resources/variables",
        input,
      );
    },
    setConfigurationVariable(key: string, value: unknown) {
      return transport.put<ConfigurationVariable[]>(
        `/api/managed-resources/variables/${encodeURIComponent(key)}`,
        { value },
      );
    },
    deleteConfigurationVariable(key: string) {
      return transport.delete<ConfigurationVariable[]>(
        `/api/managed-resources/variables/${encodeURIComponent(key)}`,
      );
    },
    listConnectionTypes(signal?: AbortSignal) {
      return transport.get<ConnectionTypeDescriptor[]>(
        "/api/managed-resources/connections/types",
        { signal },
      );
    },
    listConnections(
      scope: ManagedResourceScope,
      compatibleType?: string,
      signal?: AbortSignal,
    ) {
      return transport.get<ConnectionProfile[]>(
        `/api/managed-resources/connections?${query(scope, { compatibleType })}`,
        { signal },
      );
    },
    getConnection(scope: ManagedResourceScope, pid: string) {
      return transport.get<ConnectionProfile>(
        `/api/managed-resources/connections/${encodeURIComponent(pid)}?${query(scope)}`,
      );
    },
    upsertConnection(input: ConnectionProfileUpsert) {
      return transport.post<ConnectionProfile>(
        "/api/managed-resources/connections",
        input,
      );
    },
    setConnectionEnabled(
      scope: ManagedResourceScope,
      pid: string,
      enabled: boolean,
    ) {
      return transport.put<ConnectionProfile>(
        `/api/managed-resources/connections/${encodeURIComponent(pid)}/enabled`,
        { ...scope, enabled },
      );
    },
    setConnectionSecret(
      scope: ManagedResourceScope,
      pid: string,
      key: string,
      value: unknown,
    ) {
      return transport.put<ConnectionProfile>(
        `/api/managed-resources/connections/${encodeURIComponent(pid)}/secrets/${encodeURIComponent(key)}`,
        { ...scope, value },
      );
    },
    deleteConnectionSecret(
      scope: ManagedResourceScope,
      pid: string,
      key: string,
    ) {
      return transport.delete<ConnectionProfile>(
        `/api/managed-resources/connections/${encodeURIComponent(pid)}/secrets/${encodeURIComponent(key)}?${query(scope)}`,
      );
    },
    testConnection(scope: ManagedResourceScope, pid: string) {
      return transport.post<ConnectionCommandResult>(
        `/api/managed-resources/connections/${encodeURIComponent(pid)}/test?${query(scope)}`,
      );
    },
    reconnectConnection(scope: ManagedResourceScope, pid: string) {
      return transport.post<ConnectionCommandResult>(
        `/api/managed-resources/connections/${encodeURIComponent(pid)}/reconnect?${query(scope)}`,
      );
    },
    startConnectionOAuth(scope: ManagedResourceScope, pid: string) {
      return transport.post<OAuthConnectionStart>(
        `/api/managed-resources/connections/${encodeURIComponent(pid)}/oauth/authorize?${query(scope)}`,
      );
    },
    getConnectionOAuthStatus(scope: ManagedResourceScope, pid: string) {
      return transport.get<OAuthConnectionStatus>(
        `/api/managed-resources/connections/${encodeURIComponent(pid)}/oauth/status?${query(scope)}`,
      );
    },
    disconnectConnectionOAuth(scope: ManagedResourceScope, pid: string) {
      return transport.post<void>(
        `/api/managed-resources/connections/${encodeURIComponent(pid)}/oauth/disconnect?${query(scope)}`,
      );
    },
    getConnectionUsage(scope: ManagedResourceScope, pid: string) {
      return transport.get<ManagedResourceUsageReport>(
        `/api/managed-resources/connections/${encodeURIComponent(pid)}/usage?${query(scope)}`,
      );
    },
    getConnectionDefault(scope: ManagedResourceScope, bindingKey: string) {
      return transport.get<ManagedResourceDefaultBinding | null>(
        `/api/managed-resources/connections/defaults/${encodeURIComponent(bindingKey)}?${query(scope)}`,
      );
    },
    setConnectionDefault(
      scope: ManagedResourceScope,
      bindingKey: string,
      connectionPid: string,
      expectedRevision: number,
    ) {
      return transport.put<ManagedResourceDefaultBinding>(
        `/api/managed-resources/connections/defaults/${encodeURIComponent(bindingKey)}`,
        { ...scope, connectionPid, expectedRevision },
      );
    },
    clearConnectionDefault(
      scope: ManagedResourceScope,
      bindingKey: string,
      expectedRevision: number,
    ) {
      return transport.delete<void>(
        `/api/managed-resources/connections/defaults/${encodeURIComponent(bindingKey)}?${query(scope, { expectedRevision: String(expectedRevision) })}`,
      );
    },
    deleteConnection(scope: ManagedResourceScope, pid: string) {
      return transport.delete<void>(
        `/api/managed-resources/connections/${encodeURIComponent(pid)}?${query(scope)}`,
      );
    },
  } as const;
}
