
#[derive(Serialize, Deserialize, Clone, PartialEq, Debug, Default)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub struct PluginShell {
    pub apps: Vec<ShellApp>,
    pub navigation: Vec<ShellNavigationItem>,
    pub pages: Vec<ShellPage>,
    /// Guest-capable surfaces declared by the package. Declaring a surface does
    /// not expose it publicly; the runtime host must explicitly enable an
    /// exposure for a concrete context.
    pub guest_surfaces: Vec<ShellGuestSurface>,
}

impl PluginShell {
    pub fn is_empty(&self) -> bool {
        self.apps.is_empty()
            && self.navigation.is_empty()
            && self.pages.is_empty()
            && self.guest_surfaces.is_empty()
    }
}


#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
pub enum ShellGuestMode {
    Public,
    Kiosk,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug, Default)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub struct ShellGuestSurface {
    /// Stable package-local identity used by host exposure configuration.
    pub key: String,
    /// Page key from `shell.pages` rendered for this guest surface.
    pub page_key: String,
    /// Maximum actor capabilities this package is prepared to expose. The host
    /// may grant a strict subset when enabling an exposure.
    pub capabilities: Vec<String>,
    /// Guest modes supported by this surface.
    pub modes: Vec<ShellGuestMode>,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
pub enum ShellLayoutMode {
    Default,
    FullWidth,
    FullScreen,
    Blank,
}

impl Default for ShellLayoutMode {
    fn default() -> Self {
        Self::Default
    }
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub struct ShellApp {
    pub key: String,
    pub label: String,
    pub description: Option<String>,
    pub icon: Option<String>,
    pub path: String,
    pub category: Option<String>,
    pub pinned: bool,
    pub order: i32,
    pub permissions: Vec<String>,
    pub layout: ShellLayoutMode,
    pub navigation: Vec<ShellNavigationItem>,
}

impl Default for ShellApp {
    fn default() -> Self {
        Self {
            key: String::new(),
            label: String::new(),
            description: None,
            icon: None,
            path: String::new(),
            category: None,
            pinned: false,
            order: default_order(),
            permissions: Vec::new(),
            layout: ShellLayoutMode::Default,
            navigation: Vec::new(),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Eq, Debug)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub struct ShellAppTarget {
    /// Stable public shell application identity. The concrete owner plugin is
    /// resolved from the enabled plugin graph at runtime.
    pub key: String,
    /// Required targets participate in lifecycle dependency closure. Optional
    /// targets become dormant when no compatible application owner is enabled.
    #[serde(default = "default_true")]
    pub required: bool,
}

impl Default for ShellAppTarget {
    fn default() -> Self {
        Self {
            key: String::new(),
            required: true,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub struct ShellNavigationItem {
    pub key: String,
    pub label: String,
    pub icon: Option<String>,
    pub path: String,
    pub order: i32,
    pub permissions: Vec<String>,
    pub layout: Option<ShellLayoutMode>,
    /// Explicit target application for a cross-plugin shell navigation contribution.
    /// App-owned navigation may omit this because the enclosing app is authoritative.
    pub app_key: Option<String>,
    /// Provider-independent application target. Use this instead of `appKey`
    /// when the contributor should not depend on the implementation plugin.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub app_target: Option<ShellAppTarget>,
    /// Deterministic placement relative to owner or contributed navigation anchors.
    pub placement: Option<ShellNavigationPlacement>,
    pub children: Vec<ShellNavigationItem>,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Eq, Debug, Default)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub struct ShellNavigationPlacement {
    pub before: Option<String>,
    pub after: Option<String>,
}

impl Default for ShellNavigationItem {
    fn default() -> Self {
        Self {
            key: String::new(),
            label: String::new(),
            icon: None,
            path: String::new(),
            order: default_order(),
            permissions: Vec::new(),
            layout: None,
            app_key: None,
            app_target: None,
            placement: None,
            children: Vec::new(),
        }
    }
}

impl ShellNavigationItem {
    pub fn target_app_key(&self) -> Option<&str> {
        self.app_target
            .as_ref()
            .map(|target| target.key.as_str())
            .or(self.app_key.as_deref())
            .map(str::trim)
            .filter(|value| !value.is_empty())
    }

    pub fn capability_app_target(&self) -> Option<&ShellAppTarget> {
        self.app_target.as_ref()
    }
}

/// Page declaration supplied by a plugin package.
///
/// Runtime-owned fields, including the source plugin key, are added by the
/// runtime resolver and are never accepted from the package manifest.
#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[cfg_attr(feature = "schema", derive(schemars::JsonSchema))]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub struct ShellPage {
    pub key: String,
    /// Concrete/direct application target retained for intentionally coupled
    /// plugins and backwards compatibility.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub app_key: String,
    /// Provider-independent application target resolved from the enabled graph.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub app_target: Option<ShellAppTarget>,
    pub path: String,
    pub module: String,
    pub layout: Option<ShellLayoutMode>,
    /// Page-specific access policy. The shell filters inaccessible routes before
    /// they reach the browser, even when a navigation item is omitted.
    pub permissions: Vec<String>,
}

impl Default for ShellPage {
    fn default() -> Self {
        Self {
            key: String::new(),
            app_key: String::new(),
            app_target: None,
            path: String::new(),
            module: String::new(),
            layout: None,
            permissions: Vec::new(),
        }
    }
}

impl ShellPage {
    pub fn target_app_key(&self) -> Option<&str> {
        self.app_target
            .as_ref()
            .map(|target| target.key.as_str())
            .or_else(|| (!self.app_key.trim().is_empty()).then_some(self.app_key.as_str()))
            .map(str::trim)
            .filter(|value| !value.is_empty())
    }

    pub fn capability_app_target(&self) -> Option<&ShellAppTarget> {
        self.app_target.as_ref()
    }
}
