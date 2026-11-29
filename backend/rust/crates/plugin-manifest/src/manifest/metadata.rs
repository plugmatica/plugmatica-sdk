/// Machine-readable protocol metadata consumed by cross-language generators.
#[derive(Serialize, Deserialize, Clone, PartialEq, Eq, Debug)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "camelCase")]
pub struct ProtocolMetadata {
    pub manifest_version: u32,
    pub protocol_version: String,
    pub descriptor_version: u32,
    pub invocation_abi_version: u32,
    pub host_call_abi_version: u32,
    pub extension_surfaces: Vec<String>,
    pub operation_extension_phases: Vec<String>,
    pub extension_kinds: Vec<String>,
    pub backend_capability_types: Vec<String>,
    pub backend_surfaces: Vec<String>,
    pub entity_field_kinds: Vec<String>,
    pub standard_entity_operations: Vec<String>,
    pub supported_plugin_http_methods: Vec<String>,
    pub supported_outbound_http_methods: Vec<String>,
    pub supported_sftp_operations: Vec<String>,
    pub access_visibilities: Vec<String>,
    pub max_backend_descriptor_bytes: usize,
    pub entity_query_default_limit: u64,
    pub entity_query_max_limit: u64,
    pub outbound_http_max_url_bytes: usize,
    pub outbound_http_max_header_count: usize,
    pub outbound_http_max_header_bytes: usize,
    pub outbound_http_max_redirects: u32,
    pub outbound_http_max_timeout_ms: u64,
    pub outbound_http_max_inline_body_bytes: u64,
    pub sftp_max_profile_key_bytes: usize,
    pub sftp_max_path_bytes: usize,
    pub max_blob_stream_chunk_bytes: u32,
    pub max_blob_pending_ttl_seconds: u64,
    pub max_blob_transfer_grant_ttl_seconds: u64,
    pub reserved_managed_entity_columns: Vec<String>,
}

impl ProtocolMetadata {
    pub fn current() -> Self {
        Self {
            manifest_version: PLUGIN_MANIFEST_VERSION,
            protocol_version: PLUGIN_PROTOCOL_VERSION.to_string(),
            descriptor_version: PLUGIN_DESCRIPTOR_VERSION,
            invocation_abi_version: PLUGIN_INVOCATION_ABI_VERSION,
            host_call_abi_version: PLUGIN_HOST_CALL_ABI_VERSION,
            extension_surfaces: vec![
                ExtensionSurface::Page, ExtensionSurface::PageHeader, ExtensionSurface::Grid,
                ExtensionSurface::NavMenu, ExtensionSurface::Form, ExtensionSurface::Field,
                ExtensionSurface::Card, ExtensionSurface::Tabs, ExtensionSurface::Panel,
                ExtensionSurface::Dialog, ExtensionSurface::Table, ExtensionSurface::Chart, ExtensionSurface::Metric,
                ExtensionSurface::Action, ExtensionSurface::SettingsSection,
                ExtensionSurface::Wizard,
                ExtensionSurface::Slot, ExtensionSurface::SlotFrame, ExtensionSurface::SlotContainer,
                ExtensionSurface::Custom,
            ].into_iter().map(extension_surface_name).map(str::to_string).collect(),
            operation_extension_phases: vec![
                OperationExtensionPhase::Before, OperationExtensionPhase::After,
                OperationExtensionPhase::Error, OperationExtensionPhase::Finally,
            ].into_iter().map(OperationExtensionPhase::as_str).map(str::to_string).collect(),
            extension_kinds: vec![
                ExtensionKind::Ui, ExtensionKind::OperationHook,
                ExtensionKind::EventHandler, ExtensionKind::Provider,
            ].into_iter().map(extension_kind_name).map(str::to_string).collect(),
            backend_capability_types: vec![
                "object_read", "object_write", "storage", "event_emit", "workflow_execute",
                "network_http", "network_sftp", "network_smtp", "use",
            ].into_iter().map(str::to_string).collect(),
            backend_surfaces: vec![
                plugmatica_protocol::BackendSurface::Entity, plugmatica_protocol::BackendSurface::Command,
                plugmatica_protocol::BackendSurface::Query, plugmatica_protocol::BackendSurface::Provider,
                plugmatica_protocol::BackendSurface::Route, plugmatica_protocol::BackendSurface::Job,
                plugmatica_protocol::BackendSurface::Custom,
            ].into_iter().map(backend_surface_name).map(str::to_string).collect(),
            entity_field_kinds: vec![
                plugmatica_protocol::EntityFieldKind::Id, plugmatica_protocol::EntityFieldKind::BlobRef,
                plugmatica_protocol::EntityFieldKind::EntityRef, plugmatica_protocol::EntityFieldKind::String,
                plugmatica_protocol::EntityFieldKind::Integer, plugmatica_protocol::EntityFieldKind::Number,
                plugmatica_protocol::EntityFieldKind::Boolean, plugmatica_protocol::EntityFieldKind::Date,
                plugmatica_protocol::EntityFieldKind::DateTime, plugmatica_protocol::EntityFieldKind::Json,
            ].into_iter().map(entity_field_kind_name).map(str::to_string).collect(),
            standard_entity_operations: plugmatica_protocol::EntityDescriptor::STANDARD_OPERATIONS
                .into_iter().map(str::to_string).collect(),
            supported_plugin_http_methods: plugmatica_protocol::SUPPORTED_PLUGIN_HTTP_METHODS
                .iter().copied().map(str::to_string).collect(),
            supported_outbound_http_methods: plugmatica_protocol::SUPPORTED_OUTBOUND_HTTP_METHODS
                .iter().copied().map(str::to_string).collect(),
            supported_sftp_operations: vec![
                plugmatica_protocol::SftpOperation::List,
                plugmatica_protocol::SftpOperation::Stat,
                plugmatica_protocol::SftpOperation::Download,
                plugmatica_protocol::SftpOperation::Upload,
                plugmatica_protocol::SftpOperation::Move,
                plugmatica_protocol::SftpOperation::Delete,
                plugmatica_protocol::SftpOperation::CreateDirectory,
            ].into_iter().map(plugmatica_protocol::SftpOperation::as_str).map(str::to_string).collect(),
            access_visibilities: vec!["public", "protected", "internal"]
                .into_iter().map(str::to_string).collect(),
            max_backend_descriptor_bytes: plugmatica_protocol::MAX_BACKEND_DESCRIPTOR_BYTES,
            entity_query_default_limit: plugmatica_protocol::ENTITY_QUERY_DEFAULT_LIMIT,
            entity_query_max_limit: plugmatica_protocol::ENTITY_QUERY_MAX_LIMIT,
            outbound_http_max_url_bytes: plugmatica_protocol::MAX_OUTBOUND_HTTP_URL_BYTES,
            outbound_http_max_header_count: plugmatica_protocol::MAX_OUTBOUND_HTTP_HEADER_COUNT,
            outbound_http_max_header_bytes: plugmatica_protocol::MAX_OUTBOUND_HTTP_HEADER_BYTES,
            outbound_http_max_redirects: plugmatica_protocol::MAX_OUTBOUND_HTTP_REDIRECTS,
            outbound_http_max_timeout_ms: plugmatica_protocol::MAX_OUTBOUND_HTTP_TIMEOUT_MS,
            outbound_http_max_inline_body_bytes: plugmatica_protocol::MAX_OUTBOUND_HTTP_INLINE_BODY_BYTES,
            sftp_max_profile_key_bytes: plugmatica_protocol::MAX_SFTP_PROFILE_KEY_BYTES,
            sftp_max_path_bytes: plugmatica_protocol::MAX_SFTP_PATH_BYTES,
            max_blob_stream_chunk_bytes: plugmatica_protocol::MAX_BLOB_STREAM_CHUNK_BYTES,
            max_blob_pending_ttl_seconds: plugmatica_protocol::MAX_BLOB_PENDING_TTL_SECONDS,
            max_blob_transfer_grant_ttl_seconds: plugmatica_protocol::MAX_BLOB_TRANSFER_GRANT_TTL_SECONDS,
            reserved_managed_entity_columns: plugmatica_protocol::RESERVED_MANAGED_ENTITY_COLUMNS
                .into_iter().map(str::to_string).collect(),
        }
    }
}

fn extension_surface_name(value: ExtensionSurface) -> &'static str {
    match value {
        ExtensionSurface::Page => "page", ExtensionSurface::PageHeader => "page_header",
        ExtensionSurface::Grid => "grid", ExtensionSurface::NavMenu => "nav_menu",
        ExtensionSurface::Form => "form", ExtensionSurface::Field => "field",
        ExtensionSurface::Card => "card", ExtensionSurface::Action => "action",
        ExtensionSurface::Table => "table", ExtensionSurface::Chart => "chart",
        ExtensionSurface::Metric => "metric", ExtensionSurface::Tabs => "tabs",
        ExtensionSurface::Panel => "panel", ExtensionSurface::Dialog => "dialog",
        ExtensionSurface::SettingsSection => "settings_section",
        ExtensionSurface::Wizard => "wizard", ExtensionSurface::Slot => "slot",
        ExtensionSurface::SlotFrame => "slot_frame", ExtensionSurface::SlotContainer => "slot_container",
        ExtensionSurface::Custom => "custom",
    }
}

fn extension_kind_name(value: ExtensionKind) -> &'static str {
    match value {
        ExtensionKind::Ui => "ui", ExtensionKind::OperationHook => "operation_hook",
        ExtensionKind::EventHandler => "event_handler", ExtensionKind::Provider => "provider",
    }
}

fn backend_surface_name(value: plugmatica_protocol::BackendSurface) -> &'static str {
    match value {
        plugmatica_protocol::BackendSurface::Entity => "entity",
        plugmatica_protocol::BackendSurface::Command => "command",
        plugmatica_protocol::BackendSurface::Query => "query",
        plugmatica_protocol::BackendSurface::Provider => "provider",
        plugmatica_protocol::BackendSurface::Route => "route",
        plugmatica_protocol::BackendSurface::Job => "job",
        plugmatica_protocol::BackendSurface::Custom => "custom",
    }
}

fn entity_field_kind_name(value: plugmatica_protocol::EntityFieldKind) -> &'static str {
    match value {
        plugmatica_protocol::EntityFieldKind::Id => "id",
        plugmatica_protocol::EntityFieldKind::BlobRef => "blob_ref",
        plugmatica_protocol::EntityFieldKind::EntityRef => "entity_ref",
        plugmatica_protocol::EntityFieldKind::String => "string",
        plugmatica_protocol::EntityFieldKind::Integer => "integer",
        plugmatica_protocol::EntityFieldKind::Number => "number",
        plugmatica_protocol::EntityFieldKind::Boolean => "boolean",
        plugmatica_protocol::EntityFieldKind::Date => "date",
        plugmatica_protocol::EntityFieldKind::DateTime => "date_time",
        plugmatica_protocol::EntityFieldKind::Json => "json",
    }
}
