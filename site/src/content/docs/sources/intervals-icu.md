---
title: intervals.icu
description: What signing in with intervals.icu brings, how it stays up to date, and OAuth against an API key.
sidebar:
  order: 2
claims:
  - says: The intervals.icu source brings activities, wellness, fitness and form, the training calendar, and profile and zones.
    proof: src/features/settings/components/SourcesList.tsx#BRINGS_NOUNS
  - says: Signing in with intervals.icu asks for read access to activities, wellness, the calendar and settings, and asks for write access to activities when the first recording wants to upload, and for write access to the calendar when Keep my plan in step is turned on.
    proof: src/features/auth/constants.ts
  - says: Keeping the plan in step sends your own entries to the intervals.icu calendar only when its switch is on, and is described on its own page.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: An API key is checked with intervals.icu before it is kept.
    proof: src/features/auth/hooks/useApiKeyLogin.ts
  - says: Push notifications are available with an OAuth sign-in and not with an API key.
    proof: src/shared/app/source/index.ts#remotePush
  - says: A signed-in intervals.icu source shows a button to use an API key, or to sign in with intervals.icu instead, from its own page.
    proof: src/features/settings/components/SourcesList.tsx#useIntervalsKeySwitch
  - says: Fitness, fatigue, form and eFTP come from intervals.icu alone and stay blank without it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
  - says: Removing an OAuth intervals.icu source also ends Veloq's access at intervals.icu, for every phone using the account.
    proof: src/features/settings/components/SourcesList.tsx#endRemoteAccess
  - says: The temperature, feels-like and wind on an activity are the weather intervals.icu holds for it, and its activity streams carry them.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/endpoints.rs#DEFAULT_STREAM_TYPES
  - says: intervals.icu sends them with the activity, and the activity list says whether it holds weather for each one.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/wire.rs#ACTIVITY_FIELDS
  - says: Veloq asks no weather service and sends no position or time to get any.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/mod.rs#BASE_URL
  - says: An activity intervals.icu holds no weather for shows none, and a temperature from the device's sensor names the device.
    proof: src/features/activity/components/stats/useActivityStats.ts#fromWeather
  - says: The Conditions card's context reads Weather from intervals.icu when the temperature is intervals.icu's.
    proof: src/features/activity/components/stats/useActivityStats.ts#conditionParts
  - says: The background jobs page says the sync and the downloads bring the weather intervals.icu holds for each activity.
    proof: src/features/settings/components/BackgroundJobPage.tsx#Source
---

intervals.icu is the source with the most in it. Veloq has no account of its own and no server that holds your training: the sign-in connects the library on your phone to your intervals.icu account, and the activities are copied down to the phone.

## What it brings

Activities, wellness, fitness and form, the training calendar, and your profile and zones. The calendar is read whole and kept on the phone. What Veloq can send back to it, and when, is on [exchanging plans](../exchanging-plans/). Fitness, fatigue, form and eFTP are figures intervals.icu works out, so they stay blank without it. New activities arrive when intervals.icu pushes them, which needs the OAuth sign-in.

## Weather

The temperature, feels-like and wind on an activity are the weather intervals.icu holds for it. intervals.icu sends them with the activity, and Veloq copies them down with the rest. Veloq asks no weather service and sends no position or time to get any. An activity intervals.icu holds no weather for shows none.

On an activity, the Conditions card reads **{{label activity.stats.weatherFromIntervals}}** when the temperature is intervals.icu's. A temperature marked as your device's is the recording's own sensor, and the card names it that way.

The background jobs page gives the same answer for the sync and the downloads: **{{label backgroundJobs.page.source.weather}}**. See [background jobs](../../data/background-jobs/).

## Two ways to sign in

- **OAuth** is the usual way. You sign in on intervals.icu's own page, Veloq asks for read access to your activities, wellness, calendar and settings, and asks for write access to activities when the first recording wants to upload, and for write access to the calendar when you turn on **{{label planExchange.switch}}**. Read access is all it asks at sign-in. The exchange goes through a small relay that holds the app's secret and none of your data. It lets intervals.icu push alerts to the phone.
- **An API key** is a key you copy from your intervals.icu settings. Veloq checks it with intervals.icu before keeping it. It cannot receive push alerts.

Open the source from your **{{label sources.title}}** list to switch from one to the other. Which one you used is shown on the source's page.

{{gallery source-detail intervals}}

## When you delete an activity there

An activity you delete on intervals.icu is gone from the phone at the next sync, unless another source also holds it. Veloq keeps a history entry for it with its name, sport, start, distance and the reason it went. The entry stays after the activity is gone.

## Taking it off

Removing intervals.icu keeps every activity and figure it brought. An OAuth sign-in is also ended at intervals.icu, which signs out any other phone using the same account. See [removing a source](../removing-a-source/).

For what a source gives you that the others do not, see [what works without intervals.icu](../advanced/without-intervals-icu/).
