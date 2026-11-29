#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug, Hash)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
pub enum ExtensionSurface {
    Page,
    PageHeader,
    Grid,
    NavMenu,
    Form,
    Field,
    Card,
    Action,
    Table,
    Chart,
    Metric,
    Tabs,
    Panel,
    Dialog,
    SettingsSection,
    Wizard,
    Slot,
    SlotFrame,
    SlotContainer,
    Custom,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug, Hash)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
pub enum OperationExtensionPhase {
    Before,
    After,
    Error,
    Finally,
}

impl OperationExtensionPhase {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Before => "before",
            Self::After => "after",
            Self::Error => "error",
            Self::Finally => "finally",
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug, Hash)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
pub enum ExtensionKind {
    Ui,
    OperationHook,
    EventHandler,
    Provider,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug, Hash)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
pub enum StorageScope {
    /// Durable content owned by the declaring plugin in the current execution
    /// scope. Cross-plugin access must go through the owning plugin's API.
    Plugin,
    /// Host-managed short-lived content which is automatically removed at
    /// expiry and cannot be attached to durable entity fields.
    Temporary,
}

impl StorageScope {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Plugin => "plugin",
            Self::Temporary => "temporary",
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug, Hash)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
pub enum StorageOperation {
    Create,
    Read,
    Write,
    Commit,
    Delete,
}

impl StorageOperation {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Create => "create",
            Self::Read => "read",
            Self::Write => "write",
            Self::Commit => "commit",
            Self::Delete => "delete",
        }
    }
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum PluginCapability {
    ObjectRead {
        resource: String,
        /// Exact host-owned read operations granted for this resource.
        ///
        /// Missing operations deserialize as an empty list so the semantic
        /// validator can report a precise capability error rather than a
        /// generic Serde missing-field failure. Empty operations are still
        /// invalid and never mean wildcard access.
        #[serde(default)]
        operations: Vec<String>,
    },
    ObjectWrite {
        resource: String,
        /// Exact host-owned write operations granted for this resource.
        ///
        /// See `ObjectRead::operations`: omission is accepted only long enough
        /// to produce a validation diagnostic and never grants authority.
        #[serde(default)]
        operations: Vec<String>,
    },
    Storage {
        scope: StorageScope,
        operations: Vec<StorageOperation>,
    },
    /// Exact authority for a future platform-owned event publication surface.
    /// A plugin publishes its own declared events without this capability.
    /// Declaring this variant alone never registers or publishes an event.
    EventEmit {
        event: String,
    },
    WorkflowExecute {
        workflow: String,
    },

    /// Host-mediated HTTPS access to an explicit set of DNS authorities and
    /// methods. This never grants raw sockets, plain HTTP or arbitrary ports.
    NetworkHttp {
        hosts: Vec<String>,
        methods: Vec<String>,
    },

    /// Host-mediated SFTP through administrator-owned Connections selected at runtime.
    /// Connection ownership is enforced by the host; remote paths and operations remain explicit.
    NetworkSftp {
        operations: Vec<SftpOperation>,
        paths: Vec<String>,
    },

    /// Host-mediated SMTP through plugin-owned, administrator-configured Connections.
    /// Ports are exact authority grants. TLS cannot be disabled.
    NetworkSmtp {
        /// Approved SMTP ports; empty lists never imply unrestricted access.
        ports: Vec<u16>,
    },

    /// Grants this plugin access to a protected cross-plugin backend contract.
    /// Public contracts do not require this; internal contracts can never be
    /// granted cross-plugin access.
    Use {
        capability: String,
    },
}
