
#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct BackendPlugin {
    pub entry_point: String,

    #[serde(default)]
    pub capabilities: Vec<PluginCapability>,

    /// Generated from the compiled Rust backend by the package/build flow.
    pub descriptor: PluginBackendDescriptor,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Eq, Debug, Default)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub struct PluginDependencies {
    pub plugins: Vec<PluginDependency>,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Eq, Debug)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct PluginDependency {
    pub key: PluginKey,
    pub version: String,

    #[serde(default = "default_true")]
    pub required: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ManifestValidationStage {
    Structure,
    Deserialization,
    Validation,
}

impl ManifestValidationStage {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Structure => "structure",

            Self::Deserialization => "deserialization",

            Self::Validation => "validation",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ManifestDiagnostic {
    pub code: String,

    pub path: String,

    pub message: String,

    #[serde(skip_serializing_if = "Option::is_none")]
    pub hint: Option<String>,

    #[serde(skip_serializing_if = "Option::is_none")]
    pub extension_key: Option<String>,

    #[serde(skip_serializing_if = "Option::is_none")]
    pub extension_kind: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ManifestParseError {
    pub plugin_key: Option<String>,

    pub plugin_version: Option<String>,

    pub stage: ManifestValidationStage,

    pub diagnostics: Vec<ManifestDiagnostic>,
}

impl ManifestParseError {
    fn new(
        value: &Value,
        stage: ManifestValidationStage,
        diagnostics: Vec<ManifestDiagnostic>,
    ) -> Self {
        Self {
            plugin_key: raw_manifest_string(value, "key"),

            plugin_version: raw_manifest_string(value, "version"),

            stage,

            diagnostics,
        }
    }

    fn single(
        value: &Value,
        stage: ManifestValidationStage,
        diagnostic: ManifestDiagnostic,
    ) -> Self {
        Self::new(value, stage, vec![diagnostic])
    }
}

impl std::fmt::Display for ManifestParseError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let identity = match (self.plugin_key.as_deref(), self.plugin_version.as_deref()) {
            (Some(key), Some(version)) => {
                format!("'{key}'@{version}")
            }

            (Some(key), None) => format!("'{key}'"),

            _ => "<unknown plugin>".to_string(),
        };

        writeln!(
            formatter,
            "plugin manifest {identity} failed {} validation with {} error(s):",
            self.stage.as_str(),
            self.diagnostics.len(),
        )?;

        for (index, diagnostic) in self.diagnostics.iter().enumerate() {
            write!(
                formatter,
                "  {}. [{}] {}: {}",
                index + 1,
                diagnostic.code,
                diagnostic.path,
                diagnostic.message,
            )?;

            if let Some(kind) = diagnostic.extension_kind.as_deref() {
                write!(formatter, " [kind={kind}")?;

                if let Some(key) = diagnostic.extension_key.as_deref() {
                    write!(formatter, ", key={key}")?;
                }

                write!(formatter, "]")?;
            }

            writeln!(formatter)?;

            if let Some(hint) = diagnostic.hint.as_deref() {
                writeln!(formatter, "     hint: {hint}")?;
            }
        }

        Ok(())
    }
}

impl std::error::Error for ManifestParseError {}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct PluginManifest {
    /// Required package schema version. Never default this field.
    pub manifest_version: u32,

    /// Required host/guest protocol compatibility version. Never default it.
    pub protocol_version: String,

    pub key: PluginKey,
    pub name: String,
    pub version: String,
    pub description: String,
    pub author: String,

    #[serde(default)]
    pub dependencies: PluginDependencies,

    #[serde(default)]
    pub shell: PluginShell,

    #[serde(default)]
    pub frontend: Option<FrontendPlugin>,

    #[serde(default)]
    pub backend: Option<BackendPlugin>,

    /// Actor-permission identifiers contributed by this package for runtime
    /// administration and `requiredScope` policies. These declarations grant
    /// neither host capability access nor permission to the current actor.
    #[serde(default)]
    pub permissions: Vec<String>,

    /// Source-less managed connection types contributed by this package.
    #[serde(default)]
    pub connection_types: Vec<ConnectionTypeDescriptor>,

    /// Configuration variable definitions projected from this plugin's backend descriptor.
    #[serde(default)]
    pub configuration_variables: Vec<ConfigurationVariableDescriptor>,

    /// Source-less workflow trigger/action contracts contributed by this package.
    #[serde(default)]
    pub workflow_nodes: Vec<WorkflowNodeDescriptor>,

    #[serde(default)]
    pub i18n: Option<PluginI18nManifest>,

    #[serde(default)]
    pub localization: Option<LocalizationPackManifest>,
}

impl PluginManifest {
    pub fn parse(value: Value) -> Result<Self, String> {
        Self::parse_detailed(value).map_err(|error| error.to_string())
    }

    pub fn parse_detailed(value: Value) -> Result<Self, ManifestParseError> {
        /*
         * Some structural errors are worth checking before Serde
         * because Serde stops at the first malformed contribution.
         *
         * A manifest containing four broken operation hooks should
         * report all four in one go.
         */
        let structure_diagnostics = collect_raw_extension_diagnostics(&value);

        if !structure_diagnostics.is_empty() {
            return Err(ManifestParseError::new(
                &value,
                ManifestValidationStage::Structure,
                structure_diagnostics,
            ));
        }

        /*
         * serde_json::from_value() only tells us:
         *
         *     missing field `operation`
         *
         * serde_path_to_error additionally gives us:
         *
         *     frontend.extensions[12].target
         *
         * We then enrich that with the extension key/kind.
         */
        let encoded = serde_json::to_string(&value).map_err(|error| {
            ManifestParseError::single(
                &value,
                ManifestValidationStage::Deserialization,
                ManifestDiagnostic {
                    code: "manifest_serialization_failed".to_string(),

                    path: "$".to_string(),

                    message: error.to_string(),

                    hint: None,

                    extension_key: None,

                    extension_kind: None,
                },
            )
        })?;

        let mut deserializer = serde_json::Deserializer::from_str(&encoded);

        let manifest = match serde_path_to_error::deserialize::<_, Self>(&mut deserializer) {
            Ok(manifest) => manifest,

            Err(error) => {
                let raw_path = error.path().to_string();

                let cause = error.inner().to_string();

                let path = enrich_missing_field_path(&raw_path, &cause);

                let diagnostic = build_deserialization_diagnostic(&value, &path, &cause);

                return Err(ManifestParseError::single(
                    &value,
                    ManifestValidationStage::Deserialization,
                    diagnostic,
                ));
            }
        };

        let validation_errors = manifest.validate();

        if validation_errors.is_empty() {
            return Ok(manifest);
        }

        let diagnostics = validation_errors
            .into_iter()
            .map(|message| ManifestDiagnostic {
                code: "manifest_validation_failed".to_string(),

                path: infer_validation_path(&message),

                message,

                hint: None,

                extension_key: None,

                extension_kind: None,
            })
            .collect();

        Err(ManifestParseError {
            plugin_key: Some(manifest.key.clone()),

            plugin_version: Some(manifest.version.clone()),

            stage: ManifestValidationStage::Validation,

            diagnostics,
        })
    }

    pub fn validate(&self) -> Vec<String> {
        let mut errors = Vec::new();

        if self.manifest_version != PLUGIN_MANIFEST_VERSION {
            errors.push(format!(
                "manifestVersion must be {}, found {}",
                PLUGIN_MANIFEST_VERSION, self.manifest_version
            ));
        }

        if self.protocol_version.trim() != PLUGIN_PROTOCOL_VERSION {
            errors.push(format!(
                "protocolVersion must be '{}', found '{}'",
                PLUGIN_PROTOCOL_VERSION, self.protocol_version
            ));
        }

        validate_plugin_key(&self.key, "key", &mut errors);
        validate_required_string(&self.name, "name", &mut errors);
        validate_semver(&self.version, "version", &mut errors);
        validate_required_string(&self.description, "description", &mut errors);
        validate_required_string(&self.author, "author", &mut errors);

        validate_facets(self, &mut errors);
        validate_dependencies(self, &mut errors);
        validate_frontend(self, &mut errors);
        validate_backend(&self.key, self.backend.as_ref(), &mut errors);
        validate_shell(self, &mut errors);
        validate_actor_permissions(&self.permissions, &mut errors);
        validate_connection_types(self, &mut errors);
        validate_configuration_variables(self, &mut errors);
        validate_workflow_nodes(self, &mut errors);
        validate_plugin_i18n(&self.key, self.i18n.as_ref(), &mut errors);

        if self.localization.is_some() {
            validate_localization_pack(self.localization.as_ref(), &mut errors);
        }

        errors
    }
}
