---
title: A tour of Connect
description: The frame of the Connect page, the pages in it, what it can do that the phone cannot, and what is only on the phone.
sidebar:
  order: 3
claims:
  - says: The sidebar groups the pages as Training, Analysis and Strength, with Library and Settings at the foot.
    proof: web/connect/pages.ts
  - says: Every page, filter and selection has its own address, so Back, bookmarks and copied links work.
    proof: web/connect/router.ts
  - says: Saved views are kept on the phone, so every linked browser sees them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/saved_views.rs
  - says: The page keeps a copy that anyone who can use that browser can read, and draws pages it already holds without the phone, dated as of the last sync.
    proof: web/connect/copy.ts
  - says: Every edit offers undo in a toast.
    proof: web/connect/ui/Toast.tsx
  - says: Maps, Summary card, Notifications and Backup show on the computer and do not change there.
    proof: web/connect/settings.ts
  - says: Each chart can be viewed as a table, saved as a CSV or saved as an image.
    proof: web/connect/charts/ChartToolbar.tsx
---

Connect is Veloq on a wide screen, reading the library on your phone. This page is a map of it. [Linking a computer](../linking-a-computer/) comes first if you have not done it.

{{walk connect-frame}}

## The frame

Down the left is the sidebar, in groups. **Training** holds Activities, Calendar, Map, Routes and Sections. **Analysis** holds Fitness, Volume, Curves, Zones, Periods, Explore and Insights. **Strength** holds Strength, Exercises and Workouts. Library and Settings sit at the foot, and a Live session shows in the top bar only while the phone is recording one.

Along the top are search, the connection chip, and an account menu with language, theme, text size, the copy switch and one to turn single-key shortcuts off. Press `Ctrl K` (`⌘ K` on a Mac) for the command palette, and `?` for the keys. Each page has a short key too, listed in [keyboard shortcuts](../advanced/keyboard-shortcuts/).

Every page, filter and selection is in the address, so Back works, a bookmark returns you to the same filtered table, and a copied link opens the same view in another linked browser.

## What a wide screen adds

- **Activities** is one table of everything, with filters for sport, distance, time and more, columns you choose and resize, totals, and grouping by label. Select rows to compare, label, hide from the heatmap or export them.
- **Compare** puts two or more activities, sections or exercises over one set of axes.
- **Fitness, Volume, Curves, Zones and Periods** take a date range and draw it larger than a phone can. Periods sets two ranges side by side.
- **Explore** plots any figure against any other and fits a line. [The analysis pages](../advanced/the-analysis-pages/) say how.
- **Sections** and **Routes** have the lists and the editing. A section's page keeps its history under the {{label connectPage.sections.history}} tab, and a route's page ends with its own, a page at a time. A section that has gone still shows its history, and an activity's change link opens it at that entry. The [detection lab](../advanced/the-detection-lab/) tries section settings on a map before you keep them.
- **Workouts** builds a saved strength workout with a keyboard.

Views you save are kept on the phone, so every linked browser sees them.

## Charts and tables as files

Each chart has a menu to view it as a table, save the CSV, or save an image. A table saves the columns you can see.

## Changing things

Edits made here are made on the phone. Where a change can be taken back, its toast offers undo, and `Ctrl Z` takes back the latest. A change needs the phone: if Veloq is not open and in front of you, the page says so and waits. Reading works without it.

## Background jobs

Library lists every job the phone runs, under its group. Each row shows the job's state, what it waits on and its last run. A computer you linked with the edit right also gets the buttons the phone offers for that job, such as Pause and Run now. Cancelling a backup or a section run asks first, as the phone does. A computer linked to read only sees the list and no buttons.

## What stays on the phone

Some settings are read here and changed on the phone: maps, the summary card and notifications, and the backup page only reports. Sensors, recording, your account, backup and restore and clearing the cache are phone-only. There is no way to delete a single activity, here or on the phone outside a debug panel. Hiding it from the heatmap, leaving it out of a route and deleting the whole library are the options that exist.

## Working without the phone

With the copy on, pages already held open without the phone and say **As of** with the time. A page not held says it needs your phone. [Linking a computer](../linking-a-computer/) says how to turn the copy off.
