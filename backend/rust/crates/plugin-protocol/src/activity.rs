//! Versioned, host-owned Activity contracts. These are deliberately distinct
//! from domain event delivery and privileged security Audit evidence.
use crate::AccessPolicy;
use serde::{Deserialize, Serialize};

/// Version 1 of the platform Activity contract.
pub const ACTIVITY_CONTRACT_VERSION: u32 = 1;
/// Maximum subject associations for one immutable Activity occurrence.
pub const ACTIVITY_MAX_SUBJECTS: usize = 8;
/// Maximum rows in one subject timeline page; shared by protocol, host and persistence.
pub const ACTIVITY_MAX_PAGE_SIZE: u64 = 100;

/// Typed durable reference to an entity owner; scope is always host-derived.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ActivitySubject {
    /// Owner plugin key, not an activity consumer identifier.
    pub plugin: String,
    /// Entity contract key owned by the plugin.
    pub entity: String,
    /// UUID identity of the referenced managed entity.
    pub pid: String,
}

/// An entity owner's explicit grant to attach Activity to its instances.
/// The host separately checks the caller's object-write grant, actor policy,
/// the entity's get policy and existence in the correct execution scope.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ActivitySubjectPolicy {
    /// Access policy for associating a producer's Activity with this entity.
    pub attach: AccessPolicy,
    /// Independent policy for viewing Activity related to this entity.
    /// The host also enforces the normal entity `get` policy and scope.
    pub read: AccessPolicy,
}

/// Event-owner declaration opting one event contract into Activity.
/// `subjects_field` names an array of typed ActivitySubject objects in its
/// validated event payload; no arbitrary customerPid lookup is permitted.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ActivityEventOptIn {
    /// Contract version; only the host-supported version is accepted.
    pub version: u32,
    /// One top-level event payload field holding an array of typed subjects.
    pub subjects_field: String,
}

impl ActivityEventOptIn {
    /// Check contract version and field syntax before installing a producer.
    pub fn validate(&self) -> Result<(), String> {
        if self.version != ACTIVITY_CONTRACT_VERSION {
            return Err(format!(
                "activity contract version {} is unsupported",
                self.version
            ));
        }
        if !valid_identifier(&self.subjects_field) || self.subjects_field.len() > 64 {
            return Err("activity subjectsField must be a non-empty ASCII field identifier".into());
        }
        Ok(())
    }
}

/// Advisory, scoped Activity attachment eligibility. This never grants an
/// association: `activity.record` reauthorizes the actor, source, owner policy,
/// entity existence and scope inside the write transaction. An optional
/// relationship consumer can avoid attempting an Activity write when the
/// target owner has not opted in. Authorization failures yield `attachable: false`;
/// malformed inputs and persistence failures remain errors.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ActivityAttachCheckRequest {
    /// Exactly ACTIVITY_CONTRACT_VERSION.
    pub version: u32,
    /// Managed target owner/entity/PID (never an implicit Customer identity).
    pub subject: ActivitySubject,
}

impl ActivityAttachCheckRequest {
    /// Validate the version and canonical single-subject identity.
    pub fn validate(&self) -> Result<(), String> {
        if self.version != ACTIVITY_CONTRACT_VERSION {
            return Err("unsupported Activity attach check contract version".into());
        }
        validate_subjects(std::slice::from_ref(&self.subject))
    }
}

/// Non-authoritative result from `objects().read("activity", "can_attach", ...)`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ActivityAttachCheckResult {
    /// Whether the caller may currently attach Activity to this live subject.
    /// A false result does not distinguish missing, disabled or unauthorized owners.
    pub attachable: bool,
}

/// Input to `objects().write("activity", "record", ...)`. Source, actor,
/// scope, correlation, timestamps and resulting PID are supplied by the host.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ActivityRecordRequest {
    /// Version of this standalone Activity input.
    pub version: u32,
    /// Producer-local semantic event/record key.
    pub key: String,
    /// Durable producer-local idempotency key (required for retry safety).
    pub idempotency_key: String,
    /// Typed entity associations, never freeform JSON fields.
    pub subjects: Vec<ActivitySubject>,
    /// Safe fallback title snapshot displayed when producer i18n is unavailable.
    pub title: String,
    /// Optional producer-owned localization key; not a global translation ID.
    #[serde(default)]
    pub title_key: Option<String>,
}

impl ActivityRecordRequest {
    /// Enforce bounded public display metadata and stable retry identity.
    pub fn validate(&self) -> Result<(), String> {
        if self.version != ACTIVITY_CONTRACT_VERSION {
            return Err("unsupported standalone activity contract version".into());
        }
        if !valid_identifier(&self.key) || self.key.len() > 128 {
            return Err("invalid activity key".into());
        }
        if self.idempotency_key.trim() != self.idempotency_key
            || self.idempotency_key.is_empty()
            || self.idempotency_key.len() > 128
            || self.idempotency_key.chars().any(char::is_control)
        {
            return Err("invalid activity idempotencyKey".into());
        }
        validate_subjects(&self.subjects)?;
        validate_presentation(&self.title, self.title_key.as_deref())
    }
}

/// Scoped single-subject page request; no unfiltered/global cross-owner history.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ActivityListRequest {
    /// Version of the Activity read contract.
    pub version: u32,
    /// One managed subject whose current access is revalidated on every read.
    pub subject: ActivitySubject,
    /// Results per page, from 1 through 100.
    #[serde(default = "default_page_limit")]
    pub limit: u64,
    /// Opaque cursor emitted by a previous authorized page of this subject.
    #[serde(default)]
    pub cursor: Option<String>,
}

impl ActivityListRequest {
    /// Fail at the contract boundary before making any host or database reads.
    /// Subject existence and caller authorization remain host-only checks.
    pub fn validate(&self) -> Result<(), String> {
        if self.version != ACTIVITY_CONTRACT_VERSION
            || self.limit == 0
            || self.limit > ACTIVITY_MAX_PAGE_SIZE
        {
            return Err("invalid Activity list version or limit".into());
        }
        // Reject oversized cursors before subject lookup or database access.
        // The host still validates base64, decoded length, scope and subject.
        if self
            .cursor
            .as_ref()
            .is_some_and(|cursor| cursor.len() > 2048)
        {
            return Err("Activity cursor is too large".into());
        }
        validate_subjects(std::slice::from_ref(&self.subject))
    }
}

/// Bounded newest Activity for a single *owner entity type* (for example
/// Customer records). This is not an unrestricted cross-plugin event feed:
/// host authorization still applies to the entity type and each live subject.
/// Historical/deleted subjects are never returned merely because they were
/// present in an old Activity association.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ActivityRecentRequest {
    /// Host-supported Activity contract version.
    pub version: u32,
    /// The subject entity owner's plugin key; never a producer allowlist.
    pub subject_plugin: String,
    /// The entity contract key owned by that plugin.
    pub subject_entity: String,
    /// Number of unique occurrences to return (1..=100).
    #[serde(default = "default_recent_limit")]
    pub limit: u64,
}

impl ActivityRecentRequest {
    /// Validate the bounded owner-specific feed before touching the database.
    pub fn validate(&self) -> Result<(), String> {
        if self.version != ACTIVITY_CONTRACT_VERSION
            || self.limit == 0
            || self.limit > ACTIVITY_MAX_PAGE_SIZE
            || !valid_qualified_identifier(&self.subject_plugin)
            || self.subject_plugin.len() > 128
            || !valid_identifier(&self.subject_entity)
            || self.subject_entity.len() > 128
        {
            return Err("invalid Activity recent contract, owner or limit".into());
        }
        Ok(())
    }
}

fn default_recent_limit() -> u64 {
    12
}

fn default_page_limit() -> u64 {
    30
}

/// Validate that subjects cannot be empty, duplicated or unbounded.
pub fn validate_subjects(subjects: &[ActivitySubject]) -> Result<(), String> {
    if subjects.is_empty() || subjects.len() > ACTIVITY_MAX_SUBJECTS {
        return Err("activity requires 1 to 8 typed subjects".into());
    }
    let mut unique = std::collections::HashSet::new();
    for subject in subjects {
        if !valid_qualified_identifier(&subject.plugin)
            || subject.plugin.len() > 128
            || !valid_identifier(&subject.entity)
            || subject.entity.len() > 128
            || !valid_uuid_text(&subject.pid)
        {
            return Err("activity subject must have a valid plugin/entity/UUID".into());
        }
        if !unique.insert((
            &subject.plugin,
            &subject.entity,
            subject.pid.to_ascii_lowercase(),
        )) {
            return Err("duplicate activity subject".into());
        }
    }
    Ok(())
}

/// Check safe, localized title snapshots. No arbitrary event payload fields
/// or free-form presentation parameter map are accepted in version 1.
pub fn validate_presentation(title: &str, title_key: Option<&str>) -> Result<(), String> {
    if title.trim() != title
        || title.is_empty()
        || title.len() > 160
        || title.chars().any(char::is_control)
    {
        return Err("activity fallback title must be 1 to 160 safe characters".into());
    }
    if let Some(key) = title_key {
        if !valid_qualified_identifier(key) || key.len() > 160 {
            return Err("invalid activity localization key".into());
        }
    }
    Ok(())
}

fn valid_identifier(s: &str) -> bool {
    !s.is_empty()
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-' || b == b'.')
}
fn valid_qualified_identifier(s: &str) -> bool {
    valid_identifier(s)
}
fn valid_uuid_text(s: &str) -> bool {
    // UUID text is a protocol value, not a host database identifier. Reject nil
    // and noncanonical encodings without depending on host-only dependencies.
    let bytes = s.as_bytes();
    bytes.len() == 36
        && bytes.iter().enumerate().all(|(i, b)| {
            if [8, 13, 18, 23].contains(&i) {
                *b == b'-'
            } else {
                b.is_ascii_digit() || (b'a'..=b'f').contains(b)
            }
        })
        && s != "00000000-0000-0000-0000-000000000000"
}

#[cfg(test)]
mod tests {
    use super::*;
    fn subject() -> ActivitySubject {
        ActivitySubject {
            plugin: "thirdparty.customer".into(),
            entity: "customer".into(),
            pid: "12345678-1234-4234-a234-123456789abc".into(),
        }
    }
    #[test]
    fn independent_producers_share_a_typed_subject_without_enumeration() {
        let one = ActivityRecordRequest {
            version: 1,
            key: "case.opened".into(),
            idempotency_key: "case-1".into(),
            subjects: vec![subject()],
            title: "Case opened".into(),
            title_key: None,
        };
        let mut two = one.clone();
        two.key = "invoice.paid".into();
        two.idempotency_key = "invoice-1".into();
        assert!(one.validate().is_ok());
        assert!(two.validate().is_ok());
        two.subjects.push(subject());
        assert!(two.validate().unwrap_err().contains("duplicate"));
        // Canonical lowercase UUIDs eliminate alternate encodings in cursor
        // and idempotency checks; they are not arbitrary case-folded strings.
        let mut uppercase = subject();
        uppercase.pid = uppercase.pid.to_uppercase();
        assert!(validate_subjects(&[uppercase]).is_err());
    }
    #[test]
    fn optional_attach_check_is_versioned_typed_and_non_authoritative() {
        let request = ActivityAttachCheckRequest {
            version: ACTIVITY_CONTRACT_VERSION,
            subject: subject(),
        };
        assert!(request.validate().is_ok());
        assert_eq!(
            serde_json::to_value(ActivityAttachCheckResult { attachable: false }).unwrap(),
            serde_json::json!({"attachable": false})
        );
        let mut invalid = request.clone();
        invalid.version = 2;
        assert!(invalid.validate().is_err());
        invalid.version = 1;
        invalid.subject.pid = "arbitrary".into();
        assert!(invalid.validate().is_err());
        assert!(
            serde_json::from_value::<ActivityAttachCheckRequest>(serde_json::json!({
                "version": 1, "subject": subject(), "trusted": true,
            }))
            .is_err(),
            "callers must not forge authorization metadata"
        );
    }
    #[test]
    fn subject_owner_controls_attach_and_read_independently() {
        let opt_in = ActivitySubjectPolicy {
            attach: AccessPolicy::protected("customer.activity.attach"),
            read: AccessPolicy::protected("customer.activity.read"),
        };
        let value = serde_json::to_value(&opt_in).unwrap();
        assert_ne!(value["attach"]["capability"], value["read"]["capability"]);
        assert!(
            serde_json::from_value::<ActivitySubjectPolicy>(serde_json::json!({
                "attach": AccessPolicy::public()
            }))
            .is_err()
        );
    }

    #[test]
    fn timeline_page_contract_is_shared_with_host_and_model() {
        let mut input = ActivityListRequest {
            version: ACTIVITY_CONTRACT_VERSION,
            subject: subject(),
            limit: ACTIVITY_MAX_PAGE_SIZE,
            cursor: None,
        };
        assert!(input.validate().is_ok());
        input.limit = ACTIVITY_MAX_PAGE_SIZE + 1;
        assert!(input.validate().is_err());
        input.limit = 0;
        assert!(input.validate().is_err());
        input.limit = 1;
        input.version += 1;
        assert!(input.validate().is_err());
        input.version = ACTIVITY_CONTRACT_VERSION;
        input.cursor = Some("a".repeat(2049));
        assert!(
            input.validate().is_err(),
            "oversized cursors must fail before database reads"
        );
        input.cursor = None;
        assert!(input.validate().is_ok());
        input.subject.pid = "untrusted-id".into();
        assert!(input.validate().is_err());
    }

    #[test]
    fn owner_scoped_recent_request_is_bounded_and_not_an_event_feed() {
        let mut request = ActivityRecentRequest {
            version: ACTIVITY_CONTRACT_VERSION,
            subject_plugin: "plugmatica.customer".into(),
            subject_entity: "customer".into(),
            limit: 12,
        };
        assert!(request.validate().is_ok());
        request.limit = 101;
        assert!(request.validate().is_err());
        request.limit = 12;
        request.subject_entity = "../all-events".into();
        assert!(request.validate().is_err());
        request.subject_entity = "customer".into();
        request.version = 0;
        assert!(request.validate().is_err());
        assert!(
            serde_json::from_value::<ActivityRecentRequest>(serde_json::json!({
                "version": 1,"subjectPlugin":"plugmatica.customer",
                "subjectEntity":"customer","limit":12, "actor":"system"
            }))
            .is_err(),
            "callers may not forge trusted authorization context"
        );
    }

    #[test]
    fn rejects_unversioned_forged_and_unbounded_contributions() {
        assert!(ActivityEventOptIn {
            version: 2,
            subjects_field: "subjects".into()
        }
        .validate()
        .is_err());
        assert!(ActivityEventOptIn {
            version: 1,
            subjects_field: "/payload/customerPid".into()
        }
        .validate()
        .is_err());
        let mut input = ActivityRecordRequest {
            version: 1,
            key: "note".into(),
            idempotency_key: "1".into(),
            subjects: vec![subject()],
            title: "Note added".into(),
            title_key: None,
        };
        input.subjects[0].pid = "not-a-uuid".into();
        assert!(input.validate().is_err());
        input.subjects = vec![subject()];
        input.title = "secret\nvalue".into();
        assert!(input.validate().is_err());
        assert!(serde_json::from_value::<ActivityRecordRequest>(serde_json::json!({"version":1,"key":"x","idempotencyKey":"y","subjects":[],"title":"x","actor":"forged"})).is_err());
    }
}
