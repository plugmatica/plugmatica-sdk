//! Procedural macros for declaring Plugmatica backend plugins and entity schemas.
//!
//! These macros generate the stable guest ABI entry points and entity metadata consumed by
//! the Plugmatica runtime while keeping plugin implementations idiomatic Rust.

#![deny(missing_docs)]

use proc_macro::TokenStream;
use proc_macro2::Span;
use quote::{quote, ToTokens};
use syn::{
    ext::IdentExt, parse_macro_input, Attribute, Data, DeriveInput, Fields, ItemFn, LitStr, Type,
};

/// Marks the plugin registry factory and generates the stable Plugmatica guest ABI exports.
///
/// Apply this to a synchronous function that accepts exactly one `&mut PluginRegistry`. The
/// generated WASM exports delegate allocation, invocation dispatch, and descriptor generation to
/// `plugin-sdk` while leaving the annotated function available to native tests.
#[proc_macro_attribute]
pub fn plugin(_attribute: TokenStream, item: TokenStream) -> TokenStream {
    let function = parse_macro_input!(item as ItemFn);

    if function.sig.asyncness.is_some() {
        return syn::Error::new_spanned(
            &function.sig,
            "#[plugin] registry factory must be synchronous; individual host services are synchronous guest calls backed by the async runtime host",
        )
        .to_compile_error()
        .into();
    }

    if function.sig.inputs.len() != 1 {
        return syn::Error::new_spanned(
            &function.sig.inputs,
            "#[plugin] function must accept exactly one argument: &mut PluginRegistry",
        )
        .to_compile_error()
        .into();
    }

    let function_name = &function.sig.ident;

    quote! {
        #function

        #[cfg(target_arch = "wasm32")]
        #[no_mangle]
        pub extern "C" fn plugin_alloc(len: i32) -> i32 {
            ::plugmatica_sdk::__private::abi::alloc(len)
        }

        #[cfg(target_arch = "wasm32")]
        #[no_mangle]
        pub extern "C" fn plugin_dealloc(ptr: i32, len: i32) {
            ::plugmatica_sdk::__private::abi::dealloc(ptr, len)
        }

        #[cfg(target_arch = "wasm32")]
        #[no_mangle]
        pub extern "C" fn plugin_handle_invocation(ptr: i32, len: i32) -> i64 {
            ::plugmatica_sdk::__private::abi::handle_invocation(#function_name, ptr, len)
        }

        #[cfg(target_arch = "wasm32")]
        #[no_mangle]
        pub extern "C" fn plugin_describe() -> i64 {
            ::plugmatica_sdk::__private::abi::describe(#function_name)
        }
    }
    .into()
}

/// Derives the `PluginEntity` contract and descriptor metadata for a backend entity type.
///
/// The derive consumes `plugin_entity`, `plugin_id`, `plugin_index`, `plugin_sensitive`,
/// `plugin_secret`, `plugin_field`, `plugin_entity_ref`, `plugin_rename`, `plugin_migrate`, and `plugin_default`
/// attributes and emits the schema metadata used by managed entity storage.
#[proc_macro_derive(
    PluginEntity,
    attributes(
        plugin_entity,
        plugin_id,
        plugin_index,
        plugin_sensitive,
        plugin_secret,
        plugin_field,
        plugin_entity_ref,
        plugin_rename,
        plugin_migrate,
        plugin_default,
        serde
    )
)]
/// Expands a Rust struct into the `PluginEntity` implementation and descriptor metadata.
pub fn derive_plugin_entity(input: TokenStream) -> TokenStream {
    let input = parse_macro_input!(input as DeriveInput);
    match expand_plugin_entity(input) {
        Ok(tokens) => tokens.into(),
        Err(error) => error.to_compile_error().into(),
    }
}

#[derive(Default)]
struct EntityOptions {
    name: Option<String>,
    version: u32,
    visibility: Option<String>,
    capability: Option<String>,
    required_scope: Option<String>,
    scope: Option<String>,
    removed_fields: Vec<String>,
}

struct FieldOptions {
    serialized_name: String,
    ty: Type,
    id: bool,
    indexed: bool,
    sensitive: bool,
    secret: bool,
    read_capability: Option<String>,
    write_capability: Option<String>,
    rename_from: Option<String>,
    migration: Option<proc_macro2::TokenStream>,
    creation_default: Option<proc_macro2::TokenStream>,
    entity_ref: Option<(String, String)>,
}

fn scalar_literal(expr: &syn::Expr, attribute: &str) -> syn::Result<proc_macro2::TokenStream> {
    let integer = match expr {
        syn::Expr::Lit(lit) => match &lit.lit {
            syn::Lit::Str(value) => return Ok(quote!(::plugmatica_sdk::__private::plugmatica_protocol::EntityMigrationValue::String(#value.to_string()))),
            syn::Lit::Bool(value) => return Ok(quote!(::plugmatica_sdk::__private::plugmatica_protocol::EntityMigrationValue::Boolean(#value))),
            syn::Lit::Int(value) => value.base10_parse::<i64>().ok(),
            _ => None,
        },
        syn::Expr::Unary(unary) if matches!(&unary.op, syn::UnOp::Neg(_)) => {
            match unary.expr.as_ref() {
                syn::Expr::Lit(lit) => match &lit.lit {
                    syn::Lit::Int(value) => value.base10_parse::<i128>().ok()
                        .and_then(|value| value.checked_neg()).and_then(|value| i64::try_from(value).ok()),
                    _ => None,
                },
                _ => None,
            }
        }
        _ => None,
    };
    let integer = integer.ok_or_else(|| syn::Error::new_spanned(expr, format!("{attribute} value must be a string, boolean or signed 64-bit integer literal")))?;
    Ok(quote!(::plugmatica_sdk::__private::plugmatica_protocol::EntityMigrationValue::Integer(#integer)))
}

fn parse_field_value_policy(
    attr: &syn::Attribute,
    attribute: &str,
    descriptor: proc_macro2::TokenStream,
    policy: &mut Option<proc_macro2::TokenStream>,
) -> syn::Result<()> {
    if policy.is_some() {
        return Err(syn::Error::new_spanned(attr, format!("{attribute} may only be declared once")));
    }
    attr.parse_nested_meta(|meta| {
        if policy.is_some() {
            return Err(meta.error(format!("{attribute} requires exactly one value or from option")));
        }
        let tokens = if meta.path.is_ident("from") {
            let field = meta.value()?.parse::<LitStr>()?.value();
            quote!(#descriptor::Copy { field: #field.to_string() })
        } else if meta.path.is_ident("value") {
            let expr = meta.value()?.parse::<syn::Expr>()?;
            let value = scalar_literal(&expr, attribute)?;
            quote!(#descriptor::Constant { value: #value })
        } else {
            return Err(meta.error(format!("unsupported {attribute} option; use value or from")));
        };
        *policy = Some(tokens);
        Ok(())
    })?;
    if policy.is_none() {
        return Err(syn::Error::new_spanned(attr, format!("{attribute} requires value or from")));
    }
    Ok(())
}

fn expand_plugin_entity(input: DeriveInput) -> syn::Result<proc_macro2::TokenStream> {
    let ident = input.ident;
    let mut options = EntityOptions {
        version: 1,
        ..Default::default()
    };
    parse_entity_options(&input.attrs, &mut options)?;

    let struct_rename_all = serde_rename_all(&input.attrs)?;

    let Data::Struct(data) = input.data else {
        return Err(syn::Error::new_spanned(
            ident,
            "PluginEntity can only be derived for structs",
        ));
    };
    let Fields::Named(fields) = data.fields else {
        return Err(syn::Error::new_spanned(
            ident,
            "PluginEntity requires named fields",
        ));
    };

    let mut parsed_fields = Vec::new();
    for field in fields.named {
        let field_ident = field
            .ident
            .clone()
            .ok_or_else(|| syn::Error::new_spanned(&field, "field name missing"))?;
        let rust_name = field_ident.unraw().to_string();
        let mut serialized_name = serde_field_rename(&field.attrs)?
            .unwrap_or_else(|| apply_serde_rename(&rust_name, struct_rename_all.as_deref()));
        let mut id = false;
        let mut indexed = false;
        let mut sensitive = false;
        let mut secret = false;
        let mut read_capability = None;
        let mut write_capability = None;
        let mut rename_from = None;
        let mut migration = None;
        let mut creation_default = None;
        let mut entity_ref = None;

        for attr in &field.attrs {
            if attr.path().is_ident("plugin_id") {
                id = true;
            }
            if attr.path().is_ident("plugin_index") {
                indexed = true;
            }
            if attr.path().is_ident("plugin_sensitive") {
                sensitive = true;
                if !matches!(&attr.meta, syn::Meta::Path(_)) {
                    attr.parse_nested_meta(|meta| {
                        if meta.path.is_ident("read_capability") {
                            read_capability = Some(meta.value()?.parse::<LitStr>()?.value());
                        } else if meta.path.is_ident("write_capability") {
                            write_capability = Some(meta.value()?.parse::<LitStr>()?.value());
                        } else {
                            return Err(meta.error("unsupported plugin_sensitive option"));
                        }
                        Ok(())
                    })?;
                }
            }
            if attr.path().is_ident("plugin_secret") {
                secret = true;
            }
            if attr.path().is_ident("plugin_migrate") {
                parse_field_value_policy(
                    attr,
                    "plugin_migrate",
                    quote!(::plugmatica_sdk::__private::plugmatica_protocol::EntityFieldMigration),
                    &mut migration,
                )?;
            }
            if attr.path().is_ident("plugin_default") {
                parse_field_value_policy(
                    attr,
                    "plugin_default",
                    quote!(::plugmatica_sdk::__private::plugmatica_protocol::EntityFieldDefault),
                    &mut creation_default,
                )?;
            }
            if attr.path().is_ident("plugin_rename") {
                attr.parse_nested_meta(|meta| {
                    if meta.path.is_ident("from") {
                        if rename_from.is_some() {
                            return Err(meta.error("plugin_rename from may only be declared once"));
                        }
                        rename_from = Some(meta.value()?.parse::<LitStr>()?.value());
                        Ok(())
                    } else {
                        Err(meta.error("unsupported plugin_rename option"))
                    }
                })?;
            }

            if attr.path().is_ident("plugin_field") {
                attr.parse_nested_meta(|meta| {
                    if meta.path.is_ident("name") {
                        let value: LitStr = meta.value()?.parse()?;
                        serialized_name = value.value();
                        Ok(())
                    } else {
                        Err(meta.error("unsupported plugin_field option"))
                    }
                })?;
            }
            if attr.path().is_ident("plugin_entity_ref") {
                let mut plugin = None;
                let mut entity = None;
                attr.parse_nested_meta(|meta| {
                    if meta.path.is_ident("plugin") {
                        plugin = Some(meta.value()?.parse::<LitStr>()?.value());
                        Ok(())
                    } else if meta.path.is_ident("entity") {
                        entity = Some(meta.value()?.parse::<LitStr>()?.value());
                        Ok(())
                    } else {
                        Err(meta.error("unsupported plugin_entity_ref option"))
                    }
                })?;
                entity_ref = Some((
                    plugin.ok_or_else(|| {
                        syn::Error::new_spanned(attr, "plugin_entity_ref requires plugin=\"...\"")
                    })?,
                    entity.ok_or_else(|| {
                        syn::Error::new_spanned(attr, "plugin_entity_ref requires entity=\"...\"")
                    })?,
                ));
            }
        }

        if sensitive && secret {
            return Err(syn::Error::new_spanned(
                &field,
                "field cannot be both #[plugin_sensitive] and #[plugin_secret]",
            ));
        }
        if indexed && (sensitive || secret) {
            return Err(syn::Error::new_spanned(
                &field,
                "sensitive/secret fields cannot be indexed",
            ));
        }
        if id && secret {
            return Err(syn::Error::new_spanned(
                &field,
                "#[plugin_id] field cannot be secret",
            ));
        }
        let semantic_type = type_last_ident(option_inner_type(&field.ty).unwrap_or(&field.ty));
        if semantic_type.as_deref() == Some("EntityRef") && entity_ref.is_none() {
            return Err(syn::Error::new_spanned(
                &field,
                "EntityRef fields require #[plugin_entity_ref(plugin = \"...\", entity = \"...\")]",
            ));
        }
        if entity_ref.is_some() && semantic_type.as_deref() != Some("EntityRef") {
            return Err(syn::Error::new_spanned(
                &field,
                "#[plugin_entity_ref] is only valid on EntityRef or Option<EntityRef> fields",
            ));
        }
        if let Some(original) = rename_from.as_deref() {
            let original = original.trim();
            if original.is_empty() {
                return Err(syn::Error::new_spanned(
                    &field,
                    "#[plugin_rename(from = ...)] cannot be empty",
                ));
            }
            if original == serialized_name {
                return Err(syn::Error::new_spanned(
                            &field,
                            "#[plugin_rename(from = ...)] must name the previous field, not its current name",
                        ));
            }
        }

        parsed_fields.push(FieldOptions {
            serialized_name,
            ty: field.ty,
            id,
            indexed,
            sensitive,
            secret,
            read_capability,
            write_capability,
            rename_from,
            migration,
            creation_default,
            entity_ref,
        });
    }

    let id_count = parsed_fields.iter().filter(|field| field.id).count();
    if id_count != 1 {
        return Err(syn::Error::new(
            Span::call_site(),
            format!("PluginEntity requires exactly one #[plugin_id] field; found {id_count}"),
        ));
    }

    let entity_key = options
        .name
        .unwrap_or_else(|| to_snake_case(&ident.to_string()));
    let version = options.version;
    let scope = match options.scope.as_deref().unwrap_or("context") {
        "context" => quote!(::plugmatica_sdk::__private::plugmatica_protocol::EntityScope::Context),
        "runtime" => quote!(::plugmatica_sdk::__private::plugmatica_protocol::EntityScope::Runtime),
        other => {
            return Err(syn::Error::new(
                Span::call_site(),
                format!("unknown plugin entity scope '{other}'"),
            ))
        }
    };

    let access = access_tokens(
        options.visibility.as_deref().unwrap_or("public"),
        options.capability.as_deref(),
        options.required_scope.as_deref(),
    )?;

    let descriptor_fields = parsed_fields.iter().map(|field| {
        let name = &field.serialized_name;
        let rename_from = field
            .rename_from
            .as_ref()
            .map(|value| quote!(Some(#value.to_string())))
            .unwrap_or_else(|| quote!(None));
        let migration = field.migration.as_ref().map(|tokens| quote!(Some(#tokens))).unwrap_or_else(|| quote!(None));
        let creation_default = field.creation_default.as_ref().map(|tokens| quote!(Some(#tokens))).unwrap_or_else(|| quote!(None));
        let nullable = is_option(&field.ty);
        let id = field.id;
        let indexed = field.indexed;
        let sensitivity = if field.secret {
            quote!(::plugmatica_sdk::__private::plugmatica_protocol::FieldSensitivity::Secret)
        } else if field.sensitive {
            quote!(::plugmatica_sdk::__private::plugmatica_protocol::FieldSensitivity::Sensitive)
        } else {
            quote!(::plugmatica_sdk::__private::plugmatica_protocol::FieldSensitivity::Normal)
        };
        let read_capability = field
            .read_capability
            .as_ref()
            .map(|value| quote!(Some(#value.to_string())))
            .unwrap_or_else(|| quote!(None));
        let write_capability = field
            .write_capability
            .as_ref()
            .map(|value| quote!(Some(#value.to_string())))
            .unwrap_or_else(|| quote!(None));
        let kind = if id {
            quote!(::plugmatica_sdk::__private::plugmatica_protocol::EntityFieldKind::Id)
        } else {
            field_kind_tokens(&field.ty)
        };
        let entity_ref = field
            .entity_ref
            .as_ref()
            .map(|(plugin, entity)| quote!(Some(::plugmatica_sdk::__private::plugmatica_protocol::EntityRefTarget::new(#plugin, #entity))))
            .unwrap_or_else(|| quote!(None));
        quote! {
            ::plugmatica_sdk::__private::plugmatica_protocol::EntityFieldDescriptor {
                name: #name.to_string(),
                rename_from: #rename_from,
                migration: #migration,
                creation_default: #creation_default,
                kind: #kind,
                entity_ref: #entity_ref,
                nullable: #nullable,
                id: #id,
                indexed: #indexed,
                access: ::plugmatica_sdk::__private::plugmatica_protocol::EntityFieldAccess {
                    sensitivity: #sensitivity,
                    read_capability: #read_capability,
                    write_capability: #write_capability,
                },
            }
        }
    });
    let removed_fields = options.removed_fields.iter().map(|name| {
        quote! {
            ::plugmatica_sdk::__private::plugmatica_protocol::EntityRemovedFieldDescriptor {
                name: #name.to_string(),
            }
        }
    });

    let secret_names = parsed_fields
        .iter()
        .filter(|field| field.secret)
        .map(|field| &field.serialized_name);
    let secret_names_merge = parsed_fields
        .iter()
        .filter(|field| field.secret)
        .map(|field| &field.serialized_name);

    Ok(quote! {
        impl ::plugmatica_sdk::PluginEntity for #ident {
            fn descriptor() -> ::plugmatica_sdk::__private::plugmatica_protocol::EntityDescriptor {
                ::plugmatica_sdk::__private::plugmatica_protocol::EntityDescriptor {
                    key: #entity_key.to_string(),
                    schema_version: #version,
                    scope: #scope,
                    access: #access,
                    fields: vec![#(#descriptor_fields),*],
                    removed_fields: vec![#(#removed_fields),*],
                    operation_access: ::std::collections::BTreeMap::new(),
                    activity: None,
                    relationships: None,
                }
            }

            fn split_for_storage(
                &self,
            ) -> ::plugmatica_sdk::Result<(
                ::plugmatica_sdk::__private::serde_json::Value,
                ::std::collections::BTreeMap<String, ::plugmatica_sdk::__private::serde_json::Value>,
            )> {
                let mut value = ::plugmatica_sdk::__private::serde_json::to_value(self)
                    .map_err(|error| ::plugmatica_sdk::Error::bad_request("invalid_entity", error.to_string()))?;
                let object = value.as_object_mut().ok_or_else(||
                    ::plugmatica_sdk::Error::bad_request("invalid_entity", "PluginEntity must serialize as a JSON object")
                )?;
                let mut secrets = ::std::collections::BTreeMap::new();
                #(
                    if let Some(secret) = object.remove(#secret_names) {
                        // Preserve explicit nulls. The host interprets null on an
                        // optional secret field as a delete request during update.
                        // This keeps secret deletion typed and prevents secrets
                        // leaking into ordinary entity JSON.
                        secrets.insert(#secret_names.to_string(), secret);
                    }
                )*
                Ok((value, secrets))
            }

            fn merge_from_storage(
                mut data: ::plugmatica_sdk::__private::serde_json::Value,
                secrets: ::std::collections::BTreeMap<String, ::plugmatica_sdk::__private::serde_json::Value>,
            ) -> ::plugmatica_sdk::Result<Self> {
                let object = data.as_object_mut().ok_or_else(||
                    ::plugmatica_sdk::Error::internal("Stored PluginEntity is not a JSON object")
                )?;
                #(
                    if let Some(secret) = secrets.get(#secret_names_merge) {
                        object.insert(#secret_names_merge.to_string(), secret.clone());
                    }
                )*
                ::plugmatica_sdk::__private::serde_json::from_value(data)
                    .map_err(|error| ::plugmatica_sdk::Error::internal(format!("Unable to decode stored PluginEntity: {error}")))
            }
        }
    })
}

fn parse_entity_options(attrs: &[Attribute], options: &mut EntityOptions) -> syn::Result<()> {
    for attr in attrs {
        if !attr.path().is_ident("plugin_entity") {
            continue;
        }
        attr.parse_nested_meta(|meta| {
            if meta.path.is_ident("name") {
                options.name = Some(meta.value()?.parse::<LitStr>()?.value());
            } else if meta.path.is_ident("version") {
                let lit: syn::LitInt = meta.value()?.parse()?;
                options.version = lit.base10_parse()?;
            } else if meta.path.is_ident("visibility") {
                options.visibility = Some(meta.value()?.parse::<LitStr>()?.value());
            } else if meta.path.is_ident("capability") {
                options.capability = Some(meta.value()?.parse::<LitStr>()?.value());
            } else if meta.path.is_ident("required_scope") {
                options.required_scope = Some(meta.value()?.parse::<LitStr>()?.value());
            } else if meta.path.is_ident("scope") {
                options.scope = Some(meta.value()?.parse::<LitStr>()?.value());
            } else if meta.path.is_ident("removed_field") {
                let value = if meta.input.peek(syn::Token![=]) {
                    meta.value()?.parse::<LitStr>()?.value()
                } else {
                    let content;
                    syn::parenthesized!(content in meta.input);
                    let value = content.parse::<LitStr>()?.value();
                    if !content.is_empty() {
                        return Err(meta.error("removed_field accepts exactly one string"));
                    }
                    value
                };
                if value.trim().is_empty() {
                    return Err(meta.error("removed_field cannot be empty"));
                }
                options.removed_fields.push(value);
            } else {
                return Err(meta.error("unsupported plugin_entity option"));
            }
            Ok(())
        })?;
    }
    Ok(())
}

fn access_tokens(
    visibility: &str,
    capability: Option<&str>,
    required_scope: Option<&str>,
) -> syn::Result<proc_macro2::TokenStream> {
    let visibility_tokens = match visibility {
        "public" => {
            quote!(::plugmatica_sdk::__private::plugmatica_protocol::ExtensionVisibility::Public)
        }
        "protected" => {
            quote!(::plugmatica_sdk::__private::plugmatica_protocol::ExtensionVisibility::Protected)
        }
        "internal" => {
            quote!(::plugmatica_sdk::__private::plugmatica_protocol::ExtensionVisibility::Internal)
        }
        other => {
            return Err(syn::Error::new(
                Span::call_site(),
                format!("unknown visibility '{other}'"),
            ))
        }
    };
    let capability = capability.map(str::trim).filter(|value| !value.is_empty());
    if visibility == "protected" && capability.is_none() {
        return Err(syn::Error::new(
            Span::call_site(),
            "protected PluginEntity requires capability=\"...\"",
        ));
    }
    if visibility != "protected" && capability.is_some() {
        return Err(syn::Error::new(
            Span::call_site(),
            "PluginEntity capability is only valid when visibility=\"protected\"",
        ));
    }
    if required_scope.is_some_and(|value| value.trim().is_empty()) {
        return Err(syn::Error::new(
            Span::call_site(),
            "PluginEntity required_scope cannot be empty",
        ));
    }
    let required_scope = required_scope.map(str::trim);
    let capability = capability
        .map(|value| quote!(Some(#value.to_string())))
        .unwrap_or_else(|| quote!(None));
    let required_scope = required_scope
        .map(|value| quote!(Some(#value.to_string())))
        .unwrap_or_else(|| quote!(None));
    Ok(quote! {
        ::plugmatica_sdk::__private::plugmatica_protocol::AccessPolicy {
            visibility: #visibility_tokens,
            capability: #capability,
            required_scope: #required_scope,
        }
    })
}

fn serde_rename_all(attrs: &[Attribute]) -> syn::Result<Option<String>> {
    let mut result = None;
    for attr in attrs {
        if !attr.path().is_ident("serde") {
            continue;
        }
        attr.parse_nested_meta(|meta| {
            if meta.path.is_ident("rename_all") {
                result = Some(meta.value()?.parse::<LitStr>()?.value());
            }
            Ok(())
        })?;
    }
    Ok(result)
}

fn serde_field_rename(attrs: &[Attribute]) -> syn::Result<Option<String>> {
    let mut result = None;
    for attr in attrs {
        if !attr.path().is_ident("serde") {
            continue;
        }
        attr.parse_nested_meta(|meta| {
            if meta.path.is_ident("rename") {
                result = Some(meta.value()?.parse::<LitStr>()?.value());
            }
            Ok(())
        })?;
    }
    Ok(result)
}

fn apply_serde_rename(value: &str, rename_all: Option<&str>) -> String {
    match rename_all {
        Some("camelCase") => to_camel_case(value),
        Some("snake_case") | None => value.to_string(),
        _ => value.to_string(),
    }
}

fn is_option(ty: &Type) -> bool {
    type_last_ident(ty).as_deref() == Some("Option")
}

fn field_kind_tokens(ty: &Type) -> proc_macro2::TokenStream {
    let rendered = ty.to_token_stream().to_string();
    let ident = type_last_ident(ty).unwrap_or_default();
    let kind = match ident.as_str() {
        "BlobRef" => "BlobRef",
        "EntityRef" => "EntityRef",
        "String" | "str" => "String",
        "bool" => "Boolean",
        "i8" | "i16" | "i32" | "i64" | "i128" | "u8" | "u16" | "u32" | "u64" | "u128" | "isize"
        | "usize" => "Integer",
        "f32" | "f64" | "Decimal" => "Number",
        "Date" | "NaiveDate" => "Date",
        "DateTime" | "NaiveDateTime" => "DateTime",
        "Value" | "Vec" | "HashMap" | "BTreeMap" => "Json",
        "Option" => return field_kind_tokens(option_inner_type(ty).unwrap_or(ty)),
        _ if rendered.contains("Uuid") => "Id",
        _ => "Json",
    };
    let ident = syn::Ident::new(kind, Span::call_site());
    quote!(::plugmatica_sdk::__private::plugmatica_protocol::EntityFieldKind::#ident)
}

fn type_last_ident(ty: &Type) -> Option<String> {
    let Type::Path(path) = ty else {
        return None;
    };
    path.path
        .segments
        .last()
        .map(|segment| segment.ident.to_string())
}

fn option_inner_type(ty: &Type) -> Option<&Type> {
    let Type::Path(path) = ty else {
        return None;
    };
    let segment = path.path.segments.last()?;
    if segment.ident != "Option" {
        return None;
    }
    let syn::PathArguments::AngleBracketed(args) = &segment.arguments else {
        return None;
    };
    args.args.iter().find_map(|arg| match arg {
        syn::GenericArgument::Type(ty) => Some(ty),
        _ => None,
    })
}

fn to_camel_case(value: &str) -> String {
    let mut output = String::new();
    let mut upper = false;
    for ch in value.chars() {
        if ch == '_' || ch == '-' {
            upper = true;
        } else if upper {
            output.extend(ch.to_uppercase());
            upper = false;
        } else {
            output.push(ch);
        }
    }
    output
}

fn to_snake_case(value: &str) -> String {
    let mut output = String::new();
    for (index, ch) in value.chars().enumerate() {
        if ch.is_ascii_uppercase() {
            if index > 0 {
                output.push('_');
            }
            output.push(ch.to_ascii_lowercase());
        } else {
            output.push(ch);
        }
    }
    output
}
