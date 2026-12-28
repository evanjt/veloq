//! The name and install id this phone writes into the records it makes.

/// The name this phone gives itself in the records it writes, as the platform
/// reports it. Held for the life of the process, since it is the phone's and
/// not the library's.
static WRITER_DEVICE_NAME: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

/// The id of this install in the records it writes. Held for the life of the
/// process, beside the name.
static WRITER_INSTALL_ID: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

/// The longest device name a record carries or a check reports, in characters.
const DEVICE_NAME_LIMIT: usize = 64;

/// A device name as a record carries it: trimmed and bounded, or `None` when
/// it is blank. A name read from a record came from outside the app, so a
/// check bounds it the same way.
pub(crate) fn bounded_device_name(name: &str) -> Option<String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return None;
    }
    Some(trimmed.chars().take(DEVICE_NAME_LIMIT).collect())
}

/// Set the name and install id the records this phone writes carry. A blank
/// value clears it, so the records carry none.
pub(crate) fn set_writer_device(name: &str, install_id: &str) {
    *WRITER_DEVICE_NAME
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner) = bounded_device_name(name);
    *WRITER_INSTALL_ID
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner) = bounded_device_name(install_id);
}

/// The name the records this phone writes carry, if one was set.
pub(super) fn writer_device_name() -> Option<String> {
    WRITER_DEVICE_NAME
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .clone()
}

/// The install id the records this phone writes carry, if one was set.
pub(super) fn writer_install_id() -> Option<String> {
    WRITER_INSTALL_ID
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .clone()
}
