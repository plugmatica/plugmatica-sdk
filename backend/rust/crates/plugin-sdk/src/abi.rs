use crate::PluginRegistry;
use plugmatica_protocol::{
    GuestInvocationRequest, GuestInvocationResponse, PluginBackendDescriptor,
};
use std::alloc::{alloc as raw_alloc, dealloc as raw_dealloc, Layout};

const MAX_ABI_REQUEST_BYTES: usize = 8 * 1024 * 1024;
const MAX_ABI_RESPONSE_BYTES: usize = 8 * 1024 * 1024;

/// Allocates guest memory for an inbound ABI payload.
pub fn alloc(len: i32) -> i32 {
    if len <= 0 {
        return 0;
    }

    let Ok(layout) = Layout::array::<u8>(len as usize) else {
        return 0;
    };

    let ptr = unsafe { raw_alloc(layout) };
    if ptr.is_null() {
        0
    } else {
        ptr as i32
    }
}

/// Releases guest memory previously allocated for an ABI payload.
pub fn dealloc(ptr: i32, len: i32) {
    if ptr <= 0 || len <= 0 {
        return;
    }

    let Ok(layout) = Layout::array::<u8>(len as usize) else {
        return;
    };

    unsafe { raw_dealloc(ptr as *mut u8, layout) };
}

/// Handle invocation.
pub fn handle_invocation(factory: fn(&mut PluginRegistry), ptr: i32, len: i32) -> i64 {
    let response = match read_json::<GuestInvocationRequest>(ptr, len) {
        Ok(request) => build_registry(factory).handle(request),
        Err(code) => GuestInvocationResponse::failure(plugmatica_protocol::PluginInvocationError {
            code: code.to_string(),
            message: "Guest invocation request could not be decoded".to_string(),
            status: Some(400),
            details: None,
        }),
    };
    write_json(&response).unwrap_or(0)
}

/// Builds and serializes the backend descriptor exposed through the guest ABI.
pub fn describe(factory: fn(&mut PluginRegistry)) -> i64 {
    let descriptor: PluginBackendDescriptor = build_registry(factory).descriptor();
    write_json(&descriptor).unwrap_or(0)
}

fn build_registry(factory: fn(&mut PluginRegistry)) -> PluginRegistry {
    let mut registry = PluginRegistry::new();
    factory(&mut registry);
    registry
}

fn read_json<T: serde::de::DeserializeOwned>(ptr: i32, len: i32) -> Result<T, &'static str> {
    if ptr <= 0 || len <= 0 {
        return Err("invalid_request_memory");
    }
    let len = len as usize;
    if len > MAX_ABI_REQUEST_BYTES {
        return Err("request_too_large");
    }
    let bytes = unsafe { std::slice::from_raw_parts(ptr as *const u8, len) };
    serde_json::from_slice(bytes).map_err(|_| "invalid_request_json")
}

fn write_json<T: serde::Serialize>(value: &T) -> Option<i64> {
    let bytes = serde_json::to_vec(value).ok()?;
    if bytes.is_empty() || bytes.len() > MAX_ABI_RESPONSE_BYTES || bytes.len() > i32::MAX as usize {
        return None;
    }
    let out_ptr = alloc(bytes.len() as i32);
    if out_ptr <= 0 {
        return None;
    }
    unsafe {
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), out_ptr as *mut u8, bytes.len());
    }
    Some(pack_ptr_len(out_ptr, bytes.len() as i32))
}

fn pack_ptr_len(ptr: i32, len: i32) -> i64 {
    ((ptr as i64) << 32) | ((len as u32) as i64)
}
