---
title: Permissions
description: Every permission Veloq asks the phone for, when it asks, and what it does without each.
sidebar:
  order: 4
claims:
  - says: Veloq installs on iOS and Android versions from a floor set in the build.
    proof: app.json#deploymentTarget
  - says: The iPhone prompts say why each permission is asked, and the camera, local network, Face ID and Bluetooth reasons are the app's own words.
    proof: src/plugins/nativeStrings.js#INFO_PLIST_STRINGS
  - says: The Android build declares location, a location foreground service, network state, notifications, vibration and Health Connect reads, and blocks audio recording, drawing over other apps and the old storage permissions.
    proof: app.json#blockedPermissions
  - says: Calendar writing and activity writing on intervals.icu are asked together, on the Keep my plan in step switch's own tap, and sign-in asks for read access only.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: Android 12 and later scan for Bluetooth sensors with no location grant, and the older Bluetooth permissions stop at Android 11.
    proof: src/plugins/with-android-bluetooth.js#configureManifest
  - says: The Always location prompt is asked once, on iPhone only, after an activity started from a quick-start surface is running.
    proof: src/features/recording/hooks/useAlwaysLocationPrompt.ts#useAlwaysLocationPrompt
  - says: An Android recording is a foreground service on the foreground grant alone, with no background location.
    proof: src/features/recording/hooks/useAlwaysLocationPrompt.ts
  - says: Health Connect reads are the twelve permissions the manifest declares.
    proof: src/plugins/with-android-health-connect.js
  - says: The Apple Health entitlement is read only.
    proof: src/plugins/with-ios-health.js
  - says: The camera scans the QR code of a Nextcloud app password and a link code.
    proof: src/features/settings/components/LinkedDevices.tsx#QrScanner
  - says: Face ID, Touch ID, a fingerprint or the phone's PIN is asked before the recovery key is shown, and to open Veloq when App lock is on.
    proof: src/shared/app/deviceAuthentication.ts
---

Veloq asks for a permission at the moment a feature needs it and not at launch, and it works without the ones you refuse, except where the table says what stops.

Veloq runs on {{fact os.iosMin}} and later on iPhone, and on Android {{fact os.androidMin}} and later.

| Permission | iPhone | Android | Asked when |
|---|---|---|---|
| Location | While using the app. Always is asked once, for starting from Siri, Control Centre or a widget | While using the app | You start recording, or ask for your position on a map |
| Bluetooth | Yes | Scan and connect | You pair a sensor |
| Camera | Yes | Yes | You scan a Nextcloud app password, or the code of a computer you link |
| Notifications | Yes | Yes | You turn notifications on |
| Health | Apple Health, read only | Health Connect, read only | You add it as a source |
| Local network | Yes | Not asked | A computer on your network finds your phone to link |
| Face ID, fingerprint or PIN | Face ID or Touch ID, else the passcode | Fingerprint or PIN | You show the recovery key, or open Veloq with App lock on. Nothing is asked on a phone with no lock |

A recent iPhone can also require Face ID for any app from its Home Screen. That is the phone's own lock and is separate from Veloq's [App lock](../../../backup-and-privacy/app-lock/).

## intervals.icu

This is permission on your intervals.icu account, not on the phone. Signing in with OAuth asks for read access to activities, wellness, the calendar and settings, and nothing else.

| Permission | When it is asked | What it is for |
|---|---|---|
| Activity writing | Your first recording, or the switch below | Uploading a recording, and sending pairings |
| Calendar writing | Turning on **{{label planExchange.switch}}** | Sending your own plan entries and changes |

The two are asked together, on one page, by the switch's own tap. Refusing calendar writing leaves the switch off. Refusing activity writing sends the entries and keeps pairings in Veloq. A personal API key holds both already and shows no page. See [exchanging plans](../../../sources/exchanging-plans/).

## Location

Recording uses it to draw your track, and maps use it to show where you are. On an iPhone, **Always** is optional and asked once, after an activity you started from a quick-start surface is running. If you refuse, every activity started in the app still records on the While Using grant.

Android has no background location in Veloq. A recording is a foreground service that shows a notification for as long as the activity is on, and it runs on the foreground grant alone.

## Bluetooth

Veloq connects to heart rate, power and cadence sensors. On Android 12 and later, scanning needs no location grant. On Android 11 and earlier, Veloq uses the older Bluetooth permissions, which it declares for those versions only, and Android's own rules for them apply. A phone with no Bluetooth hardware still runs Veloq, and the sensor screen says so.

## Camera

For two codes: the QR code of a Nextcloud app password, when you set up a WebDAV backup, and the code of a computer when you link one. It does not record sound.

## Health

On an iPhone Veloq reads workouts from Apple Health, with their routes, heart rate, power, cadence, speed and distance, and with wellness on, resting heart rate, heart rate variability, sleep, weight and steps. On Android, Health Connect gives the same through the read permissions Veloq declares: exercise and its routes, heart rate, power, speed, distance, elevation gained, resting heart rate, heart rate variability, sleep, weight and the older history. Veloq asks to read from either and declares no write.

## What Veloq asks Android not to have

Veloq blocks the permissions for recording audio, drawing over other apps, and reading and writing shared storage. The phone's own file picker is what lets Veloq read a file you choose.

## Local network and the recovery key

A computer on the same network finds your phone through the local network, and iOS asks you first. The recovery key is shown after your phone's own lock confirms it is you, where a lock is set.
