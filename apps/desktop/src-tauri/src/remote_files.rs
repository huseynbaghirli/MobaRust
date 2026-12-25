//! One way to reach files on a server, over SFTP or FTP.

use std::pin::Pin;
use std::sync::Arc;
use std::task::{Context, Poll};
use std::time::Duration;

use mobarust_ftp::{FtpEntry, FtpError, FtpFiles, FtpKind, FtpServer};
use mobarust_ssh::{
    MAX_REMOTE_EDITOR_BYTES, RemoteEntry, RemoteTextDocument, RemoteTextEncoding, SftpConnection,
    SshConnection, SshError, decode_remote_text, encode_remote_text, text_revision,
};
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::sync::oneshot;

use super::remote_child_path;

/// What a session is connected to.
#[derive(Clone)]
pub(crate) enum FileServer {
    Ssh(Arc<SshConnection>),
    Ftp(Arc<FtpServer>),
}

impl From<Arc<SshConnection>> for FileServer {
    fn from(connection: Arc<SshConnection>) -> Self {
        Self::Ssh(connection)
    }
}

impl From<Arc<FtpServer>> for FileServer {
    fn from(server: Arc<FtpServer>) -> Self {
        Self::Ftp(server)
    }
}

/// A server may allow one connection only, which a long transfer keeps.
const LIST_WAIT: Duration = Duration::from_secs(30);

impl FileServer {
    /// Like [`Self::open`], for work that the user can cancel while it waits.
    pub(crate) async fn open_with_cancel(
        &self,
        cancel: &mut oneshot::Receiver<()>,
    ) -> Result<RemoteFiles, SshError> {
        tokio::select! {
            biased;
            _ = cancel => Err(SshError::Cancelled),
            files = self.open() => files,
        }
    }

    pub(crate) async fn open(&self) -> Result<RemoteFiles, SshError> {
        match self {
            Self::Ssh(connection) => connection.open_sftp().await.map(RemoteFiles::from),
            Self::Ftp(server) => server
                .files()
                .await
                .map(|files| RemoteFiles::Ftp(Box::new(files)))
                .map_err(ftp_error),
        }
    }

    /// The entries carry full paths, also when the folder is given as `.`.
    pub(crate) async fn list_directory(&self, path: String) -> Result<Vec<RemoteEntry>, SshError> {
        let server = match self {
            Self::Ssh(connection) => return connection.list_directory(path).await,
            Self::Ftp(server) => server,
        };
        let files = tokio::time::timeout(LIST_WAIT, server.files())
            .await
            .map_err(|_| {
                SshError::FileServer(
                    "The FTP server allows no more connections at the moment. Try again when a transfer has ended.".into(),
                )
            })?
            .map_err(ftp_error)?;
        let entries = async {
            let full =
                path.starts_with('/') && !path.split('/').any(|part| matches!(part, "." | ".."));
            let path = if full {
                path
            } else {
                files.full_path(&path).await?
            };
            let entries = files.read_dir(&path).await?;
            Ok(entries
                .into_iter()
                .map(|entry| ftp_entry(&path, entry))
                .collect())
        }
        .await;
        files.close().await;
        entries.map_err(ftp_error)
    }
}

fn ftp_error(error: FtpError) -> SshError {
    match error {
        FtpError::Missing => SshError::SftpPathMissing,
        FtpError::Exists => SshError::RemoteTargetExists,
        FtpError::Cancelled => SshError::Cancelled,
        FtpError::Local(error) => SshError::LocalIo(error),
        error => SshError::FileServer(error.to_string()),
    }
}

fn ftp_entry(folder: &str, entry: FtpEntry) -> RemoteEntry {
    RemoteEntry {
        path: remote_child_path(folder, &entry.name),
        size: entry.size,
        is_directory: entry.kind == FtpKind::Folder,
        is_regular: entry.kind == FtpKind::File,
        is_symlink: entry.kind == FtpKind::Link,
        modified_unix_seconds: entry.modified,
        uid: entry.uid,
        owner: None,
        gid: entry.gid,
        group: None,
        permissions: entry.permissions,
        name: entry.name,
    }
}

/// The functions have the names they have on [`SftpConnection`].
pub(crate) enum RemoteFiles {
    Sftp(Box<SftpConnection>),
    Ftp(Box<FtpFiles>),
}

impl From<SftpConnection> for RemoteFiles {
    fn from(sftp: SftpConnection) -> Self {
        Self::Sftp(Box::new(sftp))
    }
}

impl RemoteFiles {
    pub(crate) async fn read_dir(&self, path: &str) -> Result<Vec<RemoteEntry>, SshError> {
        match self {
            Self::Sftp(sftp) => sftp.read_dir(path).await,
            Self::Ftp(files) => Ok(files
                .read_dir(path)
                .await
                .map_err(ftp_error)?
                .into_iter()
                .map(|entry| ftp_entry(path, entry))
                .collect()),
        }
    }

    /// Size and whether it is a folder, following links.
    pub(crate) async fn file_info(&self, path: &str) -> Result<(Option<u64>, bool), SshError> {
        match self {
            Self::Sftp(sftp) => sftp.file_info(path).await,
            Self::Ftp(files) => {
                let entry = files.facts(path, true).await.map_err(ftp_error)?;
                let entry = entry.ok_or(SshError::SftpPathMissing)?;
                match entry.kind {
                    FtpKind::File => Ok((entry.size, false)),
                    FtpKind::Folder => Ok((None, true)),
                    FtpKind::Link => Err(SshError::RemoteDownloadSourceUnsupported),
                }
            }
        }
    }

    pub(crate) async fn try_exists(&self, path: &str) -> Result<bool, SshError> {
        match self {
            Self::Sftp(sftp) => sftp.try_exists(path).await,
            // A link that leads nowhere is there too.
            Self::Ftp(files) => files
                .facts(path, false)
                .await
                .map(|entry| entry.is_some())
                .map_err(ftp_error),
        }
    }

    pub(crate) async fn is_real_directory(&self, path: &str) -> Result<bool, SshError> {
        match self {
            Self::Sftp(sftp) => sftp.is_real_directory(path).await,
            Self::Ftp(files) => files
                .facts(path, false)
                .await
                .map(|entry| entry.is_some_and(|entry| entry.kind == FtpKind::Folder))
                .map_err(ftp_error),
        }
    }

    pub(crate) async fn check_upload_destination(&self, path: &str) -> Result<(), SshError> {
        match self {
            Self::Sftp(sftp) => sftp.check_upload_destination(path).await.map(drop),
            Self::Ftp(_) if self.is_real_directory(path).await? => {
                Err(SshError::RemoteUploadDestinationDirectory)
            }
            Self::Ftp(_) => Ok(()),
        }
    }

    pub(crate) async fn create_dir(&self, path: &str) -> Result<(), SshError> {
        match self {
            Self::Sftp(sftp) => sftp.create_dir(path).await,
            Self::Ftp(files) => files.create_dir(path).await.map_err(ftp_error),
        }
    }

    pub(crate) async fn rename(&self, from: &str, to: &str) -> Result<(), SshError> {
        match self {
            Self::Sftp(sftp) => sftp.rename(from, to).await,
            Self::Ftp(files) => {
                // Servers replace a file without a word, unlike SFTP.
                if files.facts(to, false).await.map_err(ftp_error)?.is_some() {
                    return Err(SshError::FileServer(
                        "A file or folder with the new name is already there.".into(),
                    ));
                }
                files.rename(from, to).await.map_err(ftp_error)
            }
        }
    }

    /// Removes a file, a link itself or an empty folder.
    pub(crate) async fn remove_path(&self, path: &str) -> Result<(), SshError> {
        match self {
            Self::Sftp(sftp) => sftp.remove_path(path).await,
            Self::Ftp(files) => files.remove(path).await.map_err(ftp_error),
        }
    }

    pub(crate) async fn set_permissions(
        &self,
        path: &str,
        permissions: u32,
    ) -> Result<(), SshError> {
        match self {
            Self::Sftp(sftp) => sftp.set_permissions(path, permissions).await,
            Self::Ftp(files) => files
                .set_permissions(path, permissions)
                .await
                .map_err(ftp_error),
        }
    }

    pub(crate) async fn download_to_with_cancel<W, F>(
        &self,
        path: &str,
        destination: &mut W,
        cancel: &mut oneshot::Receiver<()>,
        on_progress: F,
    ) -> Result<u64, SshError>
    where
        W: AsyncWrite + Unpin,
        F: FnMut(u64),
    {
        match self {
            Self::Sftp(sftp) => {
                sftp.download_to_with_cancel(path, destination, cancel, on_progress)
                    .await
            }
            Self::Ftp(files) => files
                .download(path, destination, cancel, on_progress)
                .await
                .map_err(ftp_error),
        }
    }

    pub(crate) async fn prepare_upload_temporary(
        &self,
        path: &str,
        cancel: &mut oneshot::Receiver<()>,
    ) -> Result<(), SshError> {
        match self {
            Self::Sftp(sftp) => sftp.prepare_upload_temporary(path, cancel).await,
            Self::Ftp(_) => Ok(()),
        }
    }

    /// Writes into a new file; after an error nothing is left of it.
    pub(crate) async fn upload_temporary_from_with_cancel<R, F>(
        &self,
        source: &mut R,
        temporary: &str,
        cancel: &mut oneshot::Receiver<()>,
        on_progress: F,
    ) -> Result<u64, SshError>
    where
        R: AsyncRead + Unpin,
        F: FnMut(u64),
    {
        match self {
            Self::Sftp(sftp) => {
                sftp.upload_temporary_from_with_cancel(source, temporary, cancel, on_progress)
                    .await
            }
            Self::Ftp(files) => {
                let result = files.upload(source, temporary, cancel, on_progress).await;
                if result.is_err() {
                    // The reason of the failure says more than a file left behind.
                    let _ = self.cleanup_temporary_file(temporary).await;
                }
                result.map_err(ftp_error)
            }
        }
    }

    pub(crate) async fn cleanup_temporary_file(&self, path: &str) -> Result<(), SshError> {
        match self {
            Self::Sftp(sftp) => sftp.cleanup_temporary_file(path).await,
            Self::Ftp(files) => {
                if files.remove(path).await.is_ok() {
                    return Ok(());
                }
                match files.facts(path, true).await {
                    Ok(None) => Ok(()),
                    _ => Err(SshError::RemoteTemporaryCleanupFailed),
                }
            }
        }
    }

    /// Puts a finished copy in place, or removes it when that fails.
    pub(crate) async fn promote_uploaded_file_with_cancel(
        &self,
        temporary: &str,
        destination: &str,
        overwrite: bool,
        cancel: &mut oneshot::Receiver<()>,
    ) -> Result<(), SshError> {
        match self {
            Self::Sftp(sftp) => {
                sftp.promote_uploaded_file_with_cancel(temporary, destination, overwrite, cancel)
                    .await
            }
            Self::Ftp(files) => {
                let placed = match cancel.try_recv() {
                    Err(oneshot::error::TryRecvError::Empty) => {
                        files.promote(temporary, destination, overwrite).await
                    }
                    _ => Err(FtpError::Cancelled),
                };
                // Half replaced, the temporary file may be the only good copy.
                if !matches!(placed, Ok(()) | Err(FtpError::HalfReplaced { .. })) {
                    let _ = self.cleanup_temporary_file(temporary).await;
                }
                placed.map_err(ftp_error)
            }
        }
    }

    pub(crate) async fn read_text_document_with_encoding(
        &self,
        path: String,
        encoding: RemoteTextEncoding,
    ) -> Result<RemoteTextDocument, SshError> {
        let files = match self {
            Self::Sftp(sftp) => return sftp.read_text_document_with_encoding(path, encoding).await,
            Self::Ftp(files) => files,
        };
        let (bytes, entry) = read_small_file(files, &path).await?;
        Ok(RemoteTextDocument {
            path,
            revision: text_revision(&bytes),
            size: bytes.len() as u64,
            modified_unix_seconds: entry.modified,
            permissions: entry.permissions,
            content: decode_remote_text(&bytes, encoding)?,
            encoding,
            backup_cleanup_failed: false,
        })
    }

    /// Saves only over the version the editor opened.
    pub(crate) async fn save_text_document_with_encoding(
        &self,
        path: String,
        expected_revision: &str,
        content: &str,
        encoding: RemoteTextEncoding,
    ) -> Result<RemoteTextDocument, SshError> {
        if let Self::Sftp(sftp) = self {
            return sftp
                .save_text_document_with_encoding(path, expected_revision, content, encoding)
                .await;
        }
        self.replace_text(path, Some(expected_revision), content, encoding, true)
            .await
    }

    pub(crate) async fn save_text_document_as(
        &self,
        path: String,
        content: &str,
        encoding: RemoteTextEncoding,
        overwrite: bool,
    ) -> Result<RemoteTextDocument, SshError> {
        if let Self::Sftp(sftp) = self {
            return sftp
                .save_text_document_as(path, content, encoding, overwrite)
                .await;
        }
        self.replace_text(path, None, content, encoding, overwrite)
            .await
    }

    async fn replace_text(
        &self,
        path: String,
        expected_revision: Option<&str>,
        content: &str,
        encoding: RemoteTextEncoding,
        overwrite: bool,
    ) -> Result<RemoteTextDocument, SshError> {
        let Self::Ftp(files) = self else {
            unreachable!("SFTP saves text by itself");
        };
        let encoded = encode_remote_text(content, encoding)?;
        if encoded.len() > MAX_REMOTE_EDITOR_BYTES {
            return Err(SshError::RemoteFileTooLarge);
        }
        let current = files.facts(&path, false).await.map_err(ftp_error)?;
        if expected_revision.is_none() && current.is_some() && !overwrite {
            return Err(SshError::RemoteTargetExists);
        }
        let temporary = format!("{path}.mobarust-edit-{}", uuid::Uuid::new_v4());
        let (_keep, mut never) = oneshot::channel();
        self.upload_temporary_from_with_cancel(
            &mut encoded.as_slice(),
            &temporary,
            &mut never,
            |_| {},
        )
        .await?;
        if let Some(permissions) = current.and_then(|entry| entry.permissions) {
            // Not every server can do this, and the text is worth more.
            let _ = files.set_permissions(&temporary, permissions).await;
        }
        // Checked last, so a change during the upload counts too.
        if let Some(expected) = expected_revision {
            let unchanged = read_small_file(files, &path).await.and_then(|(bytes, _)| {
                if text_revision(&bytes) == expected {
                    Ok(())
                } else {
                    Err(SshError::RemoteConflict)
                }
            });
            if let Err(error) = unchanged {
                let _ = self.cleanup_temporary_file(&temporary).await;
                return Err(error);
            }
        }
        self.promote_uploaded_file_with_cancel(&temporary, &path, overwrite, &mut never)
            .await?;
        self.read_text_document_with_encoding(path, encoding).await
    }

    pub(crate) async fn close(&self) -> Result<(), SshError> {
        match self {
            Self::Sftp(sftp) => sftp.close().await,
            Self::Ftp(files) => {
                files.close().await;
                Ok(())
            }
        }
    }
}

/// Takes as much as the editor can show and stops the copy after that.
struct Limited {
    bytes: Vec<u8>,
    full: bool,
}

impl AsyncWrite for Limited {
    fn poll_write(
        mut self: Pin<&mut Self>,
        _: &mut Context<'_>,
        data: &[u8],
    ) -> Poll<std::io::Result<usize>> {
        if self.bytes.len() + data.len() > MAX_REMOTE_EDITOR_BYTES {
            self.full = true;
            return Poll::Ready(Err(std::io::ErrorKind::FileTooLarge.into()));
        }
        self.bytes.extend_from_slice(data);
        Poll::Ready(Ok(data.len()))
    }

    fn poll_flush(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Poll::Ready(Ok(()))
    }

    fn poll_shutdown(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Poll::Ready(Ok(()))
    }
}

async fn read_small_file(files: &FtpFiles, path: &str) -> Result<(Vec<u8>, FtpEntry), SshError> {
    let entry = files
        .facts(path, false)
        .await
        .map_err(ftp_error)?
        .ok_or(SshError::SftpPathMissing)?;
    match entry.kind {
        FtpKind::File => {}
        FtpKind::Link => return Err(SshError::RemoteFileSymlink),
        FtpKind::Folder => return Err(SshError::RemoteFileNotRegular),
    }
    let limit = MAX_REMOTE_EDITOR_BYTES as u64;
    if entry.size.is_some_and(|size| size > limit) {
        return Err(SshError::RemoteFileTooLarge);
    }
    // The server may not know the size, or the file may have grown since.
    let mut file = Limited {
        bytes: Vec::new(),
        full: false,
    };
    let (_keep, mut never) = oneshot::channel();
    let copied = files
        .download(path, &mut file, &mut never, |_| {})
        .await
        .map_err(ftp_error);
    if file.full {
        return Err(SshError::RemoteFileTooLarge);
    }
    copied?;
    Ok((file.bytes, entry))
}
