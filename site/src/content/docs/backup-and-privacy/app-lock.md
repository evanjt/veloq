---
title: App lock
description: What the app lock stops, what it leaves open, and how to turn it on.
sidebar:
  order: 10
claims:
  - says: App lock asks the phone's own unlock, and Veloq keeps no passcode of its own.
    proof: src/shared/app/deviceAuthentication.ts#appUnlock
  - says: Turning the lock on or off, or choosing a longer time away, asks for the unlock first, and a refusal changes nothing.
    proof: src/features/settings/components/AppLockSection.tsx#AppLockSection
  - says: The lock is a cover over the screens. The library file is plain SQLite and is not encrypted by the app.
    proof: modules/veloqrs/rust/veloqrs/Cargo.toml
  - says: The recorder is never covered, so a recording can be paused and saved while Veloq is locked.
    proof: src/shared/app/appLock.ts#lockCovers
  - says: A linked computer or browser can read while Veloq is locked, and cannot write until it is unlocked.
    proof: src/shared/app/appLock.ts#isFrontUnlocked
  - says: On Android 12 and older the lock blocks screenshots of Veloq while it is on.
    proof: modules/veloq-app-lock/android/src/main/java/com/veloq/applock/PictureRule.kt#pictureRule
  - says: With no screen lock set, the library and the recovery key are open to anyone holding the phone.
    proof: src/features/settings/hooks/useScreenLock.ts#useScreenLock
  - says: The storage note and the recovery key screen say whether the phone has a screen lock, and say nothing when the lock cannot be read.
    proof: src/features/settings/components/StorageStatsPanel.tsx#DeviceLockLine
---

The app lock asks for your face, fingerprint or the phone's passcode when you open Veloq. It is off until you turn it on, and nothing in Veloq asks you to.

## Turn it on

Open **{{label settings.title}}**, then **{{label appLock.settings.title}}** under **{{label settings.groupKeeps}}**. Turn on **{{label appLock.settings.switch}}**.

{{walk settings-app-lock}}

The phone confirms it is you first. Turning it off, or choosing a longer time away, asks again. If you refuse, nothing changes. A phone with no screen lock cannot use it: set a passcode, PIN or pattern first.

Choose how long Veloq may stay in the background before it asks again: every time you come back, or after 1, 5 or 15 minutes. The default is 1 minute. Closing the app always asks.

## What it stops

Someone holding your unlocked phone cannot look through Veloq. The screens are hidden, and so is Veloq's picture in the app switcher.

## What it does not stop

- **The files.** It hides screens. It does not encrypt the library on the phone.
- **Recording.** The recorder is never covered. You can pause, stop and save an activity without unlocking. Sensor and storage settings still wait.
- **Widgets and notifications.** They show what you chose for them.
- **Linked computers and browsers.** They can still read. They cannot change anything until you unlock Veloq.
- **Screenshots on Android 12 and older.** While the lock is on, the phone cannot take them of Veloq. Newer Android versions are not affected.

## The phone's lock and the library

Veloq does not encrypt the library file. Your phone's screen lock is what keeps it from anyone who picks the phone up. The note under the storage bar in **{{label settings.storage}}** says which case you are in.

With no screen lock set, anyone holding the phone can open Veloq and read the library. They can also show the recovery key, which asks for nothing. Set a passcode, PIN or pattern to stop that.

The lock does not stop these:

- **A rooted phone**, or software with the same access as Veloq.
- **Software running as Veloq.** It can read what Veloq can read.
- **Special equipment**, used on a phone unlocked since its last restart.

## The iPhone's own lock

A recent iPhone can also require Face ID for any app, from its Home Screen. That lock is separate from this one. It also keeps the app's content out of notification previews, which Apple's guide to [locking or hiding an app](https://support.apple.com/guide/iphone/lock-or-hide-an-app-iph00f208d05/ios) describes. Veloq's lock does not touch notifications.
