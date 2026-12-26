---
title: Health Connect
description: Bringing workouts and wellness from the apps on an Android phone through Health Connect.
sidebar:
  order: 5
claims:
  - says: Health Connect brings activities and wellness from apps on the phone.
    proof: src/features/settings/components/AddSourceSheet.tsx#DETAIL_KEY
  - says: Health Connect shares the last 30 days with Veloq unless past data is allowed, and the source's page says so.
    proof: src/i18n/locales/en-GB.json#historyLimit
  - says: The history grant is changed in the phone's settings, and Veloq reads it again when you return to the app.
    proof: src/features/settings/components/SourcesList.tsx#healthConnectHistoryHeld
  - says: Veloq declares read permissions for Health Connect and no write.
    proof: src/features/health/index.ts
  - says: Deleting a workout in the health app removes it from Veloq unless you have added to it.
    proof: src/i18n/locales/en-GB.json#healthDeleteRemoves
  - says: Health Connect is ranked among the wellness sources after intervals.icu and Garmin, and before Apple Health.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
---

On Android, Health Connect is where the apps on your phone put their workouts and daily figures. Veloq reads from it as one source, so an activity recorded by a watch app or a cycling app can reach the library without an account.

## Adding it

Add Health Connect from the **{{label sources.title}}** list on your account page, with **{{label feed.emptyLibrary.addSource}}**. Veloq asks first whether sealed copies of its data may go to your backup storage, then Android asks which kinds of data to share. If access is not given, the source page says so and points you to the phone's settings. Veloq reads only and declares no write.

{{gallery sources-screen held}}

## Thirty days, unless you allow more

By default Health Connect shares the last 30 days. The source's page says so while that is the limit. Allow past data in the phone's settings and return to Veloq, which reads the grant again, and the older history comes in.

## Each read is a job

While Health Connect is connected, the jobs list under Sync and downloads has a row called Reading your health data. Each read is one run in its history, with how many activities it added, changed or removed. If the wellness part of a read fails after the workouts came in, the run ends as partly done with its reason, and the source's page shows the same reason.

## Deleting a workout

If you delete a workout in the health app it disappears from Veloq too, unless you have added to it. Removing the source is different: every workout stays.

## With other sources

A day's wellness figures can come from Health Connect when intervals.icu and Garmin have none, and before Apple Health and files. See [which figure wins](../advanced/which-figure-wins/), and [removing a source](../removing-a-source/).
