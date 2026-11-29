use super::*;

#[test]
fn matches_relative_and_absolute_root() {
    let route = PluginRoutePattern::parse("/").unwrap();

    assert!(route.match_path("").is_some());
    assert!(route.match_path("/").is_some());
}

#[test]
fn matches_plugin_relative_request_path() {
    let route = PluginRoutePattern::parse("/summary").unwrap();

    assert!(route.match_path("summary").is_some());
    assert!(route.match_path("/summary").is_some());
}

#[test]
fn matches_plugin_relative_parameter_path() {
    let route = PluginRoutePattern::parse("/records/{id}").unwrap();

    let matched = route.match_path("records/123").unwrap();

    assert_eq!(matched.params.get("id").unwrap(), "123");
}
#[test]
fn rejects_host_owned_route_prefix() {
    assert!(PluginRoutePattern::parse("/_entities/customer").is_err());
    assert!(PluginRoutePattern::parse("/_dependencies/x").is_err());
}

#[test]
fn normalizes_supported_methods() {
    assert_eq!(normalize_plugin_http_method(" get ").unwrap(), "GET");
    assert!(normalize_plugin_http_method("TRACE").is_err());
}

#[test]
fn route_shape_ignores_parameter_names() {
    let left = PluginRoutePattern::parse("/records/{id}").unwrap();
    let right = PluginRoutePattern::parse("/records/{record_id}").unwrap();
    assert_eq!(left.shape(), right.shape());
}

#[test]
fn matches_and_decodes_parameter() {
    let route = PluginRoutePattern::parse("/records/{id}").unwrap();
    let matched = route.match_path("/records/A%20B").unwrap();
    assert_eq!(matched.params.get("id").unwrap(), "A B");
}

#[test]
fn rejects_encoded_path_separator() {
    let route = PluginRoutePattern::parse("/records/{id}").unwrap();
    assert!(route.match_path("/records/a%2Fb").is_none());
}
#[test]
fn rejects_colon_parameter_syntax() {
    assert!(PluginRoutePattern::parse("/records/:id").is_err());
}
