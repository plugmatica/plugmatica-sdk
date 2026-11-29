use percent_encoding::percent_decode_str;
use std::collections::{HashMap, HashSet};

/// Supported plugin HTTP methods.
pub const SUPPORTED_PLUGIN_HTTP_METHODS: &[&str] =
    &["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];

/// Normalizes and validates plugin HTTP method.
pub fn normalize_plugin_http_method(value: &str) -> Result<String, String> {
    let method = value.trim().to_ascii_uppercase();

    if SUPPORTED_PLUGIN_HTTP_METHODS.contains(&method.as_str()) {
        Ok(method)
    } else {
        Err(format!("unsupported plugin HTTP method '{value}'"))
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
/// Wire-format representation of plugin route match.
pub struct PluginRouteMatch {
    /// Route or operation parameters captured for this value.
    pub params: HashMap<String, String>,
    /// Specificity score used when comparing matches.
    pub score: usize,
}

#[derive(Clone, Debug, PartialEq, Eq)]
/// Wire-format representation of plugin route pattern.
pub struct PluginRoutePattern {
    canonical_path: String,
    shape: String,
    segments: Vec<RouteSegment>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
enum RouteSegment {
    Static(String),
    Parameter(String),
}

impl PluginRoutePattern {
    /// Parses and validates the supplied value.
    pub fn parse(path: &str) -> Result<Self, String> {
        let canonical_path = validate_declared_path(path)?;

        if canonical_path == "/" {
            return Ok(Self {
                canonical_path,
                shape: "/".to_string(),
                segments: Vec::new(),
            });
        }

        let mut segments = Vec::new();
        let mut parameter_names = HashSet::new();
        let mut shape_parts = Vec::new();

        for segment in canonical_path.trim_start_matches('/').split('/') {
            let parameter_name = segment
                .strip_prefix('{')
                .and_then(|value| value.strip_suffix('}'));

            if let Some(name) = parameter_name {
                validate_parameter_name(name)?;

                if !parameter_names.insert(name.to_string()) {
                    return Err(format!(
                        "route path '{}' contains duplicate parameter '{}'",
                        canonical_path, name
                    ));
                }

                segments.push(RouteSegment::Parameter(name.to_string()));
                shape_parts.push(":*");
            } else {
                if segment == "." || segment == ".." {
                    return Err(format!(
                        "route path '{}' contains unsafe segment '{}'",
                        canonical_path, segment
                    ));
                }
                if segment.starts_with(':') {
                    return Err(format!(
                                        "route path '{}' uses unsupported ':' parameter syntax in segment '{}'; use '{{{}}}'",
                                        canonical_path,
                                        segment,
                                        segment.trim_start_matches(':'),
                                    ));
                }
                if segment.starts_with('{') || segment.ends_with('}') {
                    return Err(format!(
                        "route path '{}' contains malformed parameter segment '{}'",
                        canonical_path, segment
                    ));
                }

                segments.push(RouteSegment::Static(segment.to_string()));
                shape_parts.push(segment);
            }
        }
        let shape = format!("/{}", shape_parts.join("/"));

        Ok(Self {
            canonical_path,
            shape,
            segments,
        })
    }

    /// Returns the normalized route pattern.
    pub fn path(&self) -> &str {
        &self.canonical_path
    }

    /// Path-only route shape used to detect declarations which are semantically
    /// indistinguishable, e.g. `/records/{id}` and `/records/{record_id}`.
    pub fn shape(&self) -> &str {
        &self.shape
    }

    /// Match path.
    pub fn match_path(&self, request_path: &str) -> Option<PluginRouteMatch> {
        let request_segments = parse_request_segments(request_path).ok()?;

        if request_segments.len() != self.segments.len() {
            return None;
        }

        let mut params = HashMap::new();
        let mut static_segments = 0usize;

        for (pattern, actual) in self.segments.iter().zip(request_segments) {
            match pattern {
                RouteSegment::Static(expected) => {
                    if expected != &actual {
                        return None;
                    }
                    static_segments += 1;
                }
                RouteSegment::Parameter(name) => {
                    params.insert(name.clone(), actual);
                }
            }
        }

        Some(PluginRouteMatch {
            params,
            score: static_segments * 1_000 + self.segments.len(),
        })
    }
}

fn validate_declared_path(path: &str) -> Result<String, String> {
    let path = path.trim();

    if path.is_empty() || !path.starts_with('/') {
        return Err("plugin route path must start with '/'".to_string());
    }
    if path.starts_with("/_") {
        return Err(format!(
            "plugin route path '{path}' uses reserved host-owned '/_' prefix"
        ));
    }

    if path.contains('?')
        || path.contains('#')
        || path.contains('\\')
        || path.chars().any(char::is_control)
    {
        return Err(format!(
            "plugin route path '{path}' contains unsupported characters"
        ));
    }

    if path.len() > 1 && path.ends_with('/') {
        return Err(format!(
            "plugin route path '{path}' must not end with '/' unless it is the root path"
        ));
    }

    if path.contains("//") {
        return Err(format!(
            "plugin route path '{path}' contains an empty segment"
        ));
    }

    Ok(path.to_string())
}

fn validate_parameter_name(name: &str) -> Result<(), String> {
    if name.is_empty() {
        return Err("plugin route parameter name cannot be empty".to_string());
    }

    let mut characters = name.chars();
    let Some(first) = characters.next() else {
        return Err("plugin route parameter name cannot be empty".to_string());
    };

    if !(first.is_ascii_alphabetic() || first == '_')
        || !characters.all(|character| character.is_ascii_alphanumeric() || character == '_')
    {
        return Err(format!(
            "plugin route parameter '{{{name}}}' must use an ASCII identifier"
        ));
    }

    Ok(())
}

fn parse_request_segments(path: &str) -> Result<Vec<String>, String> {
    let path = path.trim();

    // The host/router may provide the plugin-relative root as either
    // "" or "/".
    if path.is_empty() || path == "/" {
        return Ok(Vec::new());
    }

    if path.contains('?')
        || path.contains('#')
        || path.contains('\\')
        || path.chars().any(char::is_control)
    {
        return Err(format!(
            "request path '{path}' contains unsupported characters"
        ));
    }

    // Request paths may arrive from the host either as:
    //
    //     /records/123
    //
    // or plugin-relative:
    //
    //     records/123
    //
    // Internally we only care about segments, so accept both forms.
    let path = path.strip_prefix('/').unwrap_or(path);

    if path.is_empty() {
        return Ok(Vec::new());
    }

    if path.ends_with('/') {
        return Err(format!("request path '{path}' must not end with '/'"));
    }

    if path.contains("//") {
        return Err(format!("request path '{path}' contains an empty segment"));
    }

    path.split('/')
        .map(|segment| {
            let decoded = percent_decode_str(segment)
                .decode_utf8()
                .map_err(|_| format!("request path segment '{segment}' is not valid UTF-8"))?
                .into_owned();

            if decoded.is_empty()
                || decoded == "."
                || decoded == ".."
                || decoded.contains('/')
                || decoded.contains('\\')
                || decoded.chars().any(char::is_control)
            {
                return Err(format!(
                    "request path segment '{segment}' decodes to an unsafe value"
                ));
            }

            Ok(decoded)
        })
        .collect()
}

#[cfg(test)]
#[path = "../tests/unit/route.rs"]
mod tests;
