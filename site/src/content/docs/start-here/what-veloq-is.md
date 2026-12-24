---
title: What Veloq is
description: What Veloq does with your activities, what it keeps, and where it keeps it.
sidebar:
  order: 1
claims:
  - says: The library is one database file in the app's own storage, and no Veloq server holds training data.
    proof: src/shared/native/engine.ts
  - says: The only Veloq server pieces are a sign-in relay at auth.veloq.fit and push device tokens.
    proof: src/features/auth/constants.ts#OAUTH
  - says: Sections and routes are found on the phone from tracks already in the library.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs
  - says: The app runs on Android and iOS at or above the stated versions.
    proof: app.json
---

Veloq reads your activities and shows them back in more detail than the place they came from does. It draws them on a map, counts the time in each zone, and notices the roads and climbs you keep coming back to. Load, fitness, fatigue and form come from intervals.icu, so without an intervals.icu account they are not shown.

It is built around one idea: the numbers are yours, and they live on your phone.

## What it keeps

Everything goes into a **library**, one database file inside the app's own storage. Activities, wellness, sections, settings and the sums done on them are all in it. There is no Veloq account and no Veloq server holding your training. Two small pieces are hosted: the relay that finishes an intervals.icu sign-in (it holds the app's secret, not your data), and the push tokens that let notifications find your phone.

Sections and routes are worked out on the phone too, from tracks you already have. See [routes and sections](../../routes-and-sections/).

## Where the activities come from

A library can be filled from more than one place, and none of them is compulsory:

- **intervals.icu**, the richest source. Veloq is not affiliated with it. It brings the planned calendar, your profile and its own figures.
- **A Garmin key**, for Garmin's activities without an intervals.icu account.
- **Files** you import: FIT, GPX, TCX and whole-account exports.
- **Health Connect** or **Apple Health**, where the phone offers them.
- **Recording** an activity in Veloq itself.

The next page, [ways in](../ways-in/), takes you through the choices.

## What it needs

Veloq runs on Android {{fact os.androidMin}} and later, and on iOS {{fact os.iosMin}} and later.

## What to read next

If you want to look before you leap, try [the demo](../the-demo/). If you know what you want, go to [ways in](../ways-in/).
