//! Whether a build may go on without the connect page to embed. Shared by the build script, which
//! applies it, and the library, which tests it.

use std::path::{Path, PathBuf};

/// What the build embeds.
#[derive(Debug, PartialEq, Eq)]
pub enum Embed {
    /// The page's files.
    Page,
    /// Nothing: the command then answers that this build carries no page.
    Nothing,
}

/// The choice for a build that found the page's folder or not. A release build without the page
/// is refused, so a binary that cannot serve it is never shipped.
///
/// # Errors
///
/// When the build is a release build and the page is missing.
pub fn decide(page_found: bool, release: bool) -> Result<Embed, String> {
    match (page_found, release) {
        (true, _) => Ok(Embed::Page),
        (false, false) => Ok(Embed::Nothing),
        (false, true) => Err(
            "the connect page build is missing: run `node scripts/package-connect-page.mjs --dir connect-page` or set VELOQ_CONNECT_PAGE to its folder"
                .into(),
        ),
    }
}

/// The path the build script registers for rebuilds: the page folder when it exists. Cargo
/// treats a registered path that is missing as changed on every run, so a missing folder is not
/// registered; its creation is picked up on the next build that re-runs the script.
#[must_use]
pub fn watched_page(folder: &Path) -> Option<PathBuf> {
    folder.is_dir().then(|| folder.to_path_buf())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn a_release_build_without_the_page_is_refused_and_a_debug_build_goes_on() {
        assert_eq!(decide(true, true), Ok(Embed::Page));
        assert_eq!(decide(true, false), Ok(Embed::Page));
        assert_eq!(decide(false, false), Ok(Embed::Nothing));
        assert!(
            decide(false, true)
                .unwrap_err()
                .contains("connect page build is missing")
        );
    }

    #[test]
    fn a_missing_page_folder_is_not_watched_and_an_existing_one_is() {
        let root = tempfile::tempdir().expect("temp dir");
        let folder = root.path().join("connect-page");
        assert_eq!(watched_page(&folder), None);
        fs::create_dir(&folder).expect("page folder");
        assert_eq!(watched_page(&folder), Some(folder.clone()));
    }

    #[test]
    fn a_file_at_the_page_path_is_not_watched_as_a_folder() {
        let root = tempfile::tempdir().expect("temp dir");
        let file = root.path().join("connect-page");
        fs::write(&file, b"").expect("file");
        assert_eq!(watched_page(&file), None);
    }
}
