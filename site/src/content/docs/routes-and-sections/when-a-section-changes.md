---
title: When a section or route changes
description: Why a line moves, splits, merges or leaves, why it can take a few activities, and how to read what changed.
sidebar:
  order: 5
claims:
  - says: A line that moves a little sideways, with its ends close to where they were, is redrawn at once. A larger move waits until several activities in a row draw it there.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#RECUT_SIDEWAYS_M
  - says: A section that is no longer found is dissolved only after the same run of activities, so one activity cannot make it leave.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#DEFAULT_K
  - says: A longer cut that leaves off more than a set share of a section's activities is separate ground, and splits off.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#SPLIT_SHED_SHARE
  - says: When two sections turn out to be the same ground, one takes the other over, and a much shorter section does not take a much longer one's ground.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/identity.rs#MERGE_SIZE_RATIO
  - says: A section that left keeps its ground for a number of arrivals, and ground that forms again within it comes back as the same section.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#TOMBSTONE_HORIZON_STEPS
  - says: A re-cut recalculates the record when the old best time was set over a different extent.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/history.rs#KIND_PR_REBASED
  - says: Putting a stored version back pins it, and the pin stays until the athlete lets go of it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/history.rs#KIND_REVERTED
  - says: The Sections tab of an activity shows the newest change that names the activity under the section's row, and the changes of sections with no row below the list.
    proof: src/features/activity/components/ActivitySectionsSection.tsx
  - says: A change on an activity opens the section's history at that entry, which stays marked.
    proof: src/features/routes/screens/SectionHistoryCard.tsx
  - says: A section that merged or dissolved keeps its history, and its page points to the section that took over.
    proof: src/features/routes/screens/SectionHistoryCard.tsx
  - says: A route's history records activities joining and leaving, taking in and merging into other routes, splitting and dissolving.
    proof: modules/veloqrs/rust/veloqrs/src/migrations/m20261224_160832_route_history.sql
---

Your sections are not drawn once and left. Every new activity is more evidence, and now and then the evidence says a line was drawn a little wrong. Veloq redraws it and writes down why.

## What makes a section change

- **A line moves.** New activities lie a little beside the old line, so the line is drawn again over them. The section is the same section on slightly different ground.
- **A section splits.** A longer cut is a redraw only while it keeps the section's activities. When it would leave off more than {{fact sections.splitShedPercent}} percent of them, it is separate ground and splits off as a section of its own.
- **Two sections merge.** Two lines turn out to be one piece of ground. One takes over and the other is retired into it. A much shorter section never takes over a much longer one's ground.
- **A section leaves.** The ground stops being found, so the section is dissolved.

You can also change a section yourself, and that is in its history too. [Fixing a section](../fixing-a-section/) covers those.

## Why it takes several activities

One odd activity should not redraw your sections. A line that shifts up to {{fact sections.sidewaysWaitMetres}} metres sideways, with its ends moving less than {{fact sections.endWaitMetres}} metres, is redrawn at once. Anything bigger waits until {{fact sections.changeConfirmations}} activities in a row ask for it. A section that stops being found is dissolved only after the same run.

So a change shows up a few activities after the first sign of it. Sync a library all at once and it ends on the same lines as one synced ride by ride.

## Where a change shows

Open an activity and tap the **{{label activityDetail.tabs.sections}}** tab. A section whose line changed around that activity says so in one line under its row. A section with no row on the activity lists its change in the **{{label sectionHistory.changesTitle}}** card below the list.

Tap a change to open the section's **{{label sectionHistory.title}}**. The entry you came from is marked, and the page scrolls to it. You can reach the same page from a section's menu.

{{walk activity-section-change}}

An activity was around a change. It did not cause one, so the line says what happened to the section and not who did it.

## Reading before and after, and pinning a line

Each entry says what changed and, when it can, why: the ends now sit where most of your activities turn back, or a stretch was dropped because few activities cover it. Under it, the activities that came after the change are listed.

A re-cut entry has a **{{label sectionHistory.beforeAndAfter}}** button. It draws the old line and the new one alone on the map, so you can see where they part. An entry with one line has **{{label sectionHistory.showOnMap}}** instead.

A re-cut can move the record. When the old best time was set over a different extent, the record is worked out again for the section's current start and end, and the entry says so. Runs of tiny redraws that moved nothing are folded into one muted line, as [Reading a section](../reading-a-section/) describes.

**What a pin holds.** The history keeps stored versions of the line. **{{label sectionHistory.revert}}** puts one back and asks first. The section is then pinned to that line, and detection leaves it there until you tap **{{label sectionHistory.unpin}}**. Unpinning is recorded in the history too, and detection draws the line again from then on.

{{walk section-history}}

## Where sections go when they leave

A section that merged or dissolved is not deleted. Its page opens on its history, which says what became of it. A merged section points to the one that took it over, and a section with a stored line can be restored. When ground forms again within {{fact sections.returnArrivals}} arrivals of a section leaving, it comes back as that same section, with its name and history.

Sections an app update replaced are kept too. They are listed under **{{label sectionHistory.seeRetired}}**, in the settings for routes and sections, and restoring one puts it back as it was.

{{walk settings-routes-and-sections}}

## Routes

A route is a group of whole activities, so its changes are about who is in it. Its history says when an activity joined or left, when the route took in another route or merged into one, when a route split off it, when its reference activity moved and when it dissolved. A joining activity shows how closely it matched. [How routes are matched](../advanced/how-routes-are-matched/) has the rule.

A route that merged away keeps its history, and its page points to the route that took it in. Open a route's history from its page, the same way as for a section.
