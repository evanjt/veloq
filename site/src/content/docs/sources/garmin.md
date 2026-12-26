---
title: Garmin
description: Reading your Garmin activities and wellness with a key you make in Garmin Connect, alone or beside intervals.icu.
sidebar:
  order: 3
claims:
  - says: The Garmin source brings every activity back to your first, and your wellness, and needs a key you make in Garmin Connect.
    proof: src/features/settings/components/AddSourceSheet.tsx#DETAIL_KEY
  - says: The key is kept on the phone and sent only to Garmin, never to Veloq's server.
    proof: src/features/settings/components/GarminConnector.tsx
  - says: A Garmin key needs no intervals.icu account.
    proof: src/shared/app/source/index.ts#SOURCES
  - says: Garmin is checked for new activities when the app opens, and by a pull in the background.
    proof: src/features/settings/components/SourcesList.tsx#UPDATES_KEY
  - says: A Garmin key added beside an intervals.icu sign-in never replaces it.
    proof: src/features/auth/components/GarminSetupHost.tsx
  - says: Activities intervals.icu does not have are kept in the library and shown in the lists, and do not change the fitness figures.
    proof: src/i18n/locales/en-GB.json#feedHintIntervals
  - says: When intervals.icu and Garmin hold activities on the same days but almost none match, the Sources list warns that each activity can show twice.
    proof: src/i18n/locales/en-GB.json#overlapTitle
  - says: Removing Garmin deletes the key from the phone, and the key keeps working at Garmin until you delete it there.
    proof: src/features/settings/lib/sourceRemoval.ts#withRemovalEffects
  - says: An activity deleted on Garmin stays in the library.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
---

Some Garmin activities never reach intervals.icu, and some arrive without their data. A Garmin key lets Veloq read them from Garmin directly. It brings every activity back to your first, and your wellness.

## Making the key

You make the key in Garmin Connect. Veloq's Garmin sheet links to the page, takes the key you paste, and says at once whether Garmin accepted it, whether it was copied whole, and whether it can read your activities. The key stays on the phone and goes only to Garmin. Use it within Garmin's terms.

## On its own, or beside intervals.icu

It needs no intervals.icu account. If you also sign in with intervals.icu, the key is added beside it and never replaces it, so intervals.icu's alerts and calendar stay on. Activities intervals.icu does not have are kept in your library and shown in your lists, but do not change the fitness figures. If both hold activities on the same days but almost none match, the Sources list warns that each activity can show twice.

## When it updates

Garmin sends no push. Veloq pulls when the app opens and on refresh, and in the background, so an activity from this morning is there when you open the app and not the second it ends. A first pull walks back a month at a time and can take a while. You can pause it from its page under Background jobs, and Resume carries on from the month it reached. A pause holds until you lift it, and refresh does not lift it. Cancel run ends the pass in flight without a pause. If Garmin refuses the key, the page offers Open the Garmin page, where you replace it. The detail is in [how sync works](../advanced/how-sync-works/).

## Taking it off

Removing Garmin deletes the key from the phone and keeps every activity it brought. You will need a new key to connect again, and the old one keeps working at Garmin until you delete it there. An activity you delete on Garmin is not removed from Veloq. See [removing a source](../removing-a-source/).
