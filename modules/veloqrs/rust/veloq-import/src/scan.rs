//! The computer's half of an import: read a collection where it lies, name each
//! ride file by its digest, and pack only the files the phone does not hold.
//!
//! [`scan`] walks every folder and archive given and digests each ride file it
//! finds, holding no file's bytes past its digest. The phone is asked which of
//! those digests it holds, and [`pack`] walks the collection again and writes
//! the rest, each once, into one archive the link sends. The index files an
//! export lists its rides in go with them, so the phone names the rides as the
//! export did.

use std::collections::{BTreeMap, BTreeSet};
use std::io::Write;
use std::ops::ControlFlow;
use std::path::{Path, PathBuf};

use crate::file_digest;
use crate::walk::{Entry, WalkError, walk, walk_indexes, walk_only};

/// One ride file of the collection, by where the walk found it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Local {
    /// Which of the roots given holds it.
    pub root: usize,
    /// Its number in that root's walk.
    pub index: u64,
    /// Its name, relative to the root.
    pub name: String,
    pub sha256: String,
    pub size: u64,
}

/// What a scan found.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Scanned {
    /// Every ride file, in walk order, a file met twice listed each time.
    pub files: Vec<Local>,
    /// Entries that are not a format the import reads.
    pub skipped: u64,
    /// Ride files that could not be read, with the reason.
    pub unreadable: Vec<(String, String)>,
}

impl Scanned {
    /// The distinct digests, in the order first met.
    pub fn digests(&self) -> Vec<String> {
        let mut seen = BTreeSet::new();
        self.files
            .iter()
            .filter(|file| seen.insert(file.sha256.as_str()))
            .map(|file| file.sha256.clone())
            .collect()
    }
}

/// One ride file [`pack`] wrote.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Sent {
    /// The digest of its bytes, as [`Local::sha256`].
    pub sha256: String,
    /// Its name in the archive, which no other entry has and which the phone
    /// names a failure by.
    pub name: String,
}

/// What [`pack`] wrote.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Packed {
    /// Ride files written, each digest once.
    pub files: usize,
    /// Index files written beside them.
    pub indexes: usize,
    /// The ride files written, in the order they were.
    pub sent: Vec<Sent>,
    /// Ride files whose bytes no longer match the scan. They are left out, and
    /// the rest are written.
    pub changed: Vec<Local>,
}

/// Walk every root and digest each ride file in it.
///
/// # Errors
///
/// A root that cannot be read, or an archive that cannot be opened.
pub fn scan(roots: &[PathBuf]) -> Result<Scanned, WalkError> {
    let mut scanned = Scanned::default();
    for (root, path) in roots.iter().enumerate() {
        let _walked = walk(path, 0, &mut |index, entry| {
            match entry {
                Entry::Fit { name, bytes } | Entry::OtherFormat { name, bytes } => match bytes {
                    Ok(bytes) => scanned.files.push(Local {
                        root,
                        index,
                        name,
                        sha256: file_digest(&bytes),
                        size: bytes.len() as u64,
                    }),
                    Err(reason) => scanned.unreadable.push((name, reason.detail)),
                },
                Entry::Skipped { .. } => scanned.skipped += 1,
            }
            ControlFlow::Continue(())
        })?;
    }
    Ok(scanned)
}

/// A name not yet used in the archive: `name`, or `name` with a number before
/// its extension.
fn unused(name: &str, used: &mut BTreeSet<String>) -> String {
    let name = name.trim_start_matches('/');
    let (stem, extension) = match name.rfind('.') {
        Some(dot) if dot > name.rfind('/').map_or(0, |slash| slash + 1) => name.split_at(dot),
        _ => (name, ""),
    };
    let mut candidate = name.to_owned();
    let mut count = 1;
    while !used.insert(candidate.clone()) {
        count += 1;
        candidate = format!("{stem}-{count}{extension}");
    }
    candidate
}

/// Write the ride files of `scanned` whose digest is not in `held` into a zip
/// at `out`, each digest once, with every index file of the roots beside them.
/// Writes nothing and returns no files when every ride is held.
///
/// # Errors
///
/// A root or an archive that can no longer be read, or an output that cannot
/// be written. A ride whose bytes changed since the scan is left out and
/// listed in [`Packed::changed`], so one such ride never stops the rest.
pub fn pack(
    roots: &[PathBuf],
    scanned: &Scanned,
    held: &BTreeSet<String>,
    out: &Path,
) -> Result<Packed, WalkError> {
    let mut sending: BTreeMap<usize, BTreeMap<u64, &Local>> = BTreeMap::new();
    let mut chosen = BTreeSet::new();
    for file in &scanned.files {
        if !held.contains(&file.sha256) && chosen.insert(file.sha256.as_str()) {
            sending
                .entry(file.root)
                .or_default()
                .insert(file.index, file);
        }
    }
    if sending.is_empty() {
        return Ok(Packed::default());
    }
    let output = std::fs::File::create(out)?;
    let mut zip = zip::ZipWriter::new(std::io::BufWriter::new(output));
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .large_file(false);
    let mut used = BTreeSet::new();
    let mut packed = Packed::default();
    let mut failure: Option<String> = None;
    for (root, indexes) in &sending {
        let path = &roots[*root];
        let _walked = walk_only(
            path,
            0,
            &|index| indexes.contains_key(&index),
            &mut |index, entry| {
                let Some(&local) = indexes.get(&index) else {
                    return ControlFlow::Continue(());
                };
                let (Entry::Fit {
                    name,
                    bytes: Ok(bytes),
                }
                | Entry::OtherFormat {
                    name,
                    bytes: Ok(bytes),
                }) = entry
                else {
                    return ControlFlow::Continue(());
                };
                let sha256 = local.sha256.as_str();
                if file_digest(&bytes) != sha256 {
                    packed.changed.push(local.clone());
                    return ControlFlow::Continue(());
                }
                let stored = unused(&name, &mut used);
                let written = zip
                    .start_file(stored.clone(), options)
                    .map_err(|e| e.to_string())
                    .and_then(|()| zip.write_all(&bytes).map_err(|e| e.to_string()));
                match written {
                    Ok(()) => {
                        packed.files += 1;
                        packed.sent.push(Sent {
                            sha256: sha256.to_owned(),
                            name: stored,
                        });
                        ControlFlow::Continue(())
                    }
                    Err(reason) => {
                        failure = Some(reason);
                        ControlFlow::Break(())
                    }
                }
            },
        )?;
        if let Some(reason) = failure.take() {
            return Err(WalkError(reason));
        }
    }
    for path in roots {
        walk_indexes(path, &mut |name, bytes| {
            if failure.is_some() {
                return;
            }
            let written = zip
                .start_file(unused(name, &mut used), options)
                .map_err(|e| e.to_string())
                .and_then(|()| zip.write_all(bytes).map_err(|e| e.to_string()));
            match written {
                Ok(()) => packed.indexes += 1,
                Err(reason) => failure = Some(reason),
            }
        })?;
        if let Some(reason) = failure.take() {
            return Err(WalkError(reason));
        }
    }
    zip.finish()
        .map_err(|e| WalkError(e.to_string()))?
        .flush()?;
    Ok(packed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    fn ride(tag: u8) -> Vec<u8> {
        let mut bytes = vec![14, 0x10, 0, 0, 0, 0, 0, 0, b'.', b'F', b'I', b'T', 0, 0];
        bytes.extend(std::iter::repeat_n(tag, 64));
        bytes
    }

    fn names_in(archive: &Path) -> Vec<String> {
        let mut zip = zip::ZipArchive::new(std::fs::File::open(archive).unwrap()).unwrap();
        let mut names: Vec<String> = (0..zip.len())
            .map(|at| zip.by_index(at).unwrap().name().unwrap().into_owned())
            .collect();
        names.sort();
        names
    }

    /// Scenario: a folder of three rides, one of which the phone holds, a
    /// copy of another under a second name, and a note that is no ride.
    /// Expected behaviour: the scan digests every ride and skips the note;
    /// the pack writes the two the phone lacks, the copy once.
    #[test]
    fn only_the_rides_the_phone_lacks_are_packed_and_each_once() {
        let dir = tempfile::TempDir::new().unwrap();
        let rides = dir.path().join("rides");
        std::fs::create_dir(&rides).unwrap();
        std::fs::write(rides.join("a.fit"), ride(1)).unwrap();
        std::fs::write(rides.join("b.fit"), ride(2)).unwrap();
        std::fs::write(rides.join("b-copy.fit"), ride(2)).unwrap();
        std::fs::write(rides.join("c.fit"), ride(3)).unwrap();
        std::fs::write(rides.join("notes.txt"), b"not a ride").unwrap();
        let roots = vec![rides];

        let scanned = scan(&roots).unwrap();
        assert_eq!(scanned.files.len(), 4);
        assert_eq!(scanned.skipped, 1);
        assert_eq!(scanned.digests().len(), 3);

        let held = BTreeSet::from([file_digest(&ride(1))]);
        let out = dir.path().join("send.zip");
        let packed = pack(&roots, &scanned, &held, &out).unwrap();

        assert_eq!(packed.files, 2);
        let names = names_in(&out);
        assert_eq!(names.len(), 2, "{names:?}");
        assert!(
            !names.iter().any(|name| name.ends_with("a.fit")),
            "{names:?}"
        );
        let mut zip = zip::ZipArchive::new(std::fs::File::open(&out).unwrap()).unwrap();
        let mut sent = BTreeSet::new();
        for at in 0..zip.len() {
            let mut bytes = Vec::new();
            zip.by_index(at).unwrap().read_to_end(&mut bytes).unwrap();
            sent.insert(file_digest(&bytes));
        }
        assert_eq!(
            sent,
            BTreeSet::from([file_digest(&ride(2)), file_digest(&ride(3))])
        );
    }

    #[test]
    fn two_roots_with_one_name_keep_both_files() {
        let dir = tempfile::TempDir::new().unwrap();
        let (first, second) = (dir.path().join("one"), dir.path().join("two"));
        for (folder, tag) in [(&first, 1), (&second, 2)] {
            std::fs::create_dir(folder).unwrap();
            std::fs::write(folder.join("ride.fit"), ride(tag)).unwrap();
        }
        let roots = vec![first, second];
        let scanned = scan(&roots).unwrap();
        let out = dir.path().join("send.zip");

        pack(&roots, &scanned, &BTreeSet::new(), &out).unwrap();

        assert_eq!(names_in(&out), ["ride-2.fit", "ride.fit"]);
    }

    /// Scenario: two rides are scanned, then one has its bytes changed with
    /// its length kept, so a stamp check cannot see it.
    /// Expected behaviour: the pack names the changed ride and still writes
    /// the other.
    #[test]
    fn a_ride_changed_after_the_scan_is_named_and_the_rest_still_pack() {
        let dir = tempfile::TempDir::new().unwrap();
        let rides = dir.path().join("rides");
        std::fs::create_dir(&rides).unwrap();
        std::fs::write(rides.join("a.fit"), ride(1)).unwrap();
        std::fs::write(rides.join("b.fit"), ride(2)).unwrap();
        let roots = vec![rides.clone()];
        let scanned = scan(&roots).unwrap();
        std::fs::write(rides.join("a.fit"), ride(9)).unwrap();

        let out = dir.path().join("send.zip");
        let packed = pack(&roots, &scanned, &BTreeSet::new(), &out).unwrap();

        assert_eq!(packed.files, 1);
        assert_eq!(packed.sent[0].sha256, file_digest(&ride(2)));
        let changed: Vec<(usize, &str)> = packed
            .changed
            .iter()
            .map(|local| (local.root, local.name.as_str()))
            .collect();
        assert_eq!(changed, [(0, "a.fit")]);
        assert_eq!(names_in(&out), ["b.fit"]);
    }
}
