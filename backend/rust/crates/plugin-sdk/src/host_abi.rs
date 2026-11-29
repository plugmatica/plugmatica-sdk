use crate::{Error, Result};
use plugmatica_protocol::{
    HostCallRequest, HostCallResponse, PluginInvocationError, MAX_BLOB_STREAM_CHUNK_BYTES,
};

#[cfg(target_arch = "wasm32")]
const MAX_HOST_REQUEST_BYTES: usize = 8 * 1024 * 1024;
#[cfg(target_arch = "wasm32")]
const MAX_HOST_RESPONSE_BYTES: usize = 8 * 1024 * 1024;

pub(crate) fn host_call(request: HostCallRequest) -> Result<HostCallResponse> {
    #[cfg(target_arch = "wasm32")]
    {
        host_call_wasm(request)
    }

    #[cfg(not(target_arch = "wasm32"))]
    {
        finish_host_response(crate::test_host::dispatch(request))
    }
}

pub(crate) fn blob_writer_write(handle: u32, bytes: &[u8]) -> Result<usize> {
    if bytes.is_empty() {
        return Ok(0);
    }
    if handle == 0 || bytes.len() > MAX_BLOB_STREAM_CHUNK_BYTES as usize {
        return Err(Error::bad_request(
            "invalid_blob_stream_write",
            "Blob writer handle or chunk size is invalid",
        ));
    }

    #[cfg(target_arch = "wasm32")]
    let written =
        unsafe { blob_writer_write_v1(handle as i32, bytes.as_ptr() as i32, bytes.len() as i32) };

    #[cfg(not(target_arch = "wasm32"))]
    let written = crate::test_host::blob_writer_write(handle, bytes)? as i32;

    if written < 0 {
        Err(Error::internal("Host rejected blob stream write"))
    } else if written as usize != bytes.len() {
        Err(Error::internal(
            "Host returned an incomplete blob stream write",
        ))
    } else {
        Ok(written as usize)
    }
}

pub(crate) fn blob_reader_read(handle: u32, buffer: &mut [u8]) -> Result<usize> {
    if buffer.is_empty() {
        return Ok(0);
    }
    if handle == 0 || buffer.len() > MAX_BLOB_STREAM_CHUNK_BYTES as usize {
        return Err(Error::bad_request(
            "invalid_blob_stream_read",
            "Blob reader handle or buffer size is invalid",
        ));
    }

    #[cfg(target_arch = "wasm32")]
    let read = unsafe {
        blob_reader_read_v1(
            handle as i32,
            buffer.as_mut_ptr() as i32,
            buffer.len() as i32,
        )
    };

    #[cfg(not(target_arch = "wasm32"))]
    let read = crate::test_host::blob_reader_read(handle, buffer)? as i32;

    if read < 0 {
        Err(Error::internal("Host rejected blob stream read"))
    } else if read as usize > buffer.len() {
        Err(Error::internal("Host exceeded the blob reader buffer"))
    } else {
        Ok(read as usize)
    }
}

#[cfg(target_arch = "wasm32")]
fn host_call_wasm(request: HostCallRequest) -> Result<HostCallResponse> {
    let request_bytes = serde_json::to_vec(&request)
        .map_err(|error| Error::internal(format!("Unable to encode host call: {error}")))?;

    if request_bytes.is_empty() || request_bytes.len() > MAX_HOST_REQUEST_BYTES {
        return Err(Error::internal("Host call request exceeds protocol limit"));
    }

    let packed =
        unsafe { host_call_start_v1(request_bytes.as_ptr() as i32, request_bytes.len() as i32) };

    if packed <= 0 {
        return Err(Error::internal("Host rejected plugin host call"));
    }

    let handle = (packed >> 32) as i32;
    let len = (packed as u64 & 0xffff_ffff) as usize;

    if handle <= 0 || len == 0 || len > MAX_HOST_RESPONSE_BYTES {
        if handle > 0 {
            unsafe { host_call_drop_v1(handle) };
        }
        return Err(Error::internal(
            "Host returned invalid host-call response metadata",
        ));
    }

    let mut response_bytes = vec![0u8; len];
    let written =
        unsafe { host_call_read_v1(handle, response_bytes.as_mut_ptr() as i32, len as i32) };
    unsafe { host_call_drop_v1(handle) };

    if written != len as i32 {
        return Err(Error::internal(
            "Host returned incomplete host-call response",
        ));
    }

    let response: HostCallResponse = serde_json::from_slice(&response_bytes)
        .map_err(|error| Error::internal(format!("Unable to decode host response: {error}")))?;
    finish_host_response(response)
}

fn finish_host_response(response: HostCallResponse) -> Result<HostCallResponse> {
    if response.ok {
        Ok(response)
    } else {
        Err(Error::host(response.error.unwrap_or(
            PluginInvocationError {
                code: "host_call_failed".to_string(),
                message: "Host call failed without structured error".to_string(),
                status: Some(500),
                details: None,
            },
        )))
    }
}

#[cfg(target_arch = "wasm32")]
#[link(wasm_import_module = "plugmatica")]
extern "C" {
    fn host_call_start_v1(request_ptr: i32, request_len: i32) -> i64;
    fn host_call_read_v1(handle: i32, response_ptr: i32, response_capacity: i32) -> i32;
    fn host_call_drop_v1(handle: i32);
    fn blob_writer_write_v1(handle: i32, bytes_ptr: i32, bytes_len: i32) -> i32;
    fn blob_reader_read_v1(handle: i32, bytes_ptr: i32, bytes_capacity: i32) -> i32;
}

#[cfg(not(target_arch = "wasm32"))]
/// Native host adapter used by tests and non-WASM SDK execution.
pub mod native {
    use plugmatica_protocol::{HostCallRequest, HostCallResponse, PluginInvocationError};
    use std::{cell::RefCell, sync::Arc};

    /// Contract implemented by native host integrations.
    pub trait NativeHost: Send + Sync + 'static {
        /// Host call.
        fn host_call(&self, request: HostCallRequest) -> HostCallResponse;

        /// Blob writer write.
        fn blob_writer_write(
            &self,
            handle: u32,
            bytes: &[u8],
        ) -> std::result::Result<usize, PluginInvocationError>;

        /// Blob reader read.
        fn blob_reader_read(
            &self,
            handle: u32,
            buffer: &mut [u8],
        ) -> std::result::Result<usize, PluginInvocationError>;
    }

    impl<F> NativeHost for F
    where
        F: Fn(HostCallRequest) -> HostCallResponse + Send + Sync + 'static,
    {
        fn host_call(&self, request: HostCallRequest) -> HostCallResponse {
            self(request)
        }

        fn blob_writer_write(
            &self,
            _handle: u32,
            _bytes: &[u8],
        ) -> std::result::Result<usize, PluginInvocationError> {
            Err(binary_not_supported())
        }

        fn blob_reader_read(
            &self,
            _handle: u32,
            _buffer: &mut [u8],
        ) -> std::result::Result<usize, PluginInvocationError> {
            Err(binary_not_supported())
        }
    }

    fn binary_not_supported() -> PluginInvocationError {
        PluginInvocationError {
            code: "native_blob_stream_not_supported".to_string(),
            message: "This native host implements JSON calls but not blob streams".to_string(),
            status: Some(501),
            details: None,
        }
    }

    thread_local! {
        static SLOT: RefCell<Option<Arc<dyn NativeHost>>> = const { RefCell::new(None) };
    }

    /// Public SDK type for native host guard.
    pub struct NativeHostGuard {
        previous: Option<Arc<dyn NativeHost>>,
    }

    impl Drop for NativeHostGuard {
        fn drop(&mut self) {
            SLOT.with(|slot| {
                *slot.borrow_mut() = self.previous.take();
            });
        }
    }

    /// Installs a native host implementation for the lifetime of the returned guard.
    pub fn install<H>(host: H) -> NativeHostGuard
    where
        H: NativeHost,
    {
        let previous = SLOT.with(|slot| slot.borrow_mut().replace(Arc::new(host)));
        NativeHostGuard { previous }
    }

    /// Clears the currently installed native host adapter.
    pub fn clear() {
        SLOT.with(|slot| {
            *slot.borrow_mut() = None;
        });
    }

    /// Dispatches one host-call request to the installed native host.
    pub fn dispatch(request: HostCallRequest) -> HostCallResponse {
        match installed() {
            Ok(host) => host.host_call(request),
            Err(error) => HostCallResponse::failure(error),
        }
    }

    /// Blob writer write.
    pub fn blob_writer_write(
        handle: u32,
        bytes: &[u8],
    ) -> std::result::Result<usize, PluginInvocationError> {
        installed()?.blob_writer_write(handle, bytes)
    }

    /// Blob reader read.
    pub fn blob_reader_read(
        handle: u32,
        buffer: &mut [u8],
    ) -> std::result::Result<usize, PluginInvocationError> {
        installed()?.blob_reader_read(handle, buffer)
    }

    fn installed() -> std::result::Result<Arc<dyn NativeHost>, PluginInvocationError> {
        SLOT.with(|slot| slot.borrow().clone())
            .ok_or_else(|| PluginInvocationError {
                code: "native_host_not_installed".to_string(),
                message: "Native plugin test host is not installed".to_string(),
                status: Some(500),
                details: None,
            })
    }
}
