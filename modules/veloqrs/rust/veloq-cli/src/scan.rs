//! The local scan: every ride file under the paths the athlete named, each
//! known by the digest the phone knows it by, and the ones the phone lacks
//! packed into one archive to send.

use std::collections::{BTreeSet, HashSet};
use std::path::{Path, PathBuf};

pub use veloq_import::scan::Sent;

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
        let scanned = veloq_import::scan::scan(std::slice::from_ref(path))
            .map_err(|e| format!("{}: {}", path.display(), e.0))?;
        for file in scanned.files {
            if seen.insert(file.sha256.clone()) {
                found.files.push(Local {
                    root,
                    index: file.index,
                    name: file.name,
                    sha256: file.sha256,
                });
            }
        }
        found.unreadable.extend(scanned.unreadable);
    }
    Ok(found)
}

/// Write the files of `scan` that `wanted` names into a zip at `out`, each
/// read again from its path, with the index files of the paths beside them so
/// the phone names the rides as their export did. Answers what was written, and the paths whose files changed since the scan.
///
/// # Errors
///
/// When the zip cannot be written, or a path cannot be walked again.
pub fn pack(scan: &Scan, wanted: &[&Local], out: &Path) -> Result<Packed, String> {
    let wanted: HashSet<&str> = wanted.iter().map(|local| local.sha256.as_str()).collect();
    let held: BTreeSet<String> = scan
        .files
        .iter()
        .filter(|local| !wanted.contains(local.sha256.as_str()))
        .map(|local| local.sha256.clone())
        .collect();
    let scanned = veloq_import::scan::Scanned {
        files: scan
            .files
            .iter()
            .map(|local| veloq_import::scan::Local {
                root: local.root,
                index: local.index,
                name: local.name.clone(),
                sha256: local.sha256.clone(),
                size: 0,
            })
            .collect(),
        ..veloq_import::scan::Scanned::default()
    };
    veloq_import::scan::pack(&scan.roots, &scanned, &held, out)
        .map(|packed| {
            let mut changed: Vec<usize> = packed.changed.iter().map(|local| local.root).collect();
            changed.dedup();
            Packed {
                sent: packed.sent,
                changed,
            }
        })
        .map_err(|e| e.0)
}

/// What [`pack`] wrote.
#[derive(Debug, Default)]
pub struct Packed {
    /// The ride files written, under the names the archive gives them.
    pub sent: Vec<Sent>,
    /// The paths, by number, holding a file whose bytes changed since the scan.
    /// Its rides are left out and the rest are written.
    pub changed: Vec<usize>,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ride(tag: u8) -> Vec<u8> {
        let mut bytes = vec![14, 0x10, 0, 0, 0, 0, 0, 0, b'.', b'F', b'I', b'T', 0, 0];
        bytes.extend(std::iter::repeat_n(tag, 64));
        bytes
    }

    /// Scenario: an export folder holds an `activities.csv` beside two rides,
    /// and the phone lacks one of them.
    ///
    /// Expected behaviour: the archive sent holds that ride and the index
    /// beside it, so the phone names the ride as the export did.
    #[test]
    #[cfg_attr(not(feature = "vault"), ignore = "vault")]
    fn the_archive_sent_carries_the_index_beside_the_rides() {
        let dir = tempfile::tempdir().unwrap();
        let export = dir.path().join("export");
        std::fs::create_dir_all(export.join("activities")).unwrap();
        std::fs::write(
            export.join("activities.csv"),
            b"Activity ID,Filename\n1,activities/1.fit\n",
        )
        .unwrap();
        std::fs::write(export.join("activities/1.fit"), ride(1)).unwrap();
        std::fs::write(export.join("activities/2.fit"), ride(2)).unwrap();

        let found = scan(&[export]).unwrap();
        let wanted: Vec<&Local> = found
            .files
            .iter()
            .filter(|f| f.name.ends_with("1.fit"))
            .collect();
        let out = dir.path().join("send.zip");
        let sent = pack(&found, &wanted, &out).unwrap().sent;

        assert_eq!(sent.len(), 1, "{sent:?}");
        let mut zip = zip::ZipArchive::new(std::fs::File::open(&out).unwrap()).unwrap();
        let mut names: Vec<String> = (0..zip.len())
            .map(|at| zip.by_index(at).unwrap().name().unwrap().into_owned())
            .collect();
        names.sort();
        assert_eq!(names, vec!["activities.csv", "activities/1.fit"]);
    }
}
