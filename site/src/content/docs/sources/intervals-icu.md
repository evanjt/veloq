---
title: intervals.icu
description: What signing in with intervals.icu brings, how it stays up to date, and OAuth against an API key.
sidebar:
  order: 2
claims:
  - says: The intervals.icu source brings activities, wellness, fitness and form, the training calendar, and profile and zones.
    proof: src/features/settings/components/SourcesList.tsx#BRINGS_NOUNS
  - says: Signing in with intervals.icu asks for read access to activities, wellness, the calendar and settings, and asks for write access to activities when the first recording wants to upload.
    proof: src/features/auth/constants.ts
  - says: An API key is checked with intervals.icu before it is kept.
    proof: src/features/auth/hooks/useApiKeyLogin.ts
  - says: Push notifications are available with an OAuth sign-in and not with an API key.
    proof: src/shared/app/source/index.ts#remotePush
  - says: A signed-in intervals.icu source shows a button to use an API key instead, or OAuth instead, from its own page.
    proof: src/features/settings/components/SourcesList.tsx#useIntervalsKeySwitch
  - says: Fitness, fatigue, form and eFTP come from intervals.icu alone and stay blank without it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
  - says: Removing an OAuth intervals.icu source also ends Veloq's access at intervals.icu, for every phone using the account.
    proof: src/features/settings/components/SourcesList.tsx#endRemoteAccess
---

intervals.icu is the source with the most in it. Veloq has no account of its own and no server that holds your training: the sign-in connects the library on your phone to your intervals.icu account, and the activities are copied down to the phone.

## What it brings

Activities, wellness, fitness and form, the training calendar, and your profile and zones. Fitness, fatigue, form and eFTP are figures intervals.icu works out, so they stay blank without it. New activities arrive when intervals.icu pushes them, which needs the OAuth sign-in.

## Two ways to sign in

- **OAuth** is the usual way. You sign in on intervals.icu's own page, Veloq asks for read access to your activities, wellness, calendar and settings, and asks for write access only when the first recording wants to upload. The exchange goes through a small relay that holds the app's secret and none of your data. It lets intervals.icu push alerts to the phone.
- **An API key** is a key you copy from your intervals.icu settings. Veloq checks it with intervals.icu before keeping it. It cannot receive push alerts.

Open the source from your **{{label sources.title}}** list to switch from one to the other. Which one you used is shown on the source's page.

{{gallery source-detail intervals}}

## When you delete an activity there

An activity you delete on intervals.icu is gone from the phone at the next sync, unless another source also holds it. Veloq keeps a history entry for it with its name, sport, start, distance and the reason it went. The entry stays after the activity is gone.

## Taking it off

Removing intervals.icu keeps every activity and figure it brought. An OAuth sign-in is also ended at intervals.icu, which signs out any other phone using the same account. See [removing a source](../removing-a-source/).

For what a source gives you that the others do not, see [what works without intervals.icu](../advanced/without-intervals-icu/).
