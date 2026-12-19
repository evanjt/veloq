---
title: The detection lab
description: How a computer tries section and route-grouping settings against one riding area before any of them is kept.
sidebar:
  order: 2
claims:
  - says: The lab offers the section settings or the route grouping, and the address holds the mode, the riding area and each value under trial.
    proof: web/connect/detectionLab.ts#labMode
  - says: The phone is asked for the riding areas, ranked by visits, and the first is chosen unless the address names another.
    proof: web/connect/detectionLab.ts#labArea
  - says: The lab is offered only when the phone lists every method it asks.
    proof: web/connect/detectionLab.ts#labListed
  - says: A section run is one slot on the phone, shared with its own preview screen, so a release while a run is in flight cancels it and starts another, and an answer about a superseded run changes nothing.
    proof: web/connect/detectionLab.ts
  - says: A value the engine would refuse is the held one.
    proof: web/connect/detectionLab.ts#trialOf
  - says: The before and after lists and the pairing of their sections come from the engine, and the page compares nothing.
    proof: web/connect/detectionLab.ts
  - says: Leaving the lab with values tried drops them, and keeping them asks first, because it analyses the whole library again.
    proof: web/connect/pages/DetectionLab.tsx
  - says: Detection is held while the phone finishes other work, and the lab says so and lifts by itself.
    proof: web/connect/pages/DetectionLab.tsx
---

The lab is where you can see what a detection setting would do before it does it. Changing a setting for real means the phone analyses the whole library again. The lab runs the same detection on one riding area and draws the result beside what you have now.

{{walk connect-detection-lab}}

## What it shows

**{{label connectPage.detectionLab.mode}}** picks what is tried: the section settings, or **{{label connectPage.detectionLab.modeGrouping}}**. **{{label connectPage.detectionLab.area}}** lists the places you ride most, each by name and visits, and the first is chosen until you pick another. **{{label connectPage.detectionLab.values}}** are sliders over the ranges the engine was run over, starting at the values the phone holds now.

In the sections mode, the map draws the sections the phone has now, and what the new values would change. The legend names the three things you can read from the colours: **{{label connectPage.detectionLab.legendRidden}}**, **{{label connectPage.detectionLab.legendMerged}}** and **{{label connectPage.detectionLab.legendDropped}}**. **{{label connectPage.detectionLab.changes}}** lists each section and what changes about it, or says **{{label connectPage.detectionLab.noChanges}}**

In the grouping mode the page counts the routes: **{{label connectPage.detectionLab.groupingNowThen}}**.

## How a trial runs

Releasing a slider starts a run on the phone, and the page shows its progress. The phone has one slot for a section run, and its own preview screen uses the same one. So releasing a slider while a run is going cancels that run and starts another, and an answer that arrives for the earlier run is dropped, so the map never draws a mix of two.

If the phone is running a preview of its own, the lab says **{{label connectPage.detectionLab.busy}}** If it is holding detection back while other work finishes, it says **{{label connectPage.detectionLab.held}}** and a preview that did not finish names the time it can run again.

The lab compares nothing itself. The engine builds the list before and the list after, and says which section pairs with which, so the lab and the phone's own preview agree.

A value you type that the engine would refuse is not tried; the lab keeps the one the phone holds.

## Keeping or leaving

**{{label settings.previewKeep}}** applies the values to the phone, after a confirmation that says what it costs: **{{label settings.previewKeepWarning}}** For the grouping it says **{{label settings.groupingKeepWarning}}** **{{label settings.previewDiscard}}** drops them. Leaving the page with values tried asks first, and the values are not kept.

What the values mean, and what each one does to the sections, is on [Tuning](../../../routes-and-sections/advanced/tuning/). The same trial runs on the phone under Settings, in the preview of sections.
