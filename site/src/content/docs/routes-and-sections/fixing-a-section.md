---
title: Fixing a section
description: Rename, trim, merge, switch off, and what each one does to your times.
sidebar:
  order: 4
claims:
  - says: A trim must keep at least five points of the section's line.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/editing.rs#trimmed_line
  - says: A merge rebuilds the kept section's passes against its own line over the activities of both sections.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/merging.rs
  - says: A merge can leave out activities that never pass over the kept line, and the preview lists them before anything is written.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/merging.rs#merge_preview
  - says: A section can be switched off and back on.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/editing/enabled.rs
  - says: Finding sections again leaves trimmed, accepted and switched-off sections as they are.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/mod.rs#is_user_defined
---

Detection gets most sections right and a few wrong. Every fix below is yours to make and yours to undo.

## Rename

Tap **{{label sections.renameTitle}}** and type a name you will recognise.

{{walk section-rename}}

## Trim

Drag the start and end handles to cut the section where you want it. A trim has to keep at least {{fact sections.minTrimPoints}} points of the line, or it is refused. A trimmed section is a different stretch of road, so its times are measured over the new line.

{{walk section-trim}}

## Merge

Two sections that are really one road can be joined. When a section has a similar one nearby, its page shows a notice saying so. Tap the notice and the **{{label sections.mergeSections}}** sheet opens. Pick the other section. Veloq rebuilds the kept section over the activities of both.

{{gallery merge-confirm candidates}}

Before it writes anything, the preview lists the activities a merge would leave out. Those are activities with no pass over the kept line. The activity stays in your library. It is just not counted on that section.

## Switch off

A section you do not want can be switched off, and switched back on later. Open the section's menu and choose **{{label sections.removeSection}}**.

{{walk section-switch-off}}

## When a fix does not stick

Finding sections again is a separate action, **{{label settings.reanalyzeSections}}**. It leaves alone the sections you have trimmed or switched off.

{{walk detection-rescan}}
