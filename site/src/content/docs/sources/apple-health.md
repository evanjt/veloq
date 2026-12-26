---
title: Apple Health
description: Bringing workouts and, if you choose, wellness from Apple Health on an iPhone.
sidebar:
  order: 4
claims:
  - says: Apple Health brings activities and wellness from the health store on the phone.
    proof: src/features/settings/components/AddSourceSheet.tsx#DETAIL_KEY
  - says: Veloq reads from Apple Health and writes nothing to it.
    proof: src/features/health/lib/appleHealthAvailable.ts
  - says: Wellness from Apple Health is a switch of its own, which reads resting heart rate, HRV, sleep, body weight and steps into your wellness days.
    proof: src/i18n/locales/en-GB.json#wellnessDescription
  - says: Deleting a workout in the health app removes it from Veloq unless you have added to it.
    proof: src/i18n/locales/en-GB.json#healthDeleteRemoves
  - says: Adding Apple Health asks first whether sealed copies of its data may go to the backup storage you chose.
    proof: src/features/settings/lib/autobackup/healthNotice.ts
  - says: Apple Health is ranked among the wellness sources after intervals.icu, Garmin and Health Connect.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
---

On an iPhone, Apple Health is a source of its own. It holds workouts from your watch and from other apps, and Veloq reads them into the library with their routes, heart rate, power, cadence, speed and distance.

## Adding it

Add Apple Health from the **{{label sources.title}}** list on your account page, with **{{label feed.emptyLibrary.addSource}}**. Veloq asks before it asks the phone: sealed copies of your Apple Health data can go to the backup storage you chose, and nothing there can be read without your backup key. Then the phone asks which kinds of data to share. You can allow less, and Veloq reads only what you allow.

{{gallery sources-screen held}}

## Wellness is a second switch

Workouts come with the source. Wellness, meaning resting heart rate, HRV, sleep, body weight and steps, is a switch on the source's page, because many people already get those from Garmin or intervals.icu. With it on, Apple Health is one of the sources a wellness day can take a figure from, ranked after intervals.icu, Garmin and Health Connect. [Which figure wins](../advanced/which-figure-wins/) has the order.

## Each read is a job

While Apple Health is connected, the jobs list under Sync and downloads has a row called Reading your health data. Each read is one run in its history, with how many activities it added, changed or removed. If the wellness part of a read fails after the workouts came in, the run ends as partly done with its reason, and the source's page shows the same reason.

## Deleting a workout

Veloq reads, and writes nothing back. If you delete a workout in the health app it disappears from Veloq too, unless you have added to it. Removing the source is different: every workout stays.

See [removing a source](../removing-a-source/).
