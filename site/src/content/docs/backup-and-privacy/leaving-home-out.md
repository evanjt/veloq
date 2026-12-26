---
title: Leaving home out
description: How to keep the start and end of your activities, where you live, out of a shared track.
sidebar:
  order: 6
claims:
  - says: With a home set and a radius, GPX and FIT files leave out every part of each track inside a displaced circle that holds the radius around home, and only the exported copy is shortened.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#PrivacyTrim
  - says: A library export of GPX or FIT files is trimmed the same way as a single share.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/tests/library_export.rs#a_fit_export_is_trimmed_by_the_privacy_radius_as_a_single_share_is
  - says: The decrypted and encrypted library exports are complete copies that keep the home location.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/tests/library_export.rs#a_decrypted_export_keeps_every_record_and_the_original_whole_under_a_privacy_radius
  - says: No backup carries the home coordinates; a backup carries a marker that a home was chosen, and the restore asks for it again.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/record_backup.rs#home_as_marker
  - says: A home that was chosen and is not held trims around where each track starts and stops.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#PrivacyTrim
  - says: With no radius chosen yet, each activity file leaves out its start and end.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export/privacy.rs#UNANSWERED_RADIUS_M
---

An activity that starts at your door shows your door. If you share the track, or post the file, that is where you live.

## Setting it

Under **{{label backup.sectionExport}}**, open **{{label settings.exportPrivacyRowTitle}}**.

{{walk backup-export}}

Veloq looks at where most of your activities start. If one place stands out, it offers it, and **{{label settings.exportPrivacyConfirm}}** takes it as home. Or tap the map to put home where it belongs. Then pick a radius. Veloq says how many of your activities that shortens before you rely on it.

{{walk backup-export-home}}

With **{{label settings.exportPrivacyTitle}}** on, GPX and FIT files leave out every part of a track inside a circle around home, wherever in the activity it falls. That circle is not centred on your door: it is shifted off it by between a third and a half of the radius and made wider by the same amount, so the radius you chose is always inside it and files shared over time do not pin down where home is. The shift is fixed by a secret kept on the device and changes when you move home. The map shows this circle, and the count of shortened activities is taken against it, including activities that pass home part-way. Only the exported copy is shortened. Nothing in your library changes, and your sections and times are measured on the full tracks.

## Leaving out the start and end without a home

The first time you share an activity, Veloq asks whether to leave the start and end out. If you choose that, each file leaves out the first and last 250 m of the track and no home is set. **{{label settings.exportPrivacyRowTitle}}** then reads that the start and end are left out, and **{{label settings.exportPrivacyTitle}}** is on. Turn it off to share whole files, with no home needed. Setting a home later trims around it instead. If you have not chosen yet, each activity file leaves out its start and end until you do, and the sheet says so. <!-- figure: the 250 m radius, UNANSWERED_RADIUS_M in persistence/export.rs -->

## What it covers

- GPX and FIT files, whether you share one activity or export many.
- The same files made from the Connect page, which says on its Export page whether a trim is set.

## What it does not cover

- The encrypted export and the decrypted export are whole copies. They keep your home location and your full tracks, because they are for moving or keeping your library, not for sharing.
- A backup. It never holds your home coordinates at all. It holds only a note that you chose one, and after a restore Veloq asks you to set it again.

## When an activity is too short to share

If trimming leaves too little of a track, Veloq says nothing is left to export instead of writing a file.
