#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn dispatch(
    request: plugmatica_protocol::HostCallRequest,
) -> plugmatica_protocol::HostCallResponse {
    crate::host_abi::native::dispatch(request)
}

#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn blob_writer_write(handle: u32, bytes: &[u8]) -> crate::Result<usize> {
    crate::host_abi::native::blob_writer_write(handle, bytes).map_err(crate::Error::host)
}

#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn blob_reader_read(handle: u32, buffer: &mut [u8]) -> crate::Result<usize> {
    crate::host_abi::native::blob_reader_read(handle, buffer).map_err(crate::Error::host)
}
