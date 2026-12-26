export type ManagedResourceHealth =
  "ready" | "missing" | "incompatible" | "disabled" | "unhealthy" | "unknown";

/** Typed host-managed configuration. Secret values are never returned. */
export type ConfigurationValueType =
  "string" | "url" | "number" | "boolean" | "json";
export type ConfigurationProtection = "ordinary" | "secret";
export type ConfigurationVariable = {
  key: string;
  source: string;
  title: string;
  description: string;
  valueType: ConfigurationValueType;
  protection: ConfigurationProtection;
  required: boolean;
  /** Whether this scope has an explicit value, not whether a shared default exists. */
  configured: boolean;
  /** Source of the effective value, never the inherited value itself. */
  effectiveSource: "scope" | "platform" | "environment" | "none" | "invalid";
  value?: unknown;
  updatedAt: string | null;
  protectionConflict: boolean;
};
export type CreateCustomVariable = {
  name: string;
  valueType: ConfigurationValueType;
  protection: ConfigurationProtection;
  value: unknown;
};

export type SecretMetadata = {
  key: string;
  updatedAt: string;
};

export type ConnectionProfile = {
  pid: string;
  scopeKind: string;
  scopeKey: string;
  ownerPlugin: string;
  profileKey: string;
  transport: "http" | "sftp" | "smtp" | "oauth" | string;
  capabilities: string[];
  resourceType: string;
  config: Record<string, unknown>;
  enabled: boolean;
  ownerAvailable: boolean;
  secretMetadata: SecretMetadata[];
  health: ManagedResourceHealth;
  healthDetail: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ConnectionProfileUpsert = {
  scopeKind: string;
  scopeKey: string;
  ownerPlugin: string;
  profileKey: string;
  resourceType: string;
  config?: Record<string, unknown>;
  enabled?: boolean;
};

export type ManagedResourceScope = {
  scopeKind: string;
  scopeKey: string;
};

export type ConnectionHealthTestDescriptor = {
  command: string;
  label?: string;
};

export type ConnectionReconnectDescriptor = {
  command: string;
  label?: string;
};

/** Signed provider-owned, non-secret Connection catalogue presentation metadata. */
export type ConnectionCatalogueDescriptor = {
  category: string;
  providerName: string;
  icon?: string | null;
  documentationUrl?: string | null;
};

export type ConnectionTypeDescriptor = {
  key: string;
  title: string;
  description?: string;
  catalogue?: ConnectionCatalogueDescriptor | null;
  transport: "http" | "sftp" | "smtp" | "oauth" | string;
  capabilities: string[];
  configSchema: Record<string, unknown>;
  secretSchema: Record<string, unknown>;
  /** Exact plugin-owned secret JSON credential bundle identities. */
  oauthApplication?: {
    credentialsVariable: string;
    regionVariables: Record<string, string>;
    regionDiscovery?: {
      authorizationRegion: string;
      callbackRegionParameter: string;
      callbackIssuerParameter: string;
    };
    regionPolicies: Record<
      string,
      {
        authorizationUrl: string;
        tokenUrl: string;
        resourceOrigin: string;
        authorizationScheme: string;
        scopes: string[];
        scopeSeparator: " " | ",";
        tokenParameterLocation: "form" | "query";
        authorizationParams: Record<string, string>;
      }
    >;
  } | null;
  healthTest?: ConnectionHealthTestDescriptor | null;
  reconnect?: ConnectionReconnectDescriptor | null;
};

export type ConnectionCommandResult = {
  ok: boolean;
};

export type ManagedResourceUsageReference = {
  contributor: string;
  referenceKind: string;
  referenceId: string;
  title: string;
  detail?: string | null;
  active: boolean;
  metadata: Record<string, unknown>;
};

export type ManagedResourceUsageReport = {
  resourceKind: string;
  resourceId: string;
  referenceCount: number;
  activeReferenceCount: number;
  references: ManagedResourceUsageReference[];
};

export type ManagedResourceDefaultBinding = {
  pid: string;
  scopeKind: string;
  scopeKey: string;
  bindingKey: string;
  resourceKind: string;
  resourceId: string;
  resourceType: string;
  resourceCapabilities: string[];
  revision: number;
  createdAt: string;
  updatedAt: string;
};

/** OAuth grants are host-owned; clients only receive short-lived redirect URLs and metadata. */
export type OAuthConnectionStart = {
  authorizationUrl: string;
  expiresInSeconds: number;
};
export type OAuthConnectionStatus = {
  state: "connected" | "disconnected" | "expired" | "reauthorization_required";
  expiresAt: string | null;
  refreshable: boolean;
};
