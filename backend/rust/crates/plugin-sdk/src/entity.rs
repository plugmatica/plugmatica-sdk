use crate::{Error, Result};
use plugmatica_protocol::{EntityAugmentationDescriptor, EntityDescriptor, StoredEntityWire};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::Value;
use std::{collections::BTreeMap, fmt, marker::PhantomData};

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq, Hash)]
#[serde(transparent)]
/// Public SDK type for plugin ID.
pub struct PluginId(pub String);

impl PluginId {
    /// An empty id asks the host to allocate a stable entity PID on create.
    pub fn new() -> Self {
        Self(String::new())
    }

    /// From string.
    pub fn from_string(value: impl Into<String>) -> Self {
        Self(value.into())
    }

    /// Derive an owner-controlled UUID v5 for one logical durable effect.
    ///
    /// Pass a stable, plugin-specific namespace and a stable key from the
    /// source event, submission or schedule. The host's unique entity identity
    /// is what prevents duplicate creates; deriving an ID alone does **not**
    /// atomically claim work or make external side effects exactly-once.
    /// Keep both strings unchanged across retries and subsequent releases.
    pub fn deterministic(namespace: &str, key: &str) -> Self {
        Self(
            uuid::Uuid::new_v5(
                &uuid::Uuid::NAMESPACE_URL,
                format!("{namespace}/{key}").as_bytes(),
            )
            .to_string(),
        )
    }

    /// Returns str for this value.
    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// Returns whether the value is unassigned.
    pub fn is_unassigned(&self) -> bool {
        self.0.trim().is_empty()
    }
}

impl fmt::Display for PluginId {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.0)
    }
}

/// Contract implemented by plugin entity integrations.
pub trait PluginEntity: Serialize + DeserializeOwned + Clone + 'static {
    /// Returns the managed-entity descriptor exported to the Plugmatica runtime.
    fn descriptor() -> EntityDescriptor;

    /// Separates host-encrypted secret fields from ordinary entity JSON.
    fn split_for_storage(&self) -> Result<(Value, BTreeMap<String, Value>)>;

    /// Rehydrates owner-only secrets returned by the host into the typed entity.
    fn merge_from_storage(data: Value, secrets: BTreeMap<String, Value>) -> Result<Self>;
}

/// A typed field fragment contributed to an existing entity contract.
///
/// Augmentations do not own identity, scope or CRUD lifecycle. Their fields are
/// composed by the host into the target entity's effective shape for the active
/// execution scope. A derive macro can implement this trait without changing
/// the registry/runtime contract.
pub trait PluginEntityAugmentation: Serialize + DeserializeOwned + Clone + 'static {
    /// Returns the augmentation descriptor composed into the target entity contract.
    fn descriptor() -> EntityAugmentationDescriptor;
}

#[derive(Clone, Debug)]
/// Public SDK type for stored entity.
pub struct StoredEntity<E> {
    /// Persistent entity identifier.
    pub pid: PluginId,
    /// Optimistic-concurrency revision.
    pub revision: i64,
    /// Payload value.
    pub value: E,
}

impl<E: PluginEntity> StoredEntity<E> {
    pub(crate) fn from_wire(wire: StoredEntityWire) -> Result<Self> {
        let value = E::merge_from_storage(wire.data, wire.secrets)?;
        Ok(Self {
            pid: PluginId::from_string(wire.pid),
            revision: wire.revision,
            value,
        })
    }
}

#[derive(Clone, Debug, Default)]
/// Public SDK type for entity query.
pub struct EntityQuery {
    inner: plugmatica_protocol::EntityQuery,
}

impl EntityQuery {
    /// Creates a new value.
    pub fn new() -> Self {
        Self {
            inner: plugmatica_protocol::EntityQuery {
                filters: Vec::new(),
                after_pid: None,
                limit: plugmatica_protocol::ENTITY_QUERY_DEFAULT_LIMIT,
                ..Default::default()
            },
        }
    }

    /// Adds an indexed equality filter to the entity query.
    ///
    /// Scalar values match exactly. Serializing a non-empty array applies
    /// any-of/SQL-IN semantics for that field; separate filters are ANDed.
    pub fn eq<T: Serialize>(mut self, field: impl Into<String>, value: T) -> Result<Self> {
        self.inner.filters.push(plugmatica_protocol::EntityFilter {
            field: field.into(),
            operator: plugmatica_protocol::EntityFilterOperator::Eq,
            value: serde_json::to_value(value)
                .map_err(|error| Error::bad_request("invalid_filter", error.to_string()))?,
        });
        Ok(self)
    }

    /// Continue after the PID returned by the last row of the previous page.
    /// Managed entity list ordering is stable and keyset-based.
    pub fn after_pid(mut self, pid: impl Into<String>) -> Self {
        self.inner.after_pid = Some(pid.into());
        self
    }

    /// Sets the maximum number of entities returned by the query.
    pub fn limit(mut self, limit: u64) -> Self {
        self.inner.limit = limit.min(plugmatica_protocol::ENTITY_QUERY_MAX_LIMIT);
        self
    }

    /// Sets the number of matching entities skipped by the query.
    pub fn offset(mut self, offset: u64) -> Self {
        self.inner.offset = Some(offset);
        self
    }

    /// Adds a text-search constraint to the entity query.
    pub fn search(mut self, fields: Vec<String>, text: impl Into<String>) -> Self {
        self.inner.search = Some(plugmatica_protocol::EntitySearch {
            fields,
            text: text.into(),
        });
        self
    }

    /// Add a custom sort. Sorted managed-entity reads use offset paging, so
    /// opt into the first offset page automatically unless the caller already
    /// selected one. Cursor paging remains invalid if `after_pid` is also set
    /// and will be rejected by the host rather than silently changing meaning.
    pub fn sort(mut self, field: impl Into<String>, descending: bool) -> Self {
        if self.inner.offset.is_none() {
            self.inner.offset = Some(0);
        }
        self.inner.sort.push(plugmatica_protocol::EntitySort {
            field: field.into(),
            descending,
        });
        self
    }

    /// Adds a range constraint to the entity query.
    pub fn range(mut self, range: plugmatica_protocol::EntityRange) -> Self {
        self.inner.ranges.push(range);
        self
    }
    /// Returns the filters currently attached to the entity query.
    pub fn filters(mut self, filters: Vec<plugmatica_protocol::EntityFilter>) -> Self {
        self.inner.filters.extend(filters);
        self
    }
    /// Count only.
    pub fn count_only(mut self) -> Self {
        self.inner.count_only = true;
        self
    }
    /// Group by.
    pub fn group_by(mut self, field: impl Into<String>) -> Self {
        self.inner.group_by = Some(field.into());
        self
    }

    pub(crate) fn into_protocol(self) -> plugmatica_protocol::EntityQuery {
        self.inner
    }
}

/// Finite work allowance for a PID-ordered entity scan. Each host page counts
/// against both limits; neither limit may be zero. A budget is per invocation,
/// not a promise of a database snapshot or a host transaction.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ScanBudget {
    max_rows: u64,
    max_pages: u64,
}

impl ScanBudget {
    /// Bounds the number of rows examined and host page reads performed.
    pub const fn new(max_rows: u64, max_pages: u64) -> Self {
        Self {
            max_rows,
            max_pages,
        }
    }
}

/// Result of a bounded PID scan. `complete` is true only when the host
/// reported that no subsequent matching page exists.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ScanProgress {
    /// Number of rows delivered to the callback during this scan.
    pub scanned: u64,
    /// True only when the host's continuation cursor was exhausted.
    pub complete: bool,
    /// Resume this query via `EntityQuery::after_pid` if incomplete.
    pub next_after_pid: Option<String>,
}

impl ScanProgress {
    /// Reject incomplete aggregations before their partial values are exposed
    /// as exact metrics. The continuation remains available in error details.
    pub fn require_complete(&self) -> Result<()> {
        if self.complete {
            Ok(())
        } else {
            Err(Error::conflict(
                "entity_scan_incomplete",
                "Entity scan budget exhausted; aggregation is incomplete",
            )
            .details(serde_json::json!({
                "scanned": self.scanned,
                "nextAfterPid": self.next_after_pid,
            })))
        }
    }
}

#[derive(Clone)]
/// Public SDK type for repository.
pub struct Repository<E> {
    pub(crate) context: crate::PluginContext,
    pub(crate) _entity: PhantomData<E>,
}

impl<E: PluginEntity> Repository<E> {
    /// Creates a new managed entity record.
    pub fn create(&self, entity: E) -> Result<StoredEntity<E>> {
        let descriptor = E::descriptor();
        let (data, secrets) = entity.split_for_storage()?;
        let response =
            crate::host_abi::host_call(plugmatica_protocol::HostCallRequest::EntityCreate {
                requested_pid: None,
                plugin: self.context.plugin_key().to_string(),
                entity: descriptor.key,
                schema_version: descriptor.schema_version,
                data,
                secrets,
            })?;
        let wire = response
            .entity
            .ok_or_else(|| Error::internal("Host did not return created entity"))?;
        StoredEntity::from_wire(wire)
    }

    /// Reads one managed entity by persistent identifier.
    pub fn get(&self, pid: impl Into<String>) -> Result<Option<StoredEntity<E>>> {
        let descriptor = E::descriptor();
        let response =
            crate::host_abi::host_call(plugmatica_protocol::HostCallRequest::EntityGet {
                plugin: self.context.plugin_key().to_string(),
                entity: descriptor.key,
                pid: pid.into(),
            })?;
        response.entity.map(StoredEntity::from_wire).transpose()
    }

    /// Updates an existing managed entity using optimistic concurrency.
    pub fn update(&self, stored: &StoredEntity<E>) -> Result<StoredEntity<E>> {
        let descriptor = E::descriptor();
        let (data, secrets) = stored.value.split_for_storage()?;
        let response =
            crate::host_abi::host_call(plugmatica_protocol::HostCallRequest::EntityUpdate {
                plugin: self.context.plugin_key().to_string(),
                entity: descriptor.key,
                pid: stored.pid.0.clone(),
                expected_revision: stored.revision,
                schema_version: descriptor.schema_version,
                data,
                secrets,
            })?;
        let wire = response
            .entity
            .ok_or_else(|| Error::internal("Host did not return updated entity"))?;
        StoredEntity::from_wire(wire)
    }

    /// Deletes a managed entity using optimistic concurrency.
    pub fn delete(&self, stored: &StoredEntity<E>) -> Result<()> {
        let descriptor = E::descriptor();
        crate::host_abi::host_call(plugmatica_protocol::HostCallRequest::EntityDelete {
            plugin: self.context.plugin_key().to_string(),
            entity: descriptor.key,
            pid: stored.pid.0.clone(),
            expected_revision: stored.revision,
        })?;
        Ok(())
    }

    /// Lists managed entities matching the supplied query.
    pub fn list(&self, query: EntityQuery) -> Result<Vec<StoredEntity<E>>> {
        let descriptor = E::descriptor();
        let response =
            crate::host_abi::host_call(plugmatica_protocol::HostCallRequest::EntityList {
                plugin: self.context.plugin_key().to_string(),
                entity: descriptor.key,
                query: query.into_protocol(),
            })?;
        response
            .entities
            .unwrap_or_default()
            .into_iter()
            .map(StoredEntity::from_wire)
            .collect()
    }
}

/// Dynamic cross-plugin entity API.
///
/// This exists so a plugin can consume another plugin's automatically exposed
/// entity contract without importing the owner's Rust type. The host still
/// enforces the target entity/operation policy, declared plugin dependency,
/// source-plugin capabilities, actor scopes, and field sensitivity.
#[derive(Clone)]
pub struct ForeignEntityRepository {
    plugin: String,
    entity: String,
}

impl ForeignEntityRepository {
    pub(crate) fn new(plugin: impl Into<String>, entity: impl Into<String>) -> Self {
        Self {
            plugin: plugin.into(),
            entity: entity.into(),
        }
    }

    /// Creates an entity through a foreign entity contract.
    pub fn create(&self, data: Value) -> Result<StoredEntityWire> {
        let response =
            crate::host_abi::host_call(plugmatica_protocol::HostCallRequest::EntityCreate {
                requested_pid: None,
                plugin: self.plugin.clone(),
                entity: self.entity.clone(),
                schema_version: 0,
                data,
                secrets: BTreeMap::new(),
            })?;
        response
            .entity
            .ok_or_else(|| Error::internal("Host did not return created foreign entity"))
    }

    /// Reads one entity through a foreign entity contract.
    pub fn get(&self, pid: impl Into<String>) -> Result<Option<StoredEntityWire>> {
        let response =
            crate::host_abi::host_call(plugmatica_protocol::HostCallRequest::EntityGet {
                plugin: self.plugin.clone(),
                entity: self.entity.clone(),
                pid: pid.into(),
            })?;
        Ok(response.entity)
    }

    /// Requires a foreign entity to exist and be visible to this invocation.
    /// The host still enforces dependency declarations, policy and field
    /// visibility. A syntactically valid `EntityRef` alone never proves this.
    /// Host-denied reads propagate their original error; only a missing result
    /// is mapped to the caller's domain-specific error.
    pub fn require_visible(
        &self,
        pid: impl Into<String>,
        missing: Error,
    ) -> Result<StoredEntityWire> {
        self.get(pid)?.ok_or(missing)
    }

    /// Updates an entity through a foreign entity contract.
    pub fn update(
        &self,
        pid: impl Into<String>,
        expected_revision: i64,
        data: Value,
    ) -> Result<StoredEntityWire> {
        let response =
            crate::host_abi::host_call(plugmatica_protocol::HostCallRequest::EntityUpdate {
                plugin: self.plugin.clone(),
                entity: self.entity.clone(),
                pid: pid.into(),
                expected_revision,
                schema_version: 0,
                data,
                secrets: BTreeMap::new(),
            })?;
        response
            .entity
            .ok_or_else(|| Error::internal("Host did not return updated foreign entity"))
    }

    /// Deletes an entity through a foreign entity contract.
    pub fn delete(&self, pid: impl Into<String>, expected_revision: i64) -> Result<()> {
        crate::host_abi::host_call(plugmatica_protocol::HostCallRequest::EntityDelete {
            plugin: self.plugin.clone(),
            entity: self.entity.clone(),
            pid: pid.into(),
            expected_revision,
        })?;
        Ok(())
    }

    /// Lists entities through a foreign entity contract.
    pub fn list(&self, query: EntityQuery) -> Result<Vec<StoredEntityWire>> {
        let response =
            crate::host_abi::host_call(plugmatica_protocol::HostCallRequest::EntityList {
                plugin: self.plugin.clone(),
                entity: self.entity.clone(),
                query: query.into_protocol(),
            })?;
        Ok(response.entities.unwrap_or_default())
    }
}

/// Rows and metadata returned by the ordinary EntityList host call.
#[derive(Clone, Debug)]
pub struct EntityPage<E> {
    /// Items carried by `EntityPage`.
    pub items: Vec<StoredEntity<E>>,
    /// Total number of matching records when known.
    pub total: u64,
    /// Groups carried by `EntityPage`.
    pub groups: Vec<plugmatica_protocol::EntityCountGroup>,
    /// Next after PID carried by `EntityPage`.
    pub next_after_pid: Option<String>,
}

impl<E: PluginEntity> Repository<E> {
    /// Read a page and the metadata returned by the canonical EntityList host
    /// call. Total counting is opt-in; scans use cursors without repeating
    /// COUNT(*) for every page.
    fn read_page(
        &self,
        query: plugmatica_protocol::EntityQuery,
    ) -> Result<(
        Vec<StoredEntity<E>>,
        plugmatica_protocol::EntityListMetadata,
    )> {
        let response =
            crate::host_abi::host_call(plugmatica_protocol::HostCallRequest::EntityList {
                plugin: self.context.plugin_key().to_string(),
                entity: E::descriptor().key,
                query,
            })?;
        let metadata: plugmatica_protocol::EntityListMetadata = serde_json::from_value(
            response
                .value
                .ok_or_else(|| Error::internal("Host did not return list metadata"))?,
        )
        .map_err(|error| Error::internal(error.to_string()))?;
        let rows = response
            .entities
            .unwrap_or_default()
            .into_iter()
            .map(StoredEntity::from_wire)
            .collect::<Result<Vec<_>>>()?;
        Ok((rows, metadata))
    }

    /// Opt into an exact count. Ordinary list() does not pay for COUNT(*).
    pub fn list_page(&self, query: EntityQuery) -> Result<EntityPage<E>> {
        let mut query = query.into_protocol();
        query.include_total = true;
        let (items, metadata) = self.read_page(query)?;
        Ok(EntityPage {
            items,
            total: metadata
                .total
                .ok_or_else(|| Error::internal("Host did not return requested total"))?,
            groups: metadata.groups,
            next_after_pid: metadata.next_after_pid,
        })
    }

    /// Exact number of matching entities, independent of any page size.
    /// Counting is an owner-only extended read enforced by the host.
    pub fn count(&self, query: EntityQuery) -> Result<u64> {
        if query.inner.after_pid.is_some()
            || query.inner.offset.is_some()
            || !query.inner.sort.is_empty()
            || query.inner.group_by.is_some()
        {
            return Err(Error::bad_request(
                "invalid_entity_query",
                "Counts accept filters, ranges and search, not cursors, offsets or sorting",
            ));
        }
        Ok(self.list_page(query.count_only())?.total)
    }

    /// Exact per-value counts for a host-supported indexed string field.
    /// This is a COUNT/GROUP BY operation, not a SUM or row-inspection engine.
    pub fn group_counts(
        &self,
        query: EntityQuery,
        field: impl Into<String>,
    ) -> Result<Vec<plugmatica_protocol::EntityCountGroup>> {
        if query.inner.after_pid.is_some()
            || query.inner.offset.is_some()
            || !query.inner.sort.is_empty()
            || query.inner.group_by.is_some()
        {
            return Err(Error::bad_request(
                "invalid_entity_query",
                "Grouped counts accept filters, ranges and search, not paging or sorting",
            ));
        }
        Ok(self.list_page(query.count_only().group_by(field))?.groups)
    }

    /// Visit PID-ordered pages under finite row and host-call budgets.
    /// The callback receives only the current page (no unbounded collection).
    /// No page may exceed the host maximum; custom sorting, offsets and
    /// aggregate-only queries are not PID scans. The host may change between
    /// calls; callers needing an atomic snapshot must use host facilities.
    /// Call `ScanProgress::require_complete` before publishing an exact result.
    pub fn scan_pages(
        &self,
        query: EntityQuery,
        budget: ScanBudget,
        mut visit: impl FnMut(&[StoredEntity<E>]) -> Result<()>,
    ) -> Result<ScanProgress> {
        let mut query = query.into_protocol();
        if budget.max_rows == 0 || budget.max_pages == 0 {
            return Err(Error::bad_request(
                "invalid_scan_budget",
                "Scan row and page budgets must be positive",
            ));
        }
        if query.limit == 0
            || query.limit > plugmatica_protocol::ENTITY_QUERY_MAX_LIMIT
            || query.offset.is_some()
            || !query.sort.is_empty()
            || query.count_only
            || query.group_by.is_some()
        {
            return Err(Error::bad_request(
                "invalid_entity_scan_query",
                "PID scans require a page size of 1..=500 without offset, sorting or aggregates",
            ));
        }
        let page_size = query.limit;
        let mut scanned = 0_u64;
        let mut pages = 0_u64;
        loop {
            query.limit = page_size.min(budget.max_rows - scanned);
            // The host returns continuation metadata even without includeTotal.
            let (rows, metadata) = self.read_page(query.clone())?;
            let count = rows.len() as u64;
            if count > query.limit {
                return Err(Error::internal(
                    "Host returned more entity rows than requested",
                ));
            }
            if metadata.next_after_pid.is_some() && rows.is_empty() {
                return Err(Error::internal(
                    "Host returned a continuation without entity rows",
                ));
            }
            if let Some(cursor) = metadata.next_after_pid.as_deref() {
                if rows.last().map(|row| row.pid.as_str()) != Some(cursor)
                    || query
                        .after_pid
                        .as_deref()
                        .is_some_and(|previous| cursor <= previous)
                {
                    return Err(Error::internal(
                        "Host returned an invalid entity continuation",
                    ));
                }
            }
            visit(&rows)?;
            scanned += count;
            pages += 1;
            let Some(cursor) = metadata.next_after_pid else {
                return Ok(ScanProgress {
                    scanned,
                    complete: true,
                    next_after_pid: None,
                });
            };
            if scanned == budget.max_rows || pages == budget.max_pages {
                return Ok(ScanProgress {
                    scanned,
                    complete: false,
                    next_after_pid: Some(cursor),
                });
            }
            query.after_pid = Some(cursor);
        }
    }

    /// Collect a whole PID-ordered collection within an explicit finite budget.
    /// Uses the canonical scan, including its continuation and incomplete-result
    /// detection. Unlike `list`, this never returns a silently truncated array.
    /// Callers must choose a realistic finite budget for their response/job.
    pub fn collect_scanned(
        &self,
        query: EntityQuery,
        budget: ScanBudget,
    ) -> Result<Vec<StoredEntity<E>>> {
        let mut collected = Vec::new();
        self.scan_pages(
            query.limit(plugmatica_protocol::ENTITY_QUERY_MAX_LIMIT),
            budget,
            |rows| {
                collected.extend_from_slice(rows);
                Ok(())
            },
        )?
        .require_complete()?;
        Ok(collected)
    }

    /// Delete matching entities through finite PID-ordered pages. The result
    /// explicitly carries a continuation when the budget is exhausted; a
    /// caller may resume with `EntityQuery::after_pid` after committing its
    /// prior batch. Deleting the visited rows cannot shift subsequent PID
    /// pages, unlike offset-based deletion.
    ///
    /// This does not create a transaction across invocations or enqueue a
    /// continuation on the caller's behalf. The caller owns completion and
    /// retry semantics, including any external side effects.
    pub fn delete_scanned_pages(
        &self,
        query: EntityQuery,
        budget: ScanBudget,
    ) -> Result<ScanProgress> {
        self.scan_pages(query, budget, |page| {
            for row in page {
                self.delete(row)?;
            }
            Ok(())
        })
    }

    /// Insert once at an owner-derived UUID using the ordinary EntityCreate.
    pub fn create_with_id(&self, pid: impl Into<String>, entity: E) -> Result<StoredEntity<E>> {
        let descriptor = E::descriptor();
        let (data, secrets) = entity.split_for_storage()?;
        let response =
            crate::host_abi::host_call(plugmatica_protocol::HostCallRequest::EntityCreate {
                requested_pid: Some(pid.into()),
                plugin: self.context.plugin_key().to_string(),
                entity: descriptor.key,
                schema_version: descriptor.schema_version,
                data,
                secrets,
            })?;
        StoredEntity::from_wire(
            response
                .entity
                .ok_or_else(|| Error::internal("Host did not return created entity"))?,
        )
    }
}

#[cfg(test)]
#[path = "../tests/unit/entity/entity_query_tests.rs"]
mod entity_query_tests;

#[cfg(test)]
mod deterministic_pid_tests {
    use super::PluginId;

    #[test]
    fn identity_is_stable_namespaced_and_keeps_existing_customer_ids() {
        let key = "9f244e07-f9dd-4d1f-b746-3813edaa729e";
        let namespace = "plugmatica.customer/example-user/submission";
        let id = PluginId::deterministic(namespace, key);
        assert_eq!(id.as_str(), "22862a2e-0038-5d93-85dd-bd2763cb4505");
        assert_eq!(id, PluginId::deterministic(namespace, key));
        assert_ne!(
            id,
            PluginId::deterministic("plugmatica.customer/example-user/draft", key)
        );
        assert_ne!(id, PluginId::deterministic(namespace, "another-key"));
    }
}
