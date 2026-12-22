//! Writes the sealed files a released build produces into a destination
//! folder, for the restore fixture of that release.
//!
//! Run it from a checkout of the release tag, so the record writer, the pack
//! run, the wellness run and the seal are the ones that shipped:
//!
//!   cargo run -p veloqrs --example sealed_release_fixture -- /tmp/work \
//!     tests/fixtures/sealed/releases/<release>
//!
//! The folder holds the record, one month pack, the manifest, the wellness
//! object and the activity object, under the names a destination carries them
//! by. Then add the release to `SEALED_RELEASES` in
//! `tests/migration_support/mod.rs`. The library is seeded with the same
//! three settings, one section name, one ride, one athlete profile and one
//! recorded strength session every time, and sealed with the fixed secret and
//! randomness under `tests/fixtures/sealed/v1/`, so two releases' folders
//! differ only where the writers do. Every name is invented, since the
//! fixture is committed to a public repository.

#[path = "../tests/migration_support/sealed.rs"]
mod sealed;

fn main() {
    let mut args = std::env::args().skip(1);
    let (Some(work), Some(dest)) = (args.next(), args.next()) else {
        panic!("usage: sealed_release_fixture <empty work directory> <destination folder>");
    };
    let folder = sealed::write_release_folder(work.as_ref(), dest.as_ref());
    for name in [
        &folder.record,
        &folder.pack,
        &folder.manifest,
        &folder.wellness,
        &folder.activity,
    ] {
        let bytes = std::fs::metadata(std::path::Path::new(&dest).join(name))
            .expect("a file of the folder")
            .len();
        println!("{dest}/{name}: {bytes} bytes");
    }
}
