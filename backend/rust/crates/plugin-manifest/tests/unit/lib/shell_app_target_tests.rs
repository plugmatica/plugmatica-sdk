use super::*;
use serde_json::{Value, json};

fn manifest_with_page(page: Value) -> Value {
    json!({
        "manifestVersion": PLUGIN_MANIFEST_VERSION,
        "protocolVersion": PLUGIN_PROTOCOL_VERSION,
        "key": "plugmatica.shell-consumer",
        "name": "Shell consumer",
        "version": "1.0.0",
        "description": "Shell app target validation fixture.",
        "author": "Plugmatica",
        "dependencies": { "plugins": [] },
        "permissions": [],
        "shell": {
            "apps": [],
            "navigation": [],
            "pages": [page]
        },
        "frontend": {
            "entryPoint": "frontend/remoteEntry.js",
            "moduleName": "plugmatica_shell_consumer",
            "exposes": ["./Page"],
            "extensionSurfaces": [],
            "extensionEvents": [],
            "extensionProviders": [],
            "extensions": []
        }
    })
}

#[test]
fn page_can_target_shell_app_without_provider_plugin_identity() {
    let manifest = PluginManifest::parse(manifest_with_page(json!({
        "key": "customer.contacts",
        "appTarget": { "key": "customers", "required": true },
        "path": "/customers/contacts",
        "module": "./Page"
    })))
    .expect("provider-independent app target must parse");

    let page = &manifest.shell.pages[0];
    assert_eq!(page.target_app_key(), Some("customers"));
    assert!(
        page.capability_app_target()
            .is_some_and(|target| target.required)
    );

    let round_trip =
        serde_json::to_value(&manifest).expect("provider-independent app target must serialize");
    let serialized_page = &round_trip["shell"]["pages"][0];
    assert!(
        serialized_page.get("appKey").is_none(),
        "an empty direct appKey must not be emitted beside appTarget"
    );
    PluginManifest::parse(round_trip)
        .expect("provider-independent app target must survive serialize/parse round-trip");
}

#[test]
fn page_rejects_direct_and_provider_independent_app_targets_together() {
    let error = PluginManifest::parse(manifest_with_page(json!({
        "key": "customer.contacts",
        "appKey": "customers",
        "appTarget": { "key": "customers", "required": true },
        "path": "/customers/contacts",
        "module": "./Page"
    })))
    .expect_err("appKey/appTarget must be exclusive");

    assert!(error.contains("cannot declare both appKey and appTarget"));
}
