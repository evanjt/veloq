---
title: Ways in
description: Every way to get your activities into Veloq, and what each one gives you.
sidebar:
  order: 2
claims:
  - says: The first screen offers the demo, recording on the phone, intervals.icu, a Garmin key, starting without an account and, on a phone with one, the health store, and under "Other ways in" a restore, connecting both, importing from a computer, signing up and an API key.
    proof: src/features/auth/screens/LoginScreen.tsx
  - says: Setting up both signs in with intervals.icu first and then opens a sheet for the Garmin key, which can be skipped, and the key is added beside the intervals.icu sign-in.
    proof: src/features/auth/components/GarminSetupHost.tsx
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
  - says: Inside a folder or an archive, import opens zip, 7z and tar archives and gzip, bzip2, xz and Zstandard files, nested in each other, and knows each by its first bytes when its name is wrong.
    proof: modules/veloqrs/rust/veloq-import/src/walk.rs#READABLE
  - says: One pick takes files and archives together, and the picker, a file shared or opened into the app, and Connect all offer what the import reads from the same table.
    proof: src/shared/native/readable.ts
---

The first screen leads with **{{label login.tryDemo}}**, a sample library that keeps nothing, then offers several doors. They all end up in the same place, a library on your phone, and they differ in what keeps it topped up. You can add more sources later, so the first choice is not a marriage.

## The starts

**{{label login.startRecord}}** opens an empty library on the recording screen. It needs no account and keeps every recording on the phone.

**{{label login.loginWithIntervals}}** is the one with the most in it. New activities arrive by themselves, with your wellness figures, the planned calendar and intervals.icu's own numbers. Veloq asks for read access to your activities, wellness, calendar and settings, and asks again for write access only when the first recording wants to upload. The code exchange goes through `auth.veloq.fit`, a small relay that holds the app's secret and none of your data. It needs a network. No account yet? **{{label login.createAccount}}** opens intervals.icu's sign-up page.

**{{label login.startWithoutAccount}}** is the one with nothing to sign up to. It opens an empty library and takes you to the file import, so you can bring in what you already have. Everything on your phone works from there: sections, routes, fitness, backups and recording. What you give up is the automatic arrival of new activities, since nothing is feeding the library.

**{{label login.startGarmin}}** opens a sheet that takes you to Garmin's key page, then takes the key you paste. It needs no intervals.icu account: Garmin sends your activities and wellness, and Veloq checks for new ones when the app opens.

Under each button the screen lists what that start brings and when it alerts, so you can choose with the trade-off in front of you. Veloq has no account of its own: you can add or remove any source later, and your library stays.

The start with the health store is shown on a phone that has one. It opens the library and then asks for that store's access.

## Garmin and intervals.icu together

**{{label login.startBoth}}** signs in with intervals.icu, then opens the Garmin key sheet. The key is added beside the intervals.icu sign-in and never replaces it, so intervals.icu's push alerts and calendar stay on. **{{label login.garminSheetSkip}}** leaves Garmin for later, and the Garmin connector under Sources adds it whenever you want.

| Data | intervals.icu | Garmin key | Both |
| --- | --- | --- | --- |
| Activities | {{label login.compareKindActivities}} | {{label login.compareKindActivities}} | {{label login.compareKindActivities}} |
| Wellness | {{label login.compareKindWellness}} | {{label login.compareKindWellness}} | {{label login.compareKindWellness}} |
| Calendar | {{label login.compareKindCalendar}} | none | {{label login.compareKindCalendar}} |
| Alerts | {{label login.compareNotifyPush}} | {{label login.compareNotifyOnOpen}} | {{label login.compareNotifyPush}} |

## Bringing files in

Start without an account lands on **{{label importCollection.title}}**, which you can also reach from Settings, under **{{label settings.groupKeeps}}**.

{{walk settings-import}}

It takes FIT, GPX and TCX files, each also gzipped, and archives of them, all in one pick, or a whole folder. Inside a folder or an archive it opens zip, 7z and tar archives and gzip, bzip2, xz and Zstandard files, even nested in each other, and it goes by what a file holds when its name gets it wrong. Files already in the library are skipped. Veloq reads whole-account exports too. A file shared with Veloq or opened in it from another app goes the same way, whatever archive it comes in.

## From a computer

**{{label login.importFromComputer}}**, under **{{label login.otherWays}}**, also starts without an account, but opens **{{label remoteLink.title}}**: a way to link a computer's browser to the phone and send activities across. The page for it is under [Connect](../../connect/).

{{walk settings-linked-devices}}

## Other ways to sign in

Under **{{label login.otherWays}}** sit the restore and the key, beside **{{label login.startBoth}}**, the computer import and **{{label login.createAccount}}**:

{{walk sign-in-other-ways}}

- **{{label backup.restoreFromBackup}}** brings back a library from a Veloq backup. See [backup and privacy](../../data/).
- **{{label login.useApiKey}}** signs in to intervals.icu with a key you copy from its developer settings. Veloq checks it with intervals.icu before keeping it. It is the way in when OAuth will not work, with one cost: no push notifications.

A phone with no health store gets no health store start. Add Health Connect or Apple Health afterwards from **{{label settings.account}}**.

## Already have a library?

Signing out keeps your library on the phone, and signing in again as the same account picks it up where it was.
