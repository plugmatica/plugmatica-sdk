use crate::{Error, Result};
use plugmatica_protocol::{
    BlobCommitRequest, BlobCreateRequest, BlobDeleteRequest, BlobMetadata, BlobReaderDropRequest,
    BlobReaderHandle, BlobReaderOpenRequest, BlobRef, BlobStatRequest, BlobTransferGrant,
    BlobTransferGrantRequest, BlobTransferOperation, BlobWriterDropRequest,
    BlobWriterFinishRequest, BlobWriterHandle, BlobWriterOpenRequest, HostCallRequest,
};

#[derive(Clone)]
/// Client for invoking blob host services.
pub struct BlobClient {
    pub(crate) _context: crate::PluginContext,
}

impl BlobClient {
    /// Creates durable metadata for a pending blob. Content must subsequently
    /// be written through a `BlobWriter`; bytes never use the JSON host call.
    pub fn create(&self, request: BlobCreateRequest) -> Result<BlobMetadata> {
        decode_metadata(crate::host_abi::host_call(HostCallRequest::BlobCreate {
            request,
        })?)
    }

    /// Creates short-lived managed content using the separately granted
    /// `temporary` storage scope and native temporary-storage provider.
    pub fn create_temporary(&self, mut request: BlobCreateRequest) -> Result<BlobMetadata> {
        request.storage_class = plugmatica_protocol::BlobStorageClass::Temporary;
        self.create(request)
    }

    /// Returns metadata only when the blob belongs to this plugin and the
    /// current execution scope.
    pub fn stat(&self, blob: BlobRef) -> Result<BlobMetadata> {
        decode_metadata(crate::host_abi::host_call(HostCallRequest::BlobStat {
            request: BlobStatRequest { blob },
        })?)
    }

    /// Commits a pending blob after its complete content has been written.
    pub fn commit(&self, request: BlobCommitRequest) -> Result<BlobMetadata> {
        decode_metadata(crate::host_abi::host_call(HostCallRequest::BlobCommit {
            request,
        })?)
    }

    /// Logically deletes a blob. Physical cleanup remains host-owned.
    pub fn delete(&self, request: BlobDeleteRequest) -> Result<BlobMetadata> {
        decode_metadata(crate::host_abi::host_call(HostCallRequest::BlobDelete {
            request,
        })?)
    }

    /// Creates pending metadata and immediately opens its invocation-scoped
    /// binary writer. If opening fails, the pending metadata is best-effort
    /// deleted before the original error is returned.
    pub fn create_writer(&self, request: BlobCreateRequest) -> Result<(BlobMetadata, BlobWriter)> {
        let metadata = self.create(request)?;
        match self.open_writer(metadata.blob.clone(), metadata.revision) {
            Ok(writer) => Ok((metadata, writer)),
            Err(error) => {
                let _ = self.delete(BlobDeleteRequest {
                    blob: metadata.blob,
                    expected_revision: metadata.revision,
                });
                Err(error)
            }
        }
    }

    /// Opens a pending blob for bounded binary writes. Only one successful
    /// finalization can win the blob revision; competing writers are isolated
    /// by host-owned storage keys.
    pub fn open_writer(&self, blob: BlobRef, expected_revision: i64) -> Result<BlobWriter> {
        let response = crate::host_abi::host_call(HostCallRequest::BlobWriterOpen {
            request: BlobWriterOpenRequest {
                blob,
                expected_revision,
            },
        })?;
        let handle: BlobWriterHandle = decode_value(response, "blob writer handle")?;
        if handle.handle == 0 || handle.max_chunk_bytes == 0 || handle.max_blob_bytes == 0 {
            return Err(Error::internal(
                "Host returned an invalid blob writer handle",
            ));
        }
        Ok(BlobWriter {
            handle,
            written_bytes: 0,
            closed: false,
        })
    }

    /// Opens committed content for bounded sequential reads.
    pub fn open_reader(&self, blob: BlobRef) -> Result<BlobReader> {
        let response = crate::host_abi::host_call(HostCallRequest::BlobReaderOpen {
            request: BlobReaderOpenRequest { blob },
        })?;
        let handle: BlobReaderHandle = decode_value(response, "blob reader handle")?;
        if handle.handle == 0 || handle.max_chunk_bytes == 0 {
            return Err(Error::internal(
                "Host returned an invalid blob reader handle",
            ));
        }
        Ok(BlobReader {
            handle,
            read_bytes: 0,
            closed: false,
        })
    }

    /// Creates a single-use browser upload route bound to the current actor.
    pub fn create_upload_grant(
        &self,
        blob: BlobRef,
        expected_revision: i64,
        expires_in_seconds: Option<u64>,
    ) -> Result<BlobTransferGrant> {
        self.create_transfer_grant(BlobTransferGrantRequest {
            blob,
            expected_revision,
            operation: BlobTransferOperation::Upload,
            expires_in_seconds,
        })
    }

    /// Creates a browser download route bound to the current actor. The route
    /// may be retried by that actor until its short expiry.
    pub fn create_download_grant(
        &self,
        blob: BlobRef,
        expected_revision: i64,
        expires_in_seconds: Option<u64>,
    ) -> Result<BlobTransferGrant> {
        self.create_transfer_grant(BlobTransferGrantRequest {
            blob,
            expected_revision,
            operation: BlobTransferOperation::Download,
            expires_in_seconds,
        })
    }

    fn create_transfer_grant(
        &self,
        request: BlobTransferGrantRequest,
    ) -> Result<BlobTransferGrant> {
        decode_value(
            crate::host_abi::host_call(HostCallRequest::BlobTransferGrantCreate { request })?,
            "blob transfer grant",
        )
    }
}

/// Public SDK type for blob writer.
pub struct BlobWriter {
    handle: BlobWriterHandle,
    written_bytes: u64,
    closed: bool,
}

impl BlobWriter {
    /// Returns the blob reference associated with this writer.
    pub fn blob(&self) -> &BlobRef {
        &self.handle.blob
    }

    /// Written bytes.
    pub fn written_bytes(&self) -> u64 {
        self.written_bytes
    }

    /// Max chunk bytes.
    pub fn max_chunk_bytes(&self) -> u32 {
        self.handle.max_chunk_bytes
    }

    /// Writes exactly one bounded chunk.
    pub fn write(&mut self, bytes: &[u8]) -> Result<usize> {
        self.ensure_open()?;
        if bytes.len() > self.handle.max_chunk_bytes as usize {
            return Err(Error::bad_request(
                "blob_stream_chunk_too_large",
                format!(
                    "Blob writer chunk exceeds {} bytes",
                    self.handle.max_chunk_bytes
                ),
            ));
        }
        let next = self
            .written_bytes
            .checked_add(bytes.len() as u64)
            .ok_or_else(|| Error::bad_request("blob_stream_size_overflow", "Blob size overflow"))?;
        if next > self.handle.max_blob_bytes {
            return Err(Error::bad_request(
                "blob_stream_size_exceeded",
                "Blob content exceeds the host size limit",
            ));
        }
        let written = crate::host_abi::blob_writer_write(self.handle.handle, bytes)?;
        self.written_bytes = next;
        Ok(written)
    }

    /// Writes a caller-owned buffer in host-bounded chunks without copying it
    /// into JSON or allocating the entire blob again.
    pub fn write_all(&mut self, mut bytes: &[u8]) -> Result<()> {
        while !bytes.is_empty() {
            let chunk_len = bytes.len().min(self.handle.max_chunk_bytes as usize);
            let written = self.write(&bytes[..chunk_len])?;
            if written == 0 {
                return Err(Error::internal("Blob writer made no progress"));
            }
            bytes = &bytes[written..];
        }
        Ok(())
    }

    /// Uploads the staged content through the platform storage provider and
    /// completes durable metadata. The returned revision is used by `commit`.
    pub fn finish(mut self) -> Result<BlobMetadata> {
        self.ensure_open()?;
        self.closed = true;
        decode_metadata(crate::host_abi::host_call(
            HostCallRequest::BlobWriterFinish {
                request: BlobWriterFinishRequest {
                    handle: self.handle.handle,
                },
            },
        )?)
    }

    /// Explicitly abandons staged bytes. Dropping an unfinished writer performs
    /// the same best-effort cleanup.
    pub fn abort(mut self) -> Result<()> {
        self.ensure_open()?;
        self.closed = true;
        crate::host_abi::host_call(HostCallRequest::BlobWriterDrop {
            request: BlobWriterDropRequest {
                handle: self.handle.handle,
            },
        })?;
        Ok(())
    }

    fn ensure_open(&self) -> Result<()> {
        if self.closed {
            Err(Error::conflict(
                "blob_writer_closed",
                "Blob writer is already closed",
            ))
        } else {
            Ok(())
        }
    }
}

impl Drop for BlobWriter {
    fn drop(&mut self) {
        if !self.closed {
            self.closed = true;
            let _ = crate::host_abi::host_call(HostCallRequest::BlobWriterDrop {
                request: BlobWriterDropRequest {
                    handle: self.handle.handle,
                },
            });
        }
    }
}

/// Public SDK type for blob reader.
pub struct BlobReader {
    handle: BlobReaderHandle,
    read_bytes: u64,
    closed: bool,
}

impl BlobReader {
    /// Returns the blob reference associated with this reader.
    pub fn blob(&self) -> &BlobRef {
        &self.handle.blob
    }

    /// Size bytes.
    pub fn size_bytes(&self) -> u64 {
        self.handle.size_bytes
    }

    /// Read bytes.
    pub fn read_bytes(&self) -> u64 {
        self.read_bytes
    }

    /// Reads at most one host-bounded chunk. A return value of zero means EOF.
    pub fn read(&mut self, buffer: &mut [u8]) -> Result<usize> {
        self.ensure_open()?;
        if buffer.is_empty() {
            return Ok(0);
        }
        let capacity = buffer.len().min(self.handle.max_chunk_bytes as usize);
        let read = crate::host_abi::blob_reader_read(self.handle.handle, &mut buffer[..capacity])?;
        self.read_bytes = self
            .read_bytes
            .checked_add(read as u64)
            .ok_or_else(|| Error::internal("Blob reader byte count overflow"))?;
        if self.read_bytes > self.handle.size_bytes {
            return Err(Error::internal(
                "Host returned blob bytes above declared size",
            ));
        }
        Ok(read)
    }

    /// Closes the reader and releases its host-side stream handle.
    pub fn close(mut self) -> Result<()> {
        self.ensure_open()?;
        self.closed = true;
        crate::host_abi::host_call(HostCallRequest::BlobReaderDrop {
            request: BlobReaderDropRequest {
                handle: self.handle.handle,
            },
        })?;
        Ok(())
    }

    fn ensure_open(&self) -> Result<()> {
        if self.closed {
            Err(Error::conflict(
                "blob_reader_closed",
                "Blob reader is already closed",
            ))
        } else {
            Ok(())
        }
    }
}

impl Drop for BlobReader {
    fn drop(&mut self) {
        if !self.closed {
            self.closed = true;
            let _ = crate::host_abi::host_call(HostCallRequest::BlobReaderDrop {
                request: BlobReaderDropRequest {
                    handle: self.handle.handle,
                },
            });
        }
    }
}

fn decode_metadata(response: plugmatica_protocol::HostCallResponse) -> Result<BlobMetadata> {
    decode_value(response, "blob metadata")
}

fn decode_value<T: serde::de::DeserializeOwned>(
    response: plugmatica_protocol::HostCallResponse,
    label: &str,
) -> Result<T> {
    serde_json::from_value(response.value.unwrap_or(serde_json::Value::Null))
        .map_err(|error| Error::internal(format!("Host returned invalid {label}: {error}")))
}
