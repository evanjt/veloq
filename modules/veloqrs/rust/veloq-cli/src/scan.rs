//! The local scan: every ride file under the paths the athlete named, each
//! known by the digest the phone knows it by, and the ones the phone lacks
//! packed into one archive to send.

use std::collections::HashSet;
use std::fs::File;
use std::io::Write;
use std::ops::ControlFlow;
use std::path::{Path, PathBuf};

use veloq_import::file_digest;
use veloq_import::walk::{Entry, walk, walk_only};
use zip::write::SimpleFileOptions;

/// One ride file found on this computer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Local {
    /// Which of the named paths it was found under.
    pub root: usize,
    /// Its place in that path's walk, which a second walk reaches again.
    pub index: u64,
    /// Its name below the path, as the walk names it.
    pub name: String,
    /// The SHA-256 of its bytes, in lowercase hex.
    pub sha256: String,
}

/// What the scan of the named paths found.
#[derive(Debug, Default)]
pub struct Scan {
    pub roots: Vec<PathBuf>,
    /// Every ride file, a file met twice under the same digest listed once.
    pub files: Vec<Local>,
    /// The files that could not be read, with the reason.
    pub unreadable: Vec<(String, String)>,
}

/// Walk each of `paths`, a folder, a file or an archive, and digest every ride
/// file in it.
///
/// # Errors
///
/// When a path cannot be walked, naming it.
pub fn scan(paths: &[PathBuf]) -> Result<Scan, String> {
    let mut found = Scan {
        roots: paths.to_vec(),
        ..Scan::default()
    };
    let mut seen = HashSet::new();
    for (root, path) in paths.iter().enumerate() {
        let mut visit = |index: u64, entry: Entry| {
            match entry {
                Entry::Fit { name, bytes } | Entry::OtherFormat { name, bytes } => match bytes {
                    Ok(bytes) => {
                        let sha256 = file_digest(&bytes);
                        if seen.insert(sha256.clone()) {
                            found.files.push(Local {
                                root,
                                index,
                                name,
                                sha256,
                            });
                        }
                    }
                    Err(reason) => found.unreadable.push((name, reason)),
                },
                Entry::Skipped { .. } => {}
            }
            ControlFlow::Continue(())
        };
        walk(path, 0, &mut visit)
            .map(drop)
            .map_err(|e| format!("{}: {}", path.display(), e.0))?;
    }
    Ok(found)
}

/// The name an entry is stored under in the archive sent: below the path it
/// was found in, and without a `.gz`, since the walk hands its bytes inflated.
fn sent_name(root: &Path, many: bool, name: &str) -> String {
    let name = match name.len().checked_sub(3) {
        Some(stem) if name[stem..].eq_ignore_ascii_case(".gz") => &name[..stem],
        _ => name,
    };
    match root.file_name() {
        Some(base) if many => format!("{}/{name}", base.to_string_lossy()),
        _ => name.to_owned(),
    }
}

/// One file written into the archive sent.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Packed {
    /// The digest of its bytes, as [`Local::sha256`].
    pub sha256: String,
    /// Its name in the archive, which no other entry has and which the phone
    /// names a failure by.
    pub name: String,
}

/// Write the files of `scan` that `wanted` names into a zip at `out`, each
/// read again from its path. Answers what was written.
///
/// # Errors
///
/// When the zip cannot be written, a path cannot be walked again, or a file
/// changed since it was scanned.
pub fn pack(scan: &Scan, wanted: &[&Local], out: &Path) -> Result<Vec<Packed>, String> {
    let file = File::create(out).map_err(|e| e.to_string())?;
    let mut zip = zip::ZipWriter::new(file);
    let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    let many = scan.roots.len() > 1;
    let mut names = HashSet::new();
    let mut written = Vec::new();
    for (root, path) in scan.roots.iter().enumerate() {
        let here: Vec<&Local> = wanted.iter().copied().filter(|l| l.root == root).collect();
        if here.is_empty() {
            continue;
        }
        let indexes: HashSet<u64> = here.iter().map(|local| local.index).collect();
        let mut failure = None;
        let mut visit = |index: u64, entry: Entry| {
            let (Entry::Fit { name, bytes } | Entry::OtherFormat { name, bytes }) = entry else {
                return ControlFlow::Continue(());
            };
            let Some(local) = here.iter().find(|local| local.index == index) else {
                return ControlFlow::Continue(());
            };
            let outcome = bytes.and_then(|bytes| {
                if file_digest(&bytes) != local.sha256 {
                    return Err(format!("{name} changed while it was being imported"));
                }
                let mut stored = sent_name(path, many, &name);
                while !names.insert(stored.clone()) {
                    stored = format!("{}-{stored}", names.len());
                }
                zip.start_file(stored.clone(), options)
                    .map_err(|e| e.to_string())?;
                zip.write_all(&bytes).map_err(|e| e.to_string())?;
                Ok(stored)
            });
            match outcome {
                Ok(name) => {
                    written.push(Packed {
                        sha256: local.sha256.clone(),
                        name,
                    });
                    ControlFlow::Continue(())
                }
                Err(reason) => {
                    failure = Some(reason);
                    ControlFlow::Break(())
                }
            }
        };
        walk_only(path, 0, &|index| indexes.contains(&index), &mut visit)
            .map(drop)
            .map_err(|e| format!("{}: {}", path.display(), e.0))?;
        if let Some(reason) = failure {
            return Err(reason);
        }
    }
    zip.finish().map_err(|e| e.to_string())?;
    Ok(written)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_gzipped_file_is_sent_under_its_inflated_name_below_its_folder() {
        let root = Path::new("/rides/club");
        assert_eq!(sent_name(root, false, "a/ride.fit.GZ"), "a/ride.fit");
        assert_eq!(sent_name(root, true, "ride.gpx"), "club/ride.gpx");
        assert_eq!(sent_name(root, false, "gz"), "gz");
    }
}
