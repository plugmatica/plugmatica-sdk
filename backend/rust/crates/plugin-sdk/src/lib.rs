//! Public guest-plugin SDK for Plugmatica.
//!
//! This crate is consumed by separately built plugins as well as platform tests.
//! A public item can therefore be intentional even when `runtime-api` has no direct
//! call site for it; apply `REFACTORING_BOUNDARIES.md` before dead-code removal.

#![deny(missing_docs)]

mod blob;
mod connections;
mod context;
mod entity;
mod error;
mod host_abi;
mod http;
mod method;
mod operation;
mod outbound_http;
mod registry;
mod route;
mod sftp;
mod smtp;
mod test_host;
mod validation;
mod workflow;

#[doc(hidden)]
#[cfg(target_arch = "wasm32")]
/// Low-level guest ABI helpers used by the generated WASM exports.
pub mod abi;

pub use blob::{BlobClient, BlobReader, BlobWriter};
pub use connections::ConnectionsClient;
pub use context::*;
pub use entity::{
    EntityPage, EntityQuery, ForeignEntityRepository, PluginEntity, PluginEntityAugmentation,
    PluginId, Repository, ScanBudget, ScanProgress, StoredEntity,
};
pub use error::{Error, Result};
pub use http::{Request, Response, StatusCode};
pub use method::Method;
pub use operation::{decode_payload, encode_payload, HttpInput, TypedOperation};
pub use outbound_http::OutboundHttpClient;
pub use plugmatica_protocol::{
    normalized_delivery_address, AccessPolicy, ActivityAttachCheckRequest,
    ActivityAttachCheckResult, ActivityEventOptIn, ActivityListRequest, ActivityRecordRequest,
    ActivitySubject, ActivitySubjectPolicy, BackendCapabilityTarget, BackendContractDefinition,
    BackendContractRequirement, BackendEventTarget, BackendOperationCapabilityTarget,
    BackendOperationPhase, BackendOperationTarget, BackendSurface, BlobChecksum,
    BlobChecksumAlgorithm, BlobCommitRequest, BlobCreateRequest, BlobDeleteRequest, BlobLimits,
    BlobMetadata, BlobOwner, BlobRef, BlobStatRequest, BlobState, BlobStorageClass,
    ConfigurationProtection, ConfigurationScopePolicy, ConfigurationValueType,
    ConfigurationVariableDescriptor, ConnectionCatalogueDescriptor, ConnectionHealthTestDescriptor,
    ConnectionReconnectDescriptor, ConnectionTypeDescriptor, EmailDeliveryProviderResult,
    EmailDeliveryRequest, EntityAugmentationDescriptor, EntityAugmentationTarget, EntityCountGroup,
    EntityFieldDescriptor, EntityFieldKind, EntityFilter, EntityFilterOperator, EntityRange,
    EntityRef, EntityRefTarget, EntityRelationshipPolicy, EntityRelationshipRequest,
    EntityRemovedFieldDescriptor, EntityScope, EntitySearch, EntitySort, EventEnvelope,
    ExtensionVisibility, FieldSensitivity, ManagedConnection, OAuthApplicationDescriptor,
    OAuthRegionDiscoveryDescriptor, OAuthRegionPolicyDescriptor, OperationHookResponse,
    OperationInvocation, OutboundHttpRequest, OutboundHttpRequestBody, OutboundHttpResponse,
    OutboundHttpResponseBody, OutboundHttpResponseMode, OutboundSftpOperation, OutboundSftpRequest,
    OutboundSftpResponse, OutboundSmtpRequest, OutboundSmtpResponse, ProviderTarget, SftpEntry,
    SftpOperation, WorkflowEventPolicy, WorkflowExecution, WorkflowExecutionStatus,
    WorkflowManagedResourceKind, WorkflowManagedResourceRef, WorkflowNodeIdempotency,
    WorkflowNodeSummaryDescriptor, WorkflowNodeSummaryDisplay, WorkflowNodeSummaryField,
    WorkflowNodeSummarySource, WorkflowResourceBindingDescriptor, WorkflowRetryPolicy,
    ACTIVITY_CONTRACT_VERSION, EMAIL_DELIVERY_CAPABILITY, EMAIL_DELIVERY_CONTRACT_ID,
    EMAIL_DELIVERY_CONTRACT_REQUIREMENT, EMAIL_DELIVERY_CONTRACT_VERSION,
    ENTITY_RELATIONSHIP_VERSION,
};
pub use plugmatica_sdk_macros::{plugin, PluginEntity};
pub use registry::{
    EntityAccessProfile, EntityOperation, Operations, PluginRegistry, WorkflowAction,
};
pub use sftp::OutboundSftpClient;
pub use smtp::OutboundSmtpClient;
pub use validation::{bounded_optional_text, entity_ref, optional_text, required_text, TextLimit};
pub use workflow::WorkflowClient;

#[cfg(not(target_arch = "wasm32"))]
pub use host_abi::native as native_host;

/// Common imports for implementing a plugin's backend facet.
pub mod prelude {
    pub use crate::{
        bounded_optional_text, decode_payload, encode_payload, entity_ref,
        normalized_delivery_address, optional_text, plugin, required_text, AccessPolicy,
        BackendCapabilityTarget, BackendContractDefinition, BackendContractRequirement,
        BackendEventTarget, BackendOperationCapabilityTarget, BackendOperationPhase,
        BackendOperationTarget, BackendSurface, BlobChecksum, BlobChecksumAlgorithm, BlobClient,
        BlobCommitRequest, BlobCreateRequest, BlobDeleteRequest, BlobLimits, BlobMetadata,
        BlobOwner, BlobReader, BlobRef, BlobStatRequest, BlobState, BlobStorageClass, BlobWriter,
        ConfigurationProtection, ConfigurationScopePolicy, ConfigurationValueType,
        ConfigurationVariableDescriptor, ConnectionCatalogueDescriptor,
        ConnectionHealthTestDescriptor, ConnectionReconnectDescriptor, ConnectionTypeDescriptor,
        EmailDeliveryProviderResult, EmailDeliveryRequest, EntityAccessProfile,
        EntityAugmentationDescriptor, EntityAugmentationTarget, EntityCountGroup,
        EntityFieldDescriptor, EntityFieldKind, EntityFilter, EntityFilterOperator,
        EntityOperation, EntityPage, EntityQuery, EntityRange, EntityRef, EntityRefTarget,
        EntityRemovedFieldDescriptor, EntitySearch, EntitySort, Error, EventEnvelope,
        ExtensionVisibility, FieldSensitivity, HttpInput, ManagedConnection, Method,
        NotificationClient, NotificationInput, NotificationKind, OAuthApplicationDescriptor,
        OAuthRegionDiscoveryDescriptor, OAuthRegionPolicyDescriptor, ObjectClient,
        OperationHookResponse, OperationInvocation, Operations, OutboundHttpClient,
        OutboundHttpRequest, OutboundHttpRequestBody, OutboundHttpResponse,
        OutboundHttpResponseBody, OutboundHttpResponseMode, OutboundSftpClient,
        OutboundSftpOperation, OutboundSftpRequest, OutboundSftpResponse, OutboundSmtpClient,
        OutboundSmtpRequest, OutboundSmtpResponse, PluginContext, PluginEntity,
        PluginEntityAugmentation, PluginId, PluginRegistry, ProviderTarget, PublishedNotification,
        Request, Response, Result, ScanBudget, ScanProgress, SftpEntry, SftpOperation, StatusCode,
        StoredEntity, TextLimit, TypedOperation, VersionedSetting, WorkflowAction, WorkflowClient,
        WorkflowEventPolicy, WorkflowExecution, WorkflowExecutionStatus,
        WorkflowManagedResourceKind, WorkflowManagedResourceRef, WorkflowNodeIdempotency,
        WorkflowNodeSummaryDescriptor, WorkflowNodeSummaryDisplay, WorkflowNodeSummaryField,
        WorkflowNodeSummarySource, WorkflowResourceBindingDescriptor, WorkflowRetryPolicy,
        EMAIL_DELIVERY_CAPABILITY, EMAIL_DELIVERY_CONTRACT_ID, EMAIL_DELIVERY_CONTRACT_REQUIREMENT,
        EMAIL_DELIVERY_CONTRACT_VERSION,
    };
    pub use serde::{Deserialize, Serialize};
    pub use serde_json::{json, Value};
}

#[doc(hidden)]
/// Internal re-exports consumed by the procedural macros generated by this SDK.
pub mod __private {
    pub use plugmatica_protocol;
    pub use serde_json;

    #[cfg(target_arch = "wasm32")]
    pub use crate::abi;
}
