---
title: What works without intervals.icu
description: What each way of signing in can do, and what needs an intervals.icu account.
sidebar:
  order: 3
claims:
  - says: Each way of signing in is one of intervals.icu with OAuth, intervals.icu with an API key, a Garmin key, imported files alone, or the demo.
    proof: src/shared/app/source/index.ts#SOURCES
  - says: Only the intervals.icu sign-ins have pages of their own to send you to.
    proof: src/shared/app/source/index.ts#links
  - says: A push token is registered only with an OAuth sign-in, since the server proves the athlete with an OAuth token alone.
    proof: src/shared/app/source/index.ts#remotePush
  - says: The phone announces an activity that arrives without your action where a source delivers activities in the background, which is an intervals.icu push or a Garmin pull.
    proof: src/shared/app/source/index.ts#localNotify
  - says: An OAuth grant carries scopes, so writing needs a write scope it may lack.
    proof: src/shared/app/source/index.ts#scoped
  - says: A new recording stays on the device when no credential that can upload is held, when the grant has no write permission, or when you turned automatic upload off.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/recording_destination.rs#FfiKeptReason
  - says: Soreness, fatigue, stress, mood and motivation come from intervals.icu alone, and fitness, fatigue, form and eFTP come from intervals.icu alone, blank without it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
  - says: A library of imported files has no account, no credential and no connector.
    proof: src/shared/app/source/index.ts#files
---

You do not need an intervals.icu account to use Veloq. The library is on the phone, and a Garmin key, activity files, activities you record and the phone's own health store can each fill it. What changes without an account is what the account was doing for you.

## What each way in can do

| | Opens its own pages | Push notifications | Activities announced when they arrive | Writing needs a scope |
|---|---|---|---|---|
| {{label settings.authOAuth}} | {{fact sources.oauth.sitePages}} | {{fact sources.oauth.remotePush}} | {{fact sources.oauth.localNotify}} | {{fact sources.oauth.scoped}} |
| {{label settings.authApiKey}} | {{fact sources.apiKey.sitePages}} | {{fact sources.apiKey.remotePush}} | {{fact sources.apiKey.localNotify}} | {{fact sources.apiKey.scoped}} |
| {{label settings.authGarmin}} | {{fact sources.garmin.sitePages}} | {{fact sources.garmin.remotePush}} | {{fact sources.garmin.localNotify}} | {{fact sources.garmin.scoped}} |
| {{label filesSource.authLabel}} | {{fact sources.files.sitePages}} | {{fact sources.files.remotePush}} | {{fact sources.files.localNotify}} | {{fact sources.files.scoped}} |
| {{label settings.authDemo}} | {{fact sources.demo.sitePages}} | {{fact sources.demo.remotePush}} | {{fact sources.demo.localNotify}} | {{fact sources.demo.scoped}} |

The table is read from the code when this site is built.

Each source you hold is a row on the account page. A Garmin key alone looks like this, with the other ways in left to add:

{{gallery sources-list added-source}}

## Garmin and intervals.icu together

Both can be connected at once, from the first screen with **{{label login.startBoth}}** or later from the Garmin connector. The Garmin key is added beside the intervals.icu sign-in and never replaces it. Which source each kind of figure is tried from, in order, is in [which figure wins](../which-figure-wins/).

With both connected, the intervals.icu push is the alert, and the Garmin pull fills in activities that have not arrived yet. The first screen lists what each start brings.

## What it means

- **Pages.** Only the two intervals.icu sign-ins have a site of their own to send you to. A Garmin key, files and the demo have none.
- **Push.** Push notifications need an OAuth sign-in, because the server proves who you are with an OAuth token alone. An API key cannot register one.
- **Activities announced.** Where a source delivers activities in the background, the phone itself announces a new one. That is an intervals.icu push, which an OAuth sign-in has and an API key does not, or a Garmin pull. It needs no token.
- **Writing.** An OAuth sign-in carries scopes, so sending an activity up needs a write scope you may not have granted.

## Recording without an account

An activity you record is stored on the phone whatever you signed in with. It goes to intervals.icu only when there is a credential that can upload, the grant allows writing, and automatic upload is on. Otherwise it stays on the device. How uploads retry is in [how sync works](../how-sync-works/).

## Figures

Without intervals.icu, load, fitness, fatigue, form, ramp rate and eFTP are blank. See [which figure wins](../which-figure-wins/). The five self-report values (soreness, fatigue, stress, mood and motivation) have no other source, so a day shows none of them. [Whose number it is](../../../fitness/whose-number-it-is/) lists what a library without intervals.icu still shows.

## What stays the same

Routes and sections, the map and the charts are worked out on the phone from the activities in the library, so they do not depend on where the activities came from.
