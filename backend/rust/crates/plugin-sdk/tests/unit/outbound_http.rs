use super::*;
use crate::native_host;
use plugmatica_protocol::{
    HostCallResponse, OutboundHttpRequestBody, OutboundHttpResponseBody, PluginActor,
    PluginExecutionScope, PluginInvocationContext,
};

fn context() -> crate::PluginContext {
    crate::PluginContext::new(PluginInvocationContext {
        plugin_key: "sample.connector".to_string(),
        plugin_version: "1.0.0".to_string(),
        actor: PluginActor::default(),
        scope: PluginExecutionScope::runtime(),
        invocation_id: "invocation-1".to_string(),
        correlation_id: "correlation-1".to_string(),
        depth: 0,
    })
}

#[test]
fn client_sends_typed_request_and_decodes_response() {
    let _host = native_host::install(|request| match request {
        HostCallRequest::OutboundHttp { request } => {
            assert_eq!(request.method, "POST");
            assert!(matches!(request.body, OutboundHttpRequestBody::Json { .. }));
            HostCallResponse::value(
                serde_json::to_value(OutboundHttpResponse {
                    status: 201,
                    headers: Default::default(),
                    body: OutboundHttpResponseBody::Json {
                        value: serde_json::json!({ "created": true }),
                    },
                    final_url: request.url,
                    redirects: Vec::new(),
                })
                .unwrap(),
            )
        }
        _ => panic!("unexpected host call"),
    });

    let response = context()
        .http()
        .send(OutboundHttpRequest {
            method: "POST".to_string(),
            url: "https://api.example.com/items".to_string(),
            body: OutboundHttpRequestBody::Json {
                value: serde_json::json!({ "name": "sample" }),
            },
            ..Default::default()
        })
        .unwrap();
    assert_eq!(response.status, 201);
}
