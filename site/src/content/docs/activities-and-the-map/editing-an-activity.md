---
title: Editing an activity
description: Changing the name, sport and effort, adding labels, exporting, hiding one from the heatmap, and what stays on your phone.
sidebar:
  order: 6
claims:
  - says: Edit details changes the name, sport, description and effort, and the changes stay on the phone and are never sent to the source.
    proof: src/features/activity/lib/activityEdit.ts
  - says: The edit sheet shows the day the activity was last edited, and lists each edit with what it was and who made it.
    proof: src/features/activity/screens/ActivityEditSheet.tsx
  - says: A name takes up to 200 characters and a description up to 10,000.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/activity/edits.rs
  - says: A label takes up to 40 characters, an activity carries up to 20, and case does not matter.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/activity/labels.rs
  - says: GPX needs a track, FIT needs a track, recorded samples or strength sets, and JSON and CSV need strength sets.
    proof: src/features/activity/lib/activityExportAvailability.ts
  - says: Hiding an activity from the heatmap leaves it in lists, totals and sections.
    proof: src/features/activity/components/ActivityOverflowMenu.tsx
  - says: There is no way to delete a single activity on the phone outside Debug mode.
    proof: src/features/activity/components/ActivityOverflowMenu.tsx
---

Everything here starts from the activity's **More options** menu. It holds edit, labels, export, create section, hide from the heatmap, and a link to the activity on intervals.icu when intervals.icu named it.

{{walk activity-more-options}}

## Edit details

Change the name, the sport, the description and the effort, from 1 to 10. A name can run to 200 characters and a description to 10,000.

Your changes stay on this phone. They survive a sync, and they are never sent back to the source. A field you leave the same as the source goes on following the source, so a rename on intervals.icu still reaches an activity whose name you did not touch. **Restore original** undoes your edit.

The sheet shows the day you last changed the activity. A sport a paired lift set is marked **set by pairing**, so you can tell it was not your choice. Under the form, **Changes** lists each edit with what it was and who made it: you, a linked computer, or a pairing.

{{walk activity-edit}}

## Labels

Type a label or pick one the library already has. They are yours, they live on this phone, and they appear as chips in the feed's filters. A label takes up to 40 characters, an activity carries up to 20, and capitals do not matter. Tags from intervals.icu are not read in as labels.

{{walk activity-labels}}

Renaming or removing a label across the whole library is only possible from Veloq Connect, the page you reach from a computer. See [Connect](../../connect/).

## Export

An activity can be saved as:

| Format | Needs |
|---|---|
| GPX | a track |
| FIT | a track, recorded samples, or strength sets |
| JSON, CSV | strength sets |

A format the activity cannot make is greyed, with the reason beside it.

{{walk activity-export}}

## Create a section

**Create section** puts the activity on the map: tap where the section starts, tap where it ends, and save. See [routes and sections](../../routes-and-sections/).

## Hide from the heatmap

Hide an activity from the heatmap and it stays in your lists, your totals and your sections. It is only left off the glow. Settings, then Maps, lists what you have hidden, each with a button to show it again.

{{walk settings-maps}}

## Deleting

There is no delete for one activity in the app, nor over a linked computer. What exist are hiding one from the heatmap, leaving it out of a route, and deleting the whole library. See [deleting](../../backup-and-privacy/deleting/).
