import type { PluginApiClient, PluginApiRequestOptions } from "./types";

/**
 * Field kinds supported by Plugmatica object-resource entity schemas.
 */
export type PluginEntityFieldKind =
  | "id"
  | "string"
  | "integer"
  | "number"
  | "boolean"
  | "date"
  | "date_time"
  | "json"
  | "blob_ref"
  | "entity_ref";

/**
 * Sensitivity levels attached to object-resource fields.
 */
export type PluginEntityFieldSensitivity = "normal" | "sensitive" | "secret";

/**
 * One effective entity field after owner and augmentation schemas have been merged.
 */
export type EffectiveEntityField = {
  /**
   * Stable field/remote/contribution name.
   */
  name: string;
  /**
   * Plugin that owns the effective field definition.
   */
  ownerPlugin: string;
  /**
   * Whether the field originates from the base entity or an augmentation.
   */
  ownerKind: "entity" | "augmentation";
  /**
   * Entity or augmentation key that owns the field.
   */
  ownerKey: string;
  /**
   * Effective field descriptor and access metadata.
   */
  descriptor: {
    name: string;
    kind: PluginEntityFieldKind;
    nullable: boolean;
    id: boolean;
    indexed: boolean;
    /** Target entity metadata for entity_ref fields. */
    entityRef?: { plugin: string; entity: string } | null;
    access: {
      sensitivity: PluginEntityFieldSensitivity;
      readCapability?: string | null;
      writeCapability?: string | null;
    };
  };
};

/**
 * One augmentation included in an effective entity schema.
 */
export type EffectiveEntityAugmentation = {
  /**
   * Plugin identifier or plugin identity associated with this value.
   */
  plugin: string;
  /**
   * Stable entity augmentation or contribution key.
   */
  key: string;
  /**
   * Schema version associated with this entity value/definition.
   */
  schemaVersion: number;
  /**
   * Augmentation depth from the base entity.
   */
  depth: number;
  /**
   * Generated/normalized target identifying what this extension or augmentation applies to.
   */
  target:
    | { kind: "entity"; plugin: string; entity: string }
    | { kind: "augmentation"; plugin: string; augmentation: string };
};

/**
 * Effective object-resource schema returned by the runtime for an entity.
 */
export type EffectiveEntitySchema = {
  /**
   * Plugin identifier or plugin identity associated with this value.
   */
  plugin: string;
  /**
   * Entity resource name.
   */
  entity: string;
  /**
   * Schema version associated with this entity value/definition.
   */
  schemaVersion: number;
  /**
   * Revision fingerprint for the effective merged entity shape.
   */
  shapeRevision: string;
  /**
   * Fields included in the effective entity schema/export.
   */
  fields: EffectiveEntityField[];
  /**
   * Augmentations included in the effective entity schema.
   */
  augmentations: EffectiveEntityAugmentation[];
};

/**
 * Entity value plus optimistic-concurrency and schema metadata.
 */
export type EntityEnvelope<T> = {
  /**
   * Entity or provider value represented by this result.
   */
  value: T;
  /**
   * Optimistic-concurrency revision of the entity.
   */
  revision: number;
  /**
   * Schema version associated with this entity value/definition.
   */
  schemaVersion: number;
};

/**
 * Paginated entity-list response returned by object-resource APIs.
 */
export type EntityListResponse<T> = {
  /**
   * Items returned by this paginated/preview result.
   */
  items: EntityEnvelope<T>[];
  /**
   * Cursor for the next page, or `null` when there is no next page.
   */
  nextCursor: string | null;
};

/**
 * Pagination options for listing object-resource entities.
 */
export type EntityListOptions = {
  /**
   * Maximum number of items/rows to return.
   */
  limit?: number;
  /**
   * Cursor identifying the next entity-list page.
   */
  cursor?: string | number | null;
};

/**
 * Optimistic-concurrency update request for one entity.
 */
export type EntityUpdate<T> = {
  /**
   * Entity revision that must still be current for the write to succeed.
   */
  expectedRevision: number;
  /**
   * Partial entity fields to update.
   */
  patch: Partial<T>;
};

/**
 * Filter expression applied by object-resource list/export operations.
 */
export type EntityFilterOperator =
  "eq" | "in" | "contains" | "startsWith" | "endsWith" | "gt" | "lt";

export type EntityFilter = {
  /**
   * Entity field referenced by this filter/error.
   */
  field: string;
  /**
   * Indexed filter operator. Omitted values preserve equality semantics.
   */
  operator?: EntityFilterOperator;
  /**
   * Indexed filter value. `in` requires a non-empty array. Legacy equality
   * arrays retain any-of semantics; separate filters are ANDed.
   */
  value: unknown;
};

/**
 * Public bulk modes available to plugin/frontend code.
 *
 * `restore` is intentionally absent. Trusted restore is a host/platform-admin
 * capability and must not be exposed through the plugin SDK.
 */
export type EntityBulkMode = "full" | "validated";

/**
 * One create row submitted to the immediate bulk-write API.
 */
export type EntityBulkCreateRow<T> = {
  /**
   * Optional caller-supplied row identifier echoed in results/errors.
   */
  clientRowId?: string;
  /**
   * Entity or provider value represented by this result.
   */
  value: Partial<T>;
};

/**
 * One update row submitted to the immediate bulk-write API.
 */
export type EntityBulkUpdateRow<T> = {
  /**
   * Optional caller-supplied row identifier echoed in results/errors.
   */
  clientRowId?: string;
  /**
   * Persistent entity identifier.
   */
  pid: string;
  /**
   * Entity revision that must still be current for the write to succeed.
   */
  expectedRevision: number;
  /**
   * Partial entity fields to update.
   */
  patch: Partial<T>;
};

/**
 * Immediate bounded bulk-write request for create or update operations.
 */
export type EntityBulkWriteRequest<T> =
  | {
      mode: "validated";
      writeMode: "create";
      rows: EntityBulkCreateRow<T>[];
    }
  | {
      mode: "full";
      writeMode: "create";
      rows: EntityBulkCreateRow<T>[];
    }
  | {
      mode: "full";
      writeMode: "update";
      rows: EntityBulkUpdateRow<T>[];
    };

/**
 * Successful row result returned by an immediate bulk write.
 */
export type EntityBulkRowResult = {
  /**
   * Zero-based input row index.
   */
  index: number;
  /**
   * Optional caller-supplied row identifier echoed in results/errors.
   */
  clientRowId?: string | null;
  /**
   * Persistent entity identifier.
   */
  pid: string;
  /**
   * Optimistic-concurrency revision of the entity.
   */
  revision: number;
  /**
   * Schema version associated with this entity value/definition.
   */
  schemaVersion: number;
};

/**
 * Validation or write error associated with one bulk/import row.
 */
export type EntityBulkRowError = {
  /**
   * Zero-based input row index.
   */
  index: number;
  /**
   * Optional caller-supplied row identifier echoed in results/errors.
   */
  clientRowId?: string | null;
  /**
   * Entity field referenced by this filter/error.
   */
  field?: string | null;
  /**
   * Stable machine-readable code.
   */
  code: string;
  /**
   * Human-readable diagnostic/error message.
   */
  message: string;
  /**
   * Optional structured diagnostic details.
   */
  details?: unknown;
};

/**
 * Aggregate and per-row result returned by an immediate bulk write.
 */
export type EntityBulkWriteResponse = {
  /**
   * Selected execution/import/session mode.
   */
  mode: EntityBulkMode;
  /**
   * Whether rows create new entities or update existing entities.
   */
  writeMode: "create" | "update";
  /**
   * Number of rows received by the bulk operation.
   */
  received: number;
  /**
   * Number of rows written successfully.
   */
  succeeded: number;
  /**
   * Number of rows that failed validation or writing.
   */
  failed: number;
  /**
   * Rows included in the bulk request/result.
   */
  rows: EntityBulkRowResult[];
  /**
   * Validation/write errors associated with this result.
   */
  errors: EntityBulkRowError[];
};

/**
 * File formats accepted by staged entity imports.
 */
export type EntityImportFormat = "csv" | "ndjson";

/**
 * Lifecycle states reported for a staged entity import.
 */
export type EntityImportStatus =
  | "created"
  | "uploading"
  | "uploaded"
  | "validating"
  | "ready"
  | "committing"
  | "completed"
  | "failed"
  | "cancelled";

/**
 * CSV parsing options for a staged entity import.
 */
export type EntityImportCsvOptions = {
  /**
   * Has header associated with this entity import csv options.
   */
  hasHeader?: boolean;
  /**
   * CSV field delimiter.
   */
  delimiter?: string;
  /**
   * CSV quote character.
   */
  quote?: string;
  /**
   * Null values associated with this entity import csv options.
   */
  nullValues?: string[];
};

/**
 * Request used to create a staged entity-import job.
 */
export type EntityImportCreateRequest =
  | {
      mode: "validated";
      writeMode: "create";
      format: EntityImportFormat;
      fileName?: string;
      fieldMap?: Record<string, string>;
      csv?: EntityImportCsvOptions;
      chunkRows?: number;
    }
  | {
      mode: "full";
      writeMode: "create" | "update";
      format: EntityImportFormat;
      fileName?: string;
      fieldMap?: Record<string, string>;
      csv?: EntityImportCsvOptions;
      chunkRows?: number;
    };

/**
 * Current state and counters for a staged entity-import job.
 */
export type EntityImportJob = {
  /**
   * Persistent entity identifier.
   */
  pid: string;
  /**
   * Plugin identifier or plugin identity associated with this value.
   */
  plugin: string;
  /**
   * Entity resource name.
   */
  entity: string;
  /**
   * Selected execution/import/session mode.
   */
  mode: EntityBulkMode;
  /**
   * Whether rows create new entities or update existing entities.
   */
  writeMode: "create" | "update";
  /**
   * Import/export file format.
   */
  format: EntityImportFormat;
  /**
   * Resolution/job/runtime status.
   */
  status: EntityImportStatus;
  /**
   * Suggested/source file name.
   */
  fileName: string | null;
  /**
   * Total size of the import source in bytes.
   */
  sourceBytes: number;
  /**
   * Number of source bytes uploaded so far.
   */
  uploadedBytes: number;
  /**
   * Total parsed/exportable row count when known.
   */
  totalRows: number;
  /**
   * Number of import rows processed so far.
   */
  processedRows: number;
  /**
   * Number of import rows that passed validation.
   */
  validRows: number;
  /**
   * Number of import rows that failed validation.
   */
  invalidRows: number;
  /**
   * Number of entities created by the import.
   */
  createdRows: number;
  /**
   * Number of entities updated by the import.
   */
  updatedRows: number;
  /**
   * Number of rows that failed during import.
   */
  failedRows: number;
  /**
   * Job-level failure message, or `null` when no job failure is recorded.
   */
  errorMessage: string | null;
  /**
   * ISO timestamp when the job was created.
   */
  createdAt: string;
  /**
   * ISO timestamp when the job was last updated.
   */
  updatedAt: string;
  /**
   * ISO timestamp when the job reached a terminal state, or `null` while active.
   */
  completedAt: string | null;
};

/**
 * One parsed row returned by an import preview.
 */
export type EntityImportPreviewRow<T> = {
  /**
   * Source row number represented by this preview entry.
   */
  row: number;
  /**
   * Entity or provider value represented by this result.
   */
  value: Partial<T> | null;
  /**
   * Validation/write errors associated with this result.
   */
  errors: EntityBulkRowError[];
};

/**
 * Paginated preview of parsed rows from a staged entity import.
 */
export type EntityImportPreview<T> = {
  /**
   * Items returned by this paginated/preview result.
   */
  items: EntityImportPreviewRow<T>[];
  /**
   * Offset for the next preview page, or `null` when complete.
   */
  nextOffset: number | null;
};

/**
 * Byte-level progress reported while uploading an import source.
 */
export type EntityImportUploadProgress = {
  /**
   * Number of source bytes uploaded so far.
   */
  uploadedBytes: number;
  /**
   * Total upload size in bytes.
   */
  totalBytes: number;
  /**
   * Upload completion fraction from 0 to 1.
   */
  fraction: number;
};

/**
 * Options controlling chunked upload of an import source.
 */
export type EntityImportUploadOptions = {
  /**
   * Maximum bytes sent in each browser upload request.
   */
  chunkBytes?: number;
  /**
   * Suggested/source file name.
   */
  fileName?: string;
  /**
   * Abort signal cancelled when the owning runtime scope becomes stale.
   */
  signal?: AbortSignal;
  /**
   * Callback invoked after each successfully uploaded chunk.
   *
   * @param progress Updated upload progress after one chunk completes.
   */
  onProgress?: (progress: EntityImportUploadProgress) => void;
};

/**
 * Pagination options for an import preview.
 */
export type EntityImportPreviewOptions = {
  /**
   * Zero-based preview row offset.
   */
  offset?: number;
  /**
   * Maximum number of items/rows to return.
   */
  limit?: number;
};

/**
 * File formats supported by staged entity exports.
 */
export type EntityExportFormat = "csv" | "ndjson";

/**
 * Lifecycle states reported for a staged entity export.
 */
export type EntityExportStatus =
  "queued" | "exporting" | "completed" | "failed" | "cancelled";

/**
 * Request used to create a staged entity-export job.
 */
export type EntityExportCreateRequest = {
  /**
   * Import/export file format.
   */
  format: EntityExportFormat;
  /**
   * Entity filters applied to the export.
   */
  filters?: EntityFilter[];
  /**
   * Fields included in the effective entity schema/export.
   */
  fields?: string[];
  /**
   * Whether Plugmatica metadata columns are included in the export.
   */
  includeMetadata?: boolean;
  /**
   * Suggested/source file name.
   */
  fileName?: string;
  /**
   * Rows processed per server-side chunk.
   */
  chunkRows?: number;
};

/**
 * Current state and counters for a staged entity-export job.
 */
export type EntityExportJob = {
  /**
   * Persistent entity identifier.
   */
  pid: string;
  /**
   * Plugin identifier or plugin identity associated with this value.
   */
  plugin: string;
  /**
   * Entity resource name.
   */
  entity: string;
  /**
   * Import/export file format.
   */
  format: EntityExportFormat;
  /**
   * Resolution/job/runtime status.
   */
  status: EntityExportStatus;
  /**
   * Suggested/source file name.
   */
  fileName: string | null;
  /**
   * Total parsed/exportable row count when known.
   */
  totalRows: number | null;
  /**
   * Number of entity rows written to the export so far.
   */
  exportedRows: number;
  /**
   * Current size of the generated export in bytes.
   */
  outputBytes: number;
  /**
   * Job-level failure message, or `null` when no job failure is recorded.
   */
  errorMessage: string | null;
  /**
   * ISO timestamp when the job was created.
   */
  createdAt: string;
  /**
   * ISO timestamp when the job was last updated.
   */
  updatedAt: string;
  /**
   * ISO timestamp when the job reached a terminal state, or `null` while active.
   */
  completedAt: string | null;
};

/**
 * Runtime-owned reference to another Plugmatica entity.
 *
 * Plugin code normally obtains these through an entity reference field rather
 * than naming the target plugin/entity directly.
 */
export type EntityReference = {
  plugin: string;
  entity: string;
  pid: string;
};

/** Human-readable projection returned for an EntityRef field. */
export type EntityReferenceOption = {
  reference: EntityReference;
  label: string;
};

/** Search options for an EntityRef field declared by the current plugin. */
export type EntityReferenceSearchOptions = {
  text?: string;
  limit?: number;
  cursor?: string | null;
};

/** Batch response for resolving existing EntityRef PIDs. */
export type EntityReferenceResolveResponse = {
  items: EntityReferenceOption[];
};

/** One bounded search page for an EntityRef field. */
export type EntityReferenceSearchResponse = {
  items: EntityReferenceOption[];
  nextCursor: string | null;
  /** Runtime-derived primary display field, when one is available. */
  displayField: string | null;
  /** Runtime-derived indexed string fields used for generic reference search. */
  searchFields: string[];
};

/**
 * Read-only resolver for one EntityRef field owned by the current plugin.
 *
 * The browser supplies only the owning entity and field. The runtime resolves
 * the target plugin/entity from the effective entity schema, preserving plugin
 * isolation and avoiding direct knowledge of another plugin.
 */
export type OwnerEntityReferenceClient = {
  search(
    options?: EntityReferenceSearchOptions,
    requestOptions?: PluginApiRequestOptions,
  ): Promise<EntityReferenceSearchResponse>;
  resolve(
    pid: string,
    requestOptions?: PluginApiRequestOptions,
  ): Promise<EntityReferenceOption>;
  resolveMany(
    pids: readonly string[],
    requestOptions?: PluginApiRequestOptions,
  ): Promise<EntityReferenceOption[]>;
};

/**
 * Object-resource client for an entity owned by the current plugin.
 */
export type OwnerEntityClient<T extends Record<string, unknown>> = {
  /**
   * Follow one EntityRef field declared by this owned entity. The target is
   * resolved by the runtime from entity metadata; callers do not name another
   * plugin or target entity.
   */
  reference(field: string): OwnerEntityReferenceClient;
  /**
   * Load the effective merged schema for this entity.
   *
   * @param requestOptions Optional transport request settings.
   * @returns Effective schema after owner/dependency contributions and runtime policy are applied.
   */
  schema(
    requestOptions?: PluginApiRequestOptions,
  ): Promise<EffectiveEntitySchema>;
  /**
   * List entities owned by the current plugin.
   *
   * @param options Entity pagination/filter options.
   * @param requestOptions Optional transport request settings.
   * @returns Page of entity envelopes plus pagination metadata.
   */
  list(
    options?: EntityListOptions,
    requestOptions?: PluginApiRequestOptions,
  ): Promise<EntityListResponse<T>>;
  /**
   * Load one owned entity by persistent identifier.
   *
   * @param pid Persistent entity identifier.
   * @param requestOptions Optional transport request settings.
   * @returns Entity envelope containing the value, persistent identifier and revision.
   */
  get(
    pid: string,
    requestOptions?: PluginApiRequestOptions,
  ): Promise<EntityEnvelope<T>>;
  /**
   * Create one entity value.
   *
   * @param value Input value to normalize/convert.
   * @returns Created entity envelope including its assigned identifier and revision.
   */
  create(value: Partial<T>): Promise<EntityEnvelope<T>>;
  /**
   * Update one entity using optimistic concurrency.
   *
   * @param pid Persistent entity identifier.
   * @param update Patch and expected revision for the entity update.
   * @returns Updated entity envelope at the new revision.
   */
  update(pid: string, update: EntityUpdate<T>): Promise<EntityEnvelope<T>>;
  /**
   * Delete one entity using optimistic concurrency.
   *
   * @param pid Persistent entity identifier.
   * @param expectedRevision Current entity revision required for optimistic concurrency.
   * @returns Confirmation containing the deleted persistent identifier.
   */
  delete(
    pid: string,
    expectedRevision: number,
  ): Promise<{ deleted: true; pid: string }>;

  /** Immediate bounded bulk write. Large files should use staged imports. */
  /**
   * @param request Request payload/options for this operation.
   * @returns Per-row bulk-write outcome and aggregate counts.
   */
  bulkWrite(
    request: EntityBulkWriteRequest<T>,
  ): Promise<EntityBulkWriteResponse>;

  /**
   * Create a staged import job.
   *
   * @param request Request payload/options for this operation.
   * @returns Newly created staged import job.
   */
  createImport(request: EntityImportCreateRequest): Promise<EntityImportJob>;
  /**
   * Upload the source content for a staged import job.
   *
   * @param pid Persistent entity identifier.
   * @param source Blob/File containing the staged import source.
   * @param options Chunking, file-name, cancellation and progress settings.
   * @returns Import job state after the source upload completes.
   */
  uploadImport(
    pid: string,
    source: Blob,
    options?: EntityImportUploadOptions,
  ): Promise<EntityImportJob>;
  /**
   * Load the current state of a staged import job.
   *
   * @param pid Persistent entity identifier.
   * @returns Current staged import job state.
   */
  getImport(pid: string): Promise<EntityImportJob>;
  /**
   * Preview parsed/validated rows from a staged import.
   *
   * @param pid Persistent entity identifier.
   * @param options Preview pagination settings.
   * @returns Preview rows, validation information and preview pagination metadata.
   */
  previewImport(
    pid: string,
    options?: EntityImportPreviewOptions,
  ): Promise<EntityImportPreview<T>>;
  /**
   * Run server-side validation for a staged import.
   *
   * @param pid Persistent entity identifier.
   * @returns Import job after server-side validation has run.
   */
  validateImport(pid: string): Promise<EntityImportJob>;
  /**
   * Commit a validated staged import.
   *
   * @param pid Persistent entity identifier.
   * @returns Import job after the commit request has been accepted/applied.
   */
  commitImport(pid: string): Promise<EntityImportJob>;
  /**
   * Cancel a staged import that has not completed.
   *
   * @param pid Persistent entity identifier.
   * @returns Import job after cancellation is requested.
   */
  cancelImport(pid: string): Promise<EntityImportJob>;
  /**
   * Download the row-error artifact for a staged import.
   *
   * @param pid Persistent entity identifier.
   * @returns Blob containing the generated import row-error artifact.
   */
  downloadImportErrors(pid: string): Promise<Blob>;

  /**
   * Create a staged entity export job.
   *
   * @param request Request payload/options for this operation.
   * @returns Newly created staged export job.
   */
  createExport(request: EntityExportCreateRequest): Promise<EntityExportJob>;
  /**
   * Load the current state of a staged export job.
   *
   * @param pid Persistent entity identifier.
   * @returns Current staged export job state.
   */
  getExport(pid: string): Promise<EntityExportJob>;
  /**
   * Cancel a staged export that has not completed.
   *
   * @param pid Persistent entity identifier.
   * @returns Export job after cancellation is requested.
   */
  cancelExport(pid: string): Promise<EntityExportJob>;
  /**
   * Download the completed export artifact.
   *
   * @param pid Persistent entity identifier.
   * @returns Blob containing the completed export artifact.
   */
  downloadExport(pid: string): Promise<Blob>;
};

/**
 * Read-only object-resource client for an entity exposed by a declared plugin dependency.
 */
export type DependencyEntityClient<T extends Record<string, unknown>> = {
  /**
   * Load the effective merged schema exposed by the dependency entity.
   *
   * @param requestOptions Optional transport request settings.
   * @returns Effective schema after owner/dependency contributions and runtime policy are applied.
   */
  schema(
    requestOptions?: PluginApiRequestOptions,
  ): Promise<EffectiveEntitySchema>;
  /**
   * List entities exposed by the declared dependency.
   *
   * @param options Entity pagination/filter options.
   * @param requestOptions Optional transport request settings.
   * @returns Page of entity envelopes plus pagination metadata.
   */
  list(
    options?: EntityListOptions,
    requestOptions?: PluginApiRequestOptions,
  ): Promise<EntityListResponse<T>>;
  /**
   * Load one dependency entity by persistent identifier.
   *
   * @param pid Persistent entity identifier.
   * @param requestOptions Optional transport request settings.
   * @returns Entity envelope containing the value, persistent identifier and revision.
   */
  get(
    pid: string,
    requestOptions?: PluginApiRequestOptions,
  ): Promise<EntityEnvelope<T>>;
};

const DEFAULT_UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024;

/**
 * Create an object-resource client for an entity owned by the current plugin.
 *
 * @param api Plugin-scoped API client.
 * @param entity Entity resource name.
 * @returns Entity client scoped to the current plugin owner route.
 * @example
 * ```ts
 * const api = usePluginApi();
 * const customers = ownerEntity<Customer>(api, "customer");
 * const page = await customers.list({ limit: 50 });
 * ```
 */
export function ownerEntity<T extends Record<string, unknown>>(
  api: PluginApiClient,
  entity: string,
): OwnerEntityClient<T> {
  const base = `/_entities/${segment(entity)}`;
  const importsBase = `${base}/_imports`;
  const exportsBase = `${base}/_exports`;

  return {
    reference: (field) => ownerEntityReference(api, base, field),
    schema: (requestOptions) =>
      api.get<EffectiveEntitySchema>(`${base}/_schema`, requestOptions),
    list: (options, requestOptions) =>
      api.get<EntityListResponse<T>>(
        `${base}${pageQuery(options)}`,
        requestOptions,
      ),
    get: (pid, requestOptions) =>
      api.get<EntityEnvelope<T>>(`${base}/${segment(pid)}`, requestOptions),
    create: (value) => api.post<EntityEnvelope<T>>(base, { value }),
    update: (pid, update) =>
      api.patch<EntityEnvelope<T>>(`${base}/${segment(pid)}`, update),
    delete: (pid, expectedRevision) => {
      const query = new URLSearchParams({
        expectedRevision: String(expectedRevision),
      });
      return api.delete<{ deleted: true; pid: string }>(
        `${base}/${segment(pid)}?${query.toString()}`,
      );
    },

    bulkWrite: (request) =>
      api.post<EntityBulkWriteResponse>(`${base}/_bulk`, request),

    createImport: (request) => api.post<EntityImportJob>(importsBase, request),

    uploadImport: (pid, source, options) =>
      uploadImportSource(
        api,
        `${importsBase}/${segment(pid)}/content`,
        source,
        options,
      ),

    getImport: (pid) =>
      api.get<EntityImportJob>(`${importsBase}/${segment(pid)}`),

    previewImport: (pid, options) =>
      api.get<EntityImportPreview<T>>(
        `${importsBase}/${segment(pid)}/preview${previewQuery(options)}`,
      ),

    validateImport: (pid) =>
      api.post<EntityImportJob>(`${importsBase}/${segment(pid)}/validate`),

    commitImport: (pid) =>
      api.post<EntityImportJob>(`${importsBase}/${segment(pid)}/commit`),

    cancelImport: (pid) =>
      api.post<EntityImportJob>(`${importsBase}/${segment(pid)}/cancel`),

    downloadImportErrors: (pid) =>
      api.getBlob(`${importsBase}/${segment(pid)}/errors`),

    createExport: (request) => api.post<EntityExportJob>(exportsBase, request),

    getExport: (pid) =>
      api.get<EntityExportJob>(`${exportsBase}/${segment(pid)}`),

    cancelExport: (pid) =>
      api.post<EntityExportJob>(`${exportsBase}/${segment(pid)}/cancel`),

    downloadExport: (pid) =>
      api.getBlob(`${exportsBase}/${segment(pid)}/content`),
  };
}

/**
 * Create a read-only object-resource client for an entity exposed by a declared plugin dependency.
 *
 * @param api Plugin-scoped API client.
 * @param plugin Dependency plugin identifier.
 * @param entity Entity resource name.
 * @returns Read-only entity client scoped to the declared dependency route.
 * @example
 * ```ts
 * const api = usePluginApi();
 * const customers = dependencyEntity<Customer>(
 *   api,
 *   "plugmatica.customer",
 *   "customer",
 * );
 * const customer = await customers.get(customerPid);
 * ```
 */
export function dependencyEntity<T extends Record<string, unknown>>(
  api: PluginApiClient,
  plugin: string,
  entity: string,
): DependencyEntityClient<T> {
  const base = `/_dependencies/${segment(plugin)}/entities/${segment(entity)}`;
  return {
    schema: (requestOptions) =>
      api.get<EffectiveEntitySchema>(`${base}/_schema`, requestOptions),
    list: (options, requestOptions) =>
      api.get<EntityListResponse<T>>(
        `${base}${pageQuery(options)}`,
        requestOptions,
      ),
    get: (pid, requestOptions) =>
      api.get<EntityEnvelope<T>>(`${base}/${segment(pid)}`, requestOptions),
  };
}

function ownerEntityReference(
  api: PluginApiClient,
  ownerBase: string,
  field: string,
): OwnerEntityReferenceClient {
  const base = `${ownerBase}/_references/${segment(field)}`;
  return {
    search: (options, requestOptions) =>
      api.get<EntityReferenceSearchResponse>(
        `${base}${referenceSearchQuery(options)}`,
        requestOptions,
      ),
    resolve: (pid, requestOptions) =>
      api.get<EntityReferenceOption>(`${base}/${segment(pid)}`, requestOptions),
    resolveMany: (pids, requestOptions) =>
      api
        .post<EntityReferenceResolveResponse>(
          `${base}/_resolve`,
          { pids: [...pids] },
          requestOptions,
        )
        .then((response) => response.items),
  };
}

function referenceSearchQuery(options?: EntityReferenceSearchOptions): string {
  if (!options) return "";
  const query = new URLSearchParams();
  const text = options.text?.trim();
  if (text) query.set("q", text);
  if (options.limit != null) query.set("limit", String(options.limit));
  if (options.cursor) query.set("cursor", options.cursor);
  const encoded = query.toString();
  return encoded ? `?${encoded}` : "";
}

async function uploadImportSource(
  api: PluginApiClient,
  path: string,
  source: Blob,
  options?: EntityImportUploadOptions,
): Promise<EntityImportJob> {
  if (source.size <= 0) {
    throw new Error("Import source cannot be empty.");
  }

  const chunkBytes = options?.chunkBytes ?? DEFAULT_UPLOAD_CHUNK_BYTES;
  if (!Number.isSafeInteger(chunkBytes) || chunkBytes <= 0) {
    throw new Error("Import upload chunkBytes must be a positive integer.");
  }

  const sourceName = options?.fileName ?? blobName(source);
  let offset = 0;
  let job: EntityImportJob | null = null;

  while (offset < source.size) {
    if (options?.signal?.aborted) {
      throw abortError();
    }

    const endExclusive = Math.min(offset + chunkBytes, source.size);
    const chunk = source.slice(offset, endExclusive, source.type);
    const headers = new Headers();
    headers.set(
      "Content-Range",
      `bytes ${offset}-${endExclusive - 1}/${source.size}`,
    );
    headers.set("Content-Type", source.type || "application/octet-stream");
    if (sourceName) {
      headers.set("X-Upload-Filename", encodeURIComponent(sourceName));
    }

    const requestOptions: PluginApiRequestOptions = {
      headers,
      signal: options?.signal,
    };

    job = await api.put<EntityImportJob>(path, chunk, requestOptions);
    offset = endExclusive;

    options?.onProgress?.({
      uploadedBytes: offset,
      totalBytes: source.size,
      fraction: offset / source.size,
    });
  }

  if (!job) {
    throw new Error("Import upload completed without a job response.");
  }

  return job;
}

function blobName(source: Blob): string | undefined {
  if (typeof File !== "undefined" && source instanceof File) {
    return source.name;
  }
  return undefined;
}

function abortError(): Error {
  if (typeof DOMException !== "undefined") {
    return new DOMException("Import upload aborted.", "AbortError");
  }
  return new Error("Import upload aborted.");
}

function pageQuery(options?: EntityListOptions): string {
  const query = new URLSearchParams();
  if (options?.limit != null) {
    query.set("limit", String(options.limit));
  }
  if (options?.cursor != null && String(options.cursor).trim()) {
    query.set("cursor", String(options.cursor));
  }
  const encoded = query.toString();
  return encoded ? `?${encoded}` : "";
}

function previewQuery(options?: EntityImportPreviewOptions): string {
  const query = new URLSearchParams();
  if (options?.offset != null) {
    query.set("offset", String(options.offset));
  }
  if (options?.limit != null) {
    query.set("limit", String(options.limit));
  }
  const encoded = query.toString();
  return encoded ? `?${encoded}` : "";
}

function segment(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error("Plugin entity path segment cannot be empty.");
  }
  return encodeURIComponent(trimmed);
}
