//! Choices one saved session makes for itself.

use serde::{Deserialize, Serialize};

use crate::{FtpOptions, SshOptions};

/// Every field is left out of the file while it has its default, so sessions
/// that use none of them stay readable for versions that do not know them.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct SessionOptions {
    #[serde(skip_serializing_if = "SshOptions::is_default")]
    pub ssh: SshOptions,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ftp: Option<FtpOptions>,
}

impl SessionOptions {
    pub fn is_default(&self) -> bool {
        *self == Self::default()
    }
}
