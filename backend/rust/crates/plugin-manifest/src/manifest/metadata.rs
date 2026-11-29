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
                plugin_protocol::BackendSurface::Entity, plugin_protocol::BackendSurface::Command,
                plugin_protocol::BackendSurface::Query, plugin_protocol::BackendSurface::Provider,
                plugin_protocol::BackendSurface::Route, plugin_protocol::BackendSurface::Job,
                plugin_protocol::BackendSurface::Custom,
            ].into_iter().map(backend_surface_name).map(str::to_string).collect(),
            entity_field_kinds: vec![
                plugin_protocol::EntityFieldKind::Id, plugin_protocol::EntityFieldKind::BlobRef,
                plugin_protocol::EntityFieldKind::EntityRef, plugin_protocol::EntityFieldKind::String,
                plugin_protocol::EntityFieldKind::Integer, plugin_protocol::EntityFieldKind::Number,
                plugin_protocol::EntityFieldKind::Boolean, plugin_protocol::EntityFieldKind::Date,
                plugin_protocol::EntityFieldKind::DateTime, plugin_protocol::EntityFieldKind::Json,
            ].into_iter().map(entity_field_kind_name).map(str::to_string).collect(),
            standard_entity_operations: plugin_protocol::EntityDescriptor::STANDARD_OPERATIONS
                .into_iter().map(str::to_string).collect(),
            supported_plugin_http_methods: plugin_protocol::SUPPORTED_PLUGIN_HTTP_METHODS
                .iter().copied().map(str::to_string).collect(),
            supported_outbound_http_methods: plugin_protocol::SUPPORTED_OUTBOUND_HTTP_METHODS
                .iter().copied().map(str::to_string).collect(),
            supported_sftp_operations: vec![
                plugin_protocol::SftpOperation::List,
                plugin_protocol::SftpOperation::Stat,
                plugin_protocol::SftpOperation::Download,
                plugin_protocol::SftpOperation::Upload,
                plugin_protocol::SftpOperation::Move,
                plugin_protocol::SftpOperation::Delete,
                plugin_protocol::SftpOperation::CreateDirectory,
            ].into_iter().map(plugin_protocol::SftpOperation::as_str).map(str::to_string).collect(),
            access_visibilities: vec!["public", "protected", "internal"]
                .into_iter().map(str::to_string).collect(),
            max_backend_descriptor_bytes: plugin_protocol::MAX_BACKEND_DESCRIPTOR_BYTES,
            entity_query_default_limit: plugin_protocol::ENTITY_QUERY_DEFAULT_LIMIT,
            entity_query_max_limit: plugin_protocol::ENTITY_QUERY_MAX_LIMIT,
            outbound_http_max_url_bytes: plugin_protocol::MAX_OUTBOUND_HTTP_URL_BYTES,
            outbound_http_max_header_count: plugin_protocol::MAX_OUTBOUND_HTTP_HEADER_COUNT,
            outbound_http_max_header_bytes: plugin_protocol::MAX_OUTBOUND_HTTP_HEADER_BYTES,
            outbound_http_max_redirects: plugin_protocol::MAX_OUTBOUND_HTTP_REDIRECTS,
            outbound_http_max_timeout_ms: plugin_protocol::MAX_OUTBOUND_HTTP_TIMEOUT_MS,
            outbound_http_max_inline_body_bytes: plugin_protocol::MAX_OUTBOUND_HTTP_INLINE_BODY_BYTES,
            sftp_max_profile_key_bytes: plugin_protocol::MAX_SFTP_PROFILE_KEY_BYTES,
            sftp_max_path_bytes: plugin_protocol::MAX_SFTP_PATH_BYTES,
            max_blob_stream_chunk_bytes: plugin_protocol::MAX_BLOB_STREAM_CHUNK_BYTES,
            max_blob_pending_ttl_seconds: plugin_protocol::MAX_BLOB_PENDING_TTL_SECONDS,
            max_blob_transfer_grant_ttl_seconds: plugin_protocol::MAX_BLOB_TRANSFER_GRANT_TTL_SECONDS,
            reserved_managed_entity_columns: plugin_protocol::RESERVED_MANAGED_ENTITY_COLUMNS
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

fn backend_surface_name(value: plugin_protocol::BackendSurface) -> &'static str {
    match value {
        plugin_protocol::BackendSurface::Entity => "entity",
        plugin_protocol::BackendSurface::Command => "command",
        plugin_protocol::BackendSurface::Query => "query",
        plugin_protocol::BackendSurface::Provider => "provider",
        plugin_protocol::BackendSurface::Route => "route",
        plugin_protocol::BackendSurface::Job => "job",
        plugin_protocol::BackendSurface::Custom => "custom",
    }
}

fn entity_field_kind_name(value: plugin_protocol::EntityFieldKind) -> &'static str {
    match value {
        plugin_protocol::EntityFieldKind::Id => "id",
        plugin_protocol::EntityFieldKind::BlobRef => "blob_ref",
        plugin_protocol::EntityFieldKind::EntityRef => "entity_ref",
        plugin_protocol::EntityFieldKind::String => "string",
        plugin_protocol::EntityFieldKind::Integer => "integer",
        plugin_protocol::EntityFieldKind::Number => "number",
        plugin_protocol::EntityFieldKind::Boolean => "boolean",
        plugin_protocol::EntityFieldKind::Date => "date",
        plugin_protocol::EntityFieldKind::DateTime => "date_time",
        plugin_protocol::EntityFieldKind::Json => "json",
    }
}
