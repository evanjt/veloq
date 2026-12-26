---
title: Experimental features
description: The six unfinished features behind a switch, what each adds, and what turning one on commits you to.
sidebar:
  order: 5
claims:
  - says: There are six experimental features, each off until turned on, and no switch turns them all on.
    proof: src/features/settings/lib/experimentalFeatures.ts#EXPERIMENTAL_FEATURES
  - says: A surface that belongs to a feature shows only while that feature is explicitly on.
    proof: src/features/settings/lib/experimental.ts#isExperimentalOn
  - says: The experimental page sits in the Developer group of Settings.
    proof: src/features/settings/components/DeveloperSection.tsx#DeveloperSection
  - says: Section correlations is a card on section pages, and its list chip needs a source that serves wellness.
    proof: src/features/routes/hooks/useWellnessLinksShown.ts#useWellnessLinksShown
  - says: Check Garmin in the background is a switch of its own, and the background check reads it.
    proof: modules/veloqrs/rust/veloqrs/src/push/garmin_check.rs#EXPERIMENTAL_FEATURE
  - says: The same switch lets Veloq send a Garmin watch the sections it is owed while Veloq is closed, and only to a watch that has taken sections before.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_sections.rs#owed_watches
  - says: Climbing bests is a section of the best efforts screen.
    proof: src/features/fitness/screens/BestEffortsScreen.tsx#ClimbingSection
  - says: Update activities from Garmin gates the swap, the stub update, the automatic swap and the upload of originals that change intervals.icu's copy.
    proof: src/features/settings/lib/experimental.ts#garminAccountShown
  - says: Read a watch over USB reads activities from a Garmin watch on a cable, on Android only, and never writes to the watch.
    proof: src/features/settings/components/WatchImportPage.tsx
  - says: Grade adjusted draws both directions of a running section or route on one plot.
    proof: src/features/routes/components/section/PerformanceChartPanel.tsx
---

Six features in Veloq are previews. They are off, they are hidden while they are off, and each is turned on by its own switch. This page is the one place they are described. The other pages leave them out and link here.

Open **{{label experimental.title}}** in the **{{label about.developer}}** group at the bottom of Settings. The row shows how many are on.

The page opens with a note: {{label experimental.previewNote}} A switch is a switch for that feature alone, and there is no master switch.

## What is behind a switch

### {{label experimental.sectionCorrelations.title}}

{{label experimental.sectionCorrelations.blurb}} Turning it on adds a card to section pages that sets wellness readings, such as sleep or resting heart rate, beside your speed on the section, and a chip on the sections list. The chip needs a source that serves wellness.

### {{label experimental.garminUpdate.title}}

{{label experimental.garminUpdate.blurb}} Four things change **your intervals.icu account** and so sit behind this switch: swapping a copy for Garmin's file, updating a stub activity, the automatic swap, and uploading original files. The Garmin connection itself, with its sign-in and its pull, is not behind it. Only a demo library keeps its Garmin screens behind the switch, since a demo has no Garmin to connect. With the switch on, the automatic swap shows as **{{label backgroundJobs.jobTitle.garminSwap}}** in the background jobs, with Pause, Resume and Run now.

### {{label experimental.garminBackgroundCheck.title}}

{{label experimental.garminBackgroundCheck.blurb}} It is off until you turn it on, and with no Garmin key the check says so and asks Garmin for nothing.

The same switch keeps your watch's sections fresh while Veloq is closed. Set a best on a Tuesday run, never open Veloq, and once the run is stored the phone sends the Veloq screen on your Garmin the new best to chase. It only reaches a watch that has already taken sections from the Veloq screen, it posts no notification, and with the watch out of reach it tries again later.

### {{label experimental.climbingBests.title}}

{{label experimental.climbingBests.blurb}} It adds a climbing section to the best efforts screen, for the sports that climb.

### {{label experimental.gradeAdjusted.title}} ({{label experimental.beta}})

{{label experimental.gradeAdjusted.blurb}} The charts of a running section or route get a view that puts both directions on one plot, as flat-equivalent pace.

### {{label experimental.usbWatch.title}}

{{label experimental.usbWatch.blurb}} Plug a Garmin watch in and the watch screen lists the activities your library lacks, ready to read. It has its own page: [a Garmin watch on a cable](../../../sources/garmin-watch-cable/).

## What turning one on commits you to

The note on the page says that by turning one on you accept that its data may be cleared in a future update, because these are previews. Each row has a link, {{label experimental.open}}, to where the feature shows. For section correlations and grade adjusted it is an example section from your library, and the row says so when nothing in your library shows the feature yet. For the others it is the Garmin screen, which both Garmin features open, and the best efforts screen. The watch feature has no link, since its screen shows only with a watch on the cable.

## Debug mode

Debug mode is not an experimental feature. It adds a developer dashboard and diagnostics on activity, section and route pages, and is unlocked by tapping the version line at the very bottom of Settings. [The Settings reference](../settings-reference/) says how.
