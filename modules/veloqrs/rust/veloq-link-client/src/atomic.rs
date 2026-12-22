//! Writing a file in one piece: the bytes reach the path only once the writer
//! has finished, so a failed write leaves the path as it was.

use std::io::{BufWriter, Write};
use std::path::Path;

use tempfile::NamedTempFile;

/// Run `write` into a temporary file beside `path`, then rename it over `path`
/// once `write` has answered `Ok`, and answer what it answered. On an error the
/// temporary file is removed and `path` is not touched. `map_io` turns a failure
/// of the file itself into the error type of `write`.
pub fn write_atomic<T, E>(
    path: &Path,
    write: impl FnOnce(&mut BufWriter<NamedTempFile>) -> Result<T, E>,
    map_io: impl Fn(std::io::Error) -> E,
) -> Result<T, E> {
    let folder = match path.parent() {
        Some(folder) if !folder.as_os_str().is_empty() => folder,
        _ => Path::new("."),
    };
    let temp = NamedTempFile::new_in(folder).map_err(&map_io)?;
    let mut out = BufWriter::new(temp);
    let answer = write(&mut out)?;
    out.flush().map_err(&map_io)?;
    let temp = out.into_inner().map_err(|e| map_io(e.into_error()))?;
    temp.as_file().sync_all().map_err(&map_io)?;
    temp.persist(path).map_err(|e| map_io(e.error))?;
    Ok(answer)
}

#[cfg(test)]
mod tests {
    use std::ffi::OsString;

    use super::*;

    fn names(folder: &Path) -> Vec<OsString> {
        std::fs::read_dir(folder)
            .unwrap()
            .map(|entry| entry.unwrap().file_name())
            .collect()
    }

    fn fail_with_partial(out: &mut BufWriter<NamedTempFile>) -> Result<(), String> {
        out.write_all(b"partial").map_err(|e| e.to_string())?;
        Err("the phone went away".to_owned())
    }

    #[test]
    fn a_failed_write_leaves_the_existing_file_unchanged() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("library.zip");
        std::fs::write(&path, b"last night's archive").unwrap();

        let result = write_atomic(&path, fail_with_partial, |e| e.to_string());

        assert_eq!(result, Err("the phone went away".to_owned()));
        assert_eq!(std::fs::read(&path).unwrap(), b"last night's archive");
        assert_eq!(names(folder.path()), [OsString::from("library.zip")]);
    }

    #[test]
    fn a_failed_write_with_no_existing_file_creates_none() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("library.zip");

        let result = write_atomic(&path, fail_with_partial, |e| e.to_string());

        assert!(result.is_err());
        assert!(names(folder.path()).is_empty());
    }

    #[test]
    fn a_write_that_completes_replaces_the_existing_file() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("library.zip");
        std::fs::write(&path, b"last night's archive").unwrap();

        let answer = write_atomic(
            &path,
            |out| {
                out.write_all(b"tonight's archive")
                    .map_err(|e| e.to_string())?;
                Ok::<_, String>(17)
            },
            |e| e.to_string(),
        );

        assert_eq!(answer, Ok(17));
        assert_eq!(std::fs::read(&path).unwrap(), b"tonight's archive");
        assert_eq!(names(folder.path()), [OsString::from("library.zip")]);
    }

    #[test]
    fn a_retry_after_a_failure_writes_the_file() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("library.zip");
        let _ = write_atomic(&path, fail_with_partial, |e| e.to_string());

        let answer = write_atomic(
            &path,
            |out| {
                out.write_all(b"whole").map_err(|e| e.to_string())?;
                Ok::<_, String>(())
            },
            |e| e.to_string(),
        );

        assert_eq!(answer, Ok(()));
        assert_eq!(std::fs::read(&path).unwrap(), b"whole");
    }

    #[test]
    fn a_folder_that_does_not_exist_is_an_error_and_writes_nothing() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("missing").join("library.zip");

        let result = write_atomic(
            &path,
            |out| {
                out.write_all(b"whole").map_err(|e| e.to_string())?;
                Ok::<_, String>(())
            },
            |e| e.to_string(),
        );

        assert!(result.is_err());
        assert!(names(folder.path()).is_empty());
    }
}
