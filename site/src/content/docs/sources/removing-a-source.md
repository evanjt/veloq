---
title: Removing a source
description: What removing one source stops, what it keeps, and the one thing it deletes.
sidebar:
  order: 6
claims:
  - says: Removing a source disables its row and stamps it rather than deleting it, so adding it back is the same row, and it touches no row of any other table.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
  - says: The removal asks once, says every activity and figure it brought stays and still counts in sections, records and the heatmap, and then lists what stops, what is hidden, what is refused and how its activities are held.
    proof: src/features/settings/lib/sourceRemoval.ts#removalLines
  - says: The things that can stop are planned workouts, search, uploads, alerts, how you felt, and weather and other activity figures.
    proof: src/features/settings/lib/sourceRemoval.ts#stoppedWords
  - says: Recordings waiting to upload are refused when intervals.icu is removed.
    proof: src/features/settings/lib/sourceRemoval.ts
  - says: Removing the Garmin source deletes the Garmin key from the phone, and removing the intervals.icu OAuth source also ends Veloq's access at intervals.icu.
    proof: src/features/settings/lib/sourceRemoval.ts#withRemovalEffects
  - says: A removed source stays in the list with its activities kept, and adding it back goes through the add sheet.
    proof: src/i18n/locales/en-GB.json#removedKeeps
---

You can take a source off at any time, one at a time. The library is on your phone, so removal changes what the library keeps receiving, not what it already holds.

## What stays

Every activity and figure the source brought stays and still counts in your sections, records and heatmap. Removing intervals.icu does not take your activities off the phone, and removing Garmin does not take your Garmin activities off it.

## What the confirmation tells you

{{gallery source-detail intervals}}

The source's page has a row, **{{label sources.remove}}**, that removes it. It asks once and lists, for that source:

- what stops: planned workouts, search, uploads, alerts, how you felt, and weather and other activity figures, where they come from that source alone
- planned workouts from today on, which are no longer drawn until you add intervals.icu again. Days already past keep what was planned for them, and the received events stay stored on the phone
- recordings waiting to upload, which are refused
- how many activities another source also holds, and how many are in no other and stay on the phone
- keeping the plan in step, which stops. Your own entries stay, and so do the events already sent. Nothing is removed on intervals.icu
- the profile details and thresholds it supplied, the only things deleted

Removing Garmin also deletes the key from the phone. The key keeps working at Garmin until you delete it there. Removing an intervals.icu OAuth sign-in also ends Veloq's access at intervals.icu, which signs out other phones using the account. If intervals.icu cannot be reached to end it, Veloq says so and you can remove the access in intervals.icu's settings.

## Adding it back

A removed source stays in the list marked as removed, with its activities kept. Choosing it opens the add sheet, and adding it again reuses the same row. Garmin needs a new key.

## Health stores

Removing Health Connect or Apple Health keeps its workouts. Deleting a workout in the health app, by contrast, removes it from Veloq unless you have added to it.

A watch on a cable is not a source you add or remove. Turn **{{label experimental.usbWatch.title}}** off in the experimental page to stop it, and what it brought stays, as with any file. See [a Garmin watch on a cable](../garmin-watch-cable/).

For what each source gives you, see [intervals.icu](../intervals-icu/), [Garmin](../garmin/), [files](../files-and-whole-exports/), [Apple Health](../apple-health/) and [Health Connect](../health-connect/).
