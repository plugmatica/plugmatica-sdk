//! Existing command, query, job and custom-operation registrations.
//! All typed and value handlers use the same canonical registration maps.

use super::{normalize_key, CustomRegistration, PluginRegistry, ValueHandler, ValueRegistration};
use crate::operation::RegisteredValueHandler;
use crate::TypedOperation;
use plugmatica_protocol::{
    AccessPolicy, BackendCallableDescriptor, BackendContractDefinition,
    BackendCustomOperationDescriptor,
};
use serde::{de::DeserializeOwned, Serialize};
use std::sync::Arc;

#[derive(Clone, Copy)]
enum RegistrationKind {
    Command,
    Query,
    Job,
}

impl PluginRegistry {
    /// Registers a command handler in the plugin descriptor.
    pub fn command(&mut self, key: impl Into<String>, handler: ValueHandler) -> &mut Self {
        self.command_with_access(key, AccessPolicy::public(), handler)
    }

    /// Command with access.
    pub fn command_with_access(
        &mut self,
        key: impl Into<String>,
        access: AccessPolicy,
        handler: ValueHandler,
    ) -> &mut Self {
        self.insert_value_registration(
            "command",
            key.into(),
            access,
            None,
            Arc::new(handler),
            RegistrationKind::Command,
        );
        self
    }

    /// Registers a command handler with a versioned public operation contract.
    pub fn command_with_contract(
        &mut self,
        key: impl Into<String>,
        contract: BackendContractDefinition,
        handler: ValueHandler,
    ) -> &mut Self {
        self.command_with_contract_and_access(key, AccessPolicy::public(), contract, handler)
    }

    /// Registers a command handler with access policy and a versioned public
    /// operation contract used by provider-independent operation hooks.
    pub fn command_with_contract_and_access(
        &mut self,
        key: impl Into<String>,
        access: AccessPolicy,
        contract: BackendContractDefinition,
        handler: ValueHandler,
    ) -> &mut Self {
        self.insert_value_registration(
            "command",
            key.into(),
            access,
            Some(contract),
            Arc::new(handler),
            RegistrationKind::Command,
        );
        self
    }

    /// Registers a query handler in the plugin descriptor.
    pub fn query(&mut self, key: impl Into<String>, handler: ValueHandler) -> &mut Self {
        self.query_with_access(key, AccessPolicy::public(), handler)
    }

    /// Query with access.
    pub fn query_with_access(
        &mut self,
        key: impl Into<String>,
        access: AccessPolicy,
        handler: ValueHandler,
    ) -> &mut Self {
        self.insert_value_registration(
            "query",
            key.into(),
            access,
            None,
            Arc::new(handler),
            RegistrationKind::Query,
        );
        self
    }

    /// Registers a query handler with a versioned public operation contract.
    pub fn query_with_contract(
        &mut self,
        key: impl Into<String>,
        contract: BackendContractDefinition,
        handler: ValueHandler,
    ) -> &mut Self {
        self.query_with_contract_and_access(key, AccessPolicy::public(), contract, handler)
    }

    /// Registers a query handler with access policy and a versioned public
    /// operation contract.
    pub fn query_with_contract_and_access(
        &mut self,
        key: impl Into<String>,
        access: AccessPolicy,
        contract: BackendContractDefinition,
        handler: ValueHandler,
    ) -> &mut Self {
        self.insert_value_registration(
            "query",
            key.into(),
            access,
            Some(contract),
            Arc::new(handler),
            RegistrationKind::Query,
        );
        self
    }

    /// Registers a typed command using the canonical command dispatch.
    pub fn command_typed<I, O>(
        &mut self,
        key: impl Into<String>,
        handler: TypedOperation<I, O>,
    ) -> &mut Self
    where
        I: DeserializeOwned + 'static,
        O: Serialize + 'static,
    {
        self.command_typed_with_access(key, AccessPolicy::public(), handler)
    }

    /// Registers a typed command with a host-enforced access policy.
    pub fn command_typed_with_access<I, O>(
        &mut self,
        key: impl Into<String>,
        access: AccessPolicy,
        handler: TypedOperation<I, O>,
    ) -> &mut Self
    where
        I: DeserializeOwned + 'static,
        O: Serialize + 'static,
    {
        self.insert_value_registration(
            "command",
            key.into(),
            access,
            None,
            handler.into_handler(),
            RegistrationKind::Command,
        );
        self
    }

    /// Registers a typed query using the canonical query dispatch.
    pub fn query_typed<I, O>(
        &mut self,
        key: impl Into<String>,
        handler: TypedOperation<I, O>,
    ) -> &mut Self
    where
        I: DeserializeOwned + 'static,
        O: Serialize + 'static,
    {
        self.query_typed_with_access(key, AccessPolicy::public(), handler)
    }

    /// Registers a typed query with a host-enforced access policy.
    pub fn query_typed_with_access<I, O>(
        &mut self,
        key: impl Into<String>,
        access: AccessPolicy,
        handler: TypedOperation<I, O>,
    ) -> &mut Self
    where
        I: DeserializeOwned + 'static,
        O: Serialize + 'static,
    {
        self.insert_value_registration(
            "query",
            key.into(),
            access,
            None,
            handler.into_handler(),
            RegistrationKind::Query,
        );
        self
    }

    /// Registers a typed job using the canonical background job dispatch.
    pub fn job_typed<I, O>(
        &mut self,
        key: impl Into<String>,
        handler: TypedOperation<I, O>,
    ) -> &mut Self
    where
        I: DeserializeOwned + 'static,
        O: Serialize + 'static,
    {
        self.job_typed_with_access(key, AccessPolicy::public(), handler)
    }

    /// Registers a typed job with a host-enforced access policy.
    pub fn job_typed_with_access<I, O>(
        &mut self,
        key: impl Into<String>,
        access: AccessPolicy,
        handler: TypedOperation<I, O>,
    ) -> &mut Self
    where
        I: DeserializeOwned + 'static,
        O: Serialize + 'static,
    {
        self.insert_value_registration(
            "job",
            key.into(),
            access,
            None,
            handler.into_handler(),
            RegistrationKind::Job,
        );
        self
    }

    /// Registers a background job handler.
    pub fn job(&mut self, key: impl Into<String>, handler: ValueHandler) -> &mut Self {
        self.job_with_access(key, AccessPolicy::public(), handler)
    }

    /// Job with access.
    pub fn job_with_access(
        &mut self,
        key: impl Into<String>,
        access: AccessPolicy,
        handler: ValueHandler,
    ) -> &mut Self {
        self.insert_value_registration(
            "job",
            key.into(),
            access,
            None,
            Arc::new(handler),
            RegistrationKind::Job,
        );
        self
    }

    /// Registers a job handler with a versioned public operation contract.
    pub fn job_with_contract(
        &mut self,
        key: impl Into<String>,
        contract: BackendContractDefinition,
        handler: ValueHandler,
    ) -> &mut Self {
        self.job_with_contract_and_access(key, AccessPolicy::public(), contract, handler)
    }

    /// Registers a job handler with access policy and a versioned public
    /// operation contract.
    pub fn job_with_contract_and_access(
        &mut self,
        key: impl Into<String>,
        access: AccessPolicy,
        contract: BackendContractDefinition,
        handler: ValueHandler,
    ) -> &mut Self {
        self.insert_value_registration(
            "job",
            key.into(),
            access,
            Some(contract),
            Arc::new(handler),
            RegistrationKind::Job,
        );
        self
    }

    /// Custom operation.
    pub fn custom_operation(
        &mut self,
        surface: impl Into<String>,
        operation: impl Into<String>,
        handler: ValueHandler,
    ) -> &mut Self {
        self.custom_operation_with_access(surface, operation, AccessPolicy::public(), handler)
    }

    /// Custom operation with access.
    pub fn custom_operation_with_access(
        &mut self,
        surface: impl Into<String>,
        operation: impl Into<String>,
        access: AccessPolicy,
        handler: ValueHandler,
    ) -> &mut Self {
        let surface = surface.into().trim().to_string();
        let operation = operation.into().trim().to_string();
        let identity = (surface.clone(), operation.clone());
        let registration = CustomRegistration {
            descriptor: BackendCustomOperationDescriptor {
                surface: surface.clone(),
                operation: operation.clone(),
                handler: format!("custom:{surface}:{operation}"),
                access,
            },
            handler,
        };
        if self
            .custom_operations
            .insert(identity, registration)
            .is_some()
        {
            self.registration_errors.push(format!(
                "duplicate custom backend operation '{surface}:{operation}'"
            ));
        }
        self
    }

    fn insert_value_registration(
        &mut self,
        kind: &str,
        key: String,
        access: AccessPolicy,
        contract: Option<BackendContractDefinition>,
        handler: RegisteredValueHandler,
        registration_kind: RegistrationKind,
    ) {
        let Some(key) = normalize_key(key, kind, &mut self.registration_errors) else {
            return;
        };
        let registration = ValueRegistration {
            descriptor: BackendCallableDescriptor {
                key: key.clone(),
                handler: key.clone(),
                access,
                contract,
            },
            handler,
        };
        let existing = match registration_kind {
            RegistrationKind::Command => self.commands.insert(key.clone(), registration),
            RegistrationKind::Query => self.queries.insert(key.clone(), registration),
            RegistrationKind::Job => self.jobs.insert(key.clone(), registration),
        };
        if existing.is_some() {
            self.registration_errors
                .push(format!("duplicate {kind} '{key}'"));
        }
    }
}
