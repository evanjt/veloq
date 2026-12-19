---
title: Ways in
description: Every way to get your activities into Veloq, and what each one gives you.
sidebar:
  order: 2
claims:
  - says: The sign-in screen offers intervals.icu, starting without an account, importing from a computer, the demo, and under "Other ways to sign in" a restore, an API key and a Garmin key.
    proof: src/features/auth/screens/LoginScreen.tsx
  - says: Starting without an account opens a library filled from files, and wipes nothing already on the phone.
    proof: src/shared/app/AuthStore.ts#enterFilesMode
  - says: An API key is checked with intervals.icu before it is kept.
    proof: src/features/auth/hooks/useApiKeyLogin.ts
  - says: Signing in with intervals.icu asks for read access to activities, wellness, the calendar and settings, and asks for write access to activities when the first recording wants to upload.
    proof: src/features/auth/constants.ts
  - says: Signing in to an account over a library with the same identity adopts it, and signing out keeps the library on the phone.
    proof: src/features/auth/lib/accountChange.ts
  - says: Import takes FIT, GPX and TCX files, each also gzipped, and skips files already in the library.
    proof: modules/veloqrs/rust/veloq-import/src/walk.rs
---

The first screen offers several doors. They all end up in the same place, a library on your phone, and they differ in what keeps it topped up. You can add more sources later, so the first choice is not a marriage.

## The two starts

**{{label login.loginWithIntervals}}** is the one with the most in it. New activities arrive by themselves, with your wellness figures, the planned calendar and intervals.icu's own numbers. Veloq asks for read access to your activities, wellness, calendar and settings, and asks again for write access only when the first recording wants to upload. The code exchange goes through `auth.veloq.fit`, a small relay that holds the app's secret and none of your data. It needs a network. No account yet? **{{label login.createAccount}}** opens intervals.icu's sign-up page.

**{{label login.startWithoutAccount}}** is the one with nothing to sign up to. It opens an empty library and takes you to the file import, so you can bring in what you already have. Everything on your phone works from there: sections, routes, fitness, backups and recording. What you give up is the automatic arrival of new activities, since nothing is feeding the library.

The screen puts the two side by side, **{{label login.compareIntervalsTitle}}** and **{{label login.compareLocalTitle}}**, so you can choose with the trade-off in front of you.

## Bringing files in

Start without an account lands on **{{label importCollection.title}}**, which you can also reach from Settings, under **{{label settings.groupKeeps}}**.

{{walk settings-import}}

It takes FIT, GPX and TCX files, each also gzipped, singly, as an archive or as a whole folder. Files already in the library are skipped. Veloq reads whole-account exports too.

## From a computer

**{{label login.importFromComputer}}** also starts without an account, but opens **{{label remoteLink.title}}**: a way to link a computer's browser to the phone and send activities across. The page for it is under [Connect](../../connect/).

{{walk settings-linked-devices}}

## Other ways to sign in

Under **{{label login.otherWays}}** sit three more:

{{walk sign-in-other-ways}}

- **{{label backup.restoreFromBackup}}** brings back a library from a Veloq backup. See [backup and privacy](../../data/).
- **{{label login.useApiKey}}** signs in to intervals.icu with a key you copy from its developer settings. Veloq checks it with intervals.icu before keeping it. It is the way in when OAuth will not work, with one cost: no push notifications.
- **{{label login.useGarminOnly}}** takes a key you make in Garmin Connect, and brings in your Garmin activities with no intervals.icu account.

Health Connect on Android and Apple Health on iPhone are not on the sign-in screen. Add them afterwards from **{{label settings.account}}**.

## Already have a library?

Signing out keeps your library on the phone, and signing in again as the same account picks it up where it was.
