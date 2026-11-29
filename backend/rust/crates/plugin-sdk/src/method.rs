use plugmatica_protocol::normalize_plugin_http_method;
use std::fmt;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
/// Supported method values.
pub enum Method {
    /// `Method` variant representing get.
    Get,
    /// `Method` variant representing post.
    Post,
    /// `Method` variant representing put.
    Put,
    /// `Method` variant representing patch.
    Patch,
    /// `Method` variant representing delete.
    Delete,
    /// `Method` variant representing head.
    Head,
    /// `Method` variant representing options.
    Options,
}

impl Method {
    /// Returns str for this value.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Get => "GET",
            Self::Post => "POST",
            Self::Put => "PUT",
            Self::Patch => "PATCH",
            Self::Delete => "DELETE",
            Self::Head => "HEAD",
            Self::Options => "OPTIONS",
        }
    }

    /// Parses and validates the supplied value.
    pub fn parse(value: &str) -> std::result::Result<Self, String> {
        match normalize_plugin_http_method(value)?.as_str() {
            "GET" => Ok(Self::Get),
            "POST" => Ok(Self::Post),
            "PUT" => Ok(Self::Put),
            "PATCH" => Ok(Self::Patch),
            "DELETE" => Ok(Self::Delete),
            "HEAD" => Ok(Self::Head),
            "OPTIONS" => Ok(Self::Options),
            _ => unreachable!("protocol normalizer returned unsupported method"),
        }
    }
}

impl fmt::Display for Method {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(self.as_str())
    }
}
