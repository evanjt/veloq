---
title: Tilladelser
description: Hver tilladelse, Veloq beder telefonen om, hvornår den spørger, og hvad den gør uden hver.
sidebar:
  order: 4
translatedFrom: 5c148f5308cf4f5d0679137d876484fd3e098b12
claims:
  - says: Veloq installs on iOS and Android versions from a floor set in the build.
    proof: app.json#deploymentTarget
  - says: The iPhone prompts say why each permission is asked, and the camera, local network, Face ID and Bluetooth reasons are the app's own words.
    proof: src/plugins/nativeStrings.js#INFO_PLIST_STRINGS
  - says: The Android build declares location, a location foreground service, network state, notifications, vibration and Health Connect reads, and blocks audio recording, drawing over other apps and the old storage permissions.
    proof: app.json#blockedPermissions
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

Veloq beder om en tilladelse i det øjeblik, en funktion har brug for den, og ikke ved start, og den virker uden dem, du afviser, undtagen hvor tabellen siger, hvad der stopper.

Veloq kører på {{fact os.iosMin}} og senere på iPhone og på Android {{fact os.androidMin}} og senere.

| Tilladelse | iPhone | Android | Spørges, når |
|---|---|---|---|
| Lokation | Når appen bruges. Altid spørges der om én gang, til at starte fra Siri, Kontrolcenter eller en widget | Når appen bruges | Du starter en optagelse eller beder om din position på et kort |
| Bluetooth | Ja | Scan og forbind | Du parrer en sensor |
| Kamera | Ja | Ja | Du scanner en Nextcloud-appadgangskode eller koden fra en computer, du kobler |
| Notifikationer | Ja | Ja | Du slår notifikationer til |
| Sundhed | Apple Health, kun læsning | Health Connect, kun læsning | Du tilføjer den som kilde |
| Lokalt netværk | Ja | Spørges ikke | En computer på dit netværk finder din telefon for at koble |
| Face ID, fingeraftryk eller PIN | Face ID eller Touch ID, ellers adgangskoden | Fingeraftryk eller PIN | Du viser gendannelsesnøglen eller åbner Veloq med Applås slået til. Intet spørges på en telefon uden lås |

En nyere iPhone kan også kræve Face ID for enhver app fra Hjemmeskærmen. Det er telefonens egen lås og er adskilt fra Veloqs [Applås](../../../backup-and-privacy/app-lock/).

## Lokation

Optagelse bruger den til at tegne dit spor, og kort bruger den til at vise, hvor du er. På en iPhone er **Altid** valgfri og spørges der om én gang, efter en aktivitet, du startede fra en hurtigstartflade, kører. Afviser du, optager hver aktivitet, der startes i appen, stadig på tilladelsen Når appen bruges.

Android har ingen baggrundslokation i Veloq. En optagelse er en forgrundstjeneste, der viser en notifikation, så længe aktiviteten er i gang, og den kører alene på forgrundstilladelsen.

## Bluetooth

Veloq forbinder til puls-, effekt- og kadencesensorer. På Android 12 og senere kræver scanning ingen lokationstilladelse. På Android 11 og tidligere bruger Veloq de ældre Bluetooth-tilladelser, som den kun erklærer for de versioner, og Androids egne regler for dem gælder. En telefon uden Bluetooth-hardware kører stadig Veloq, og sensorskærmen siger det.

## Kamera

Til to koder: QR-koden for en Nextcloud-appadgangskode, når du sætter en WebDAV-backup op, og koden fra en computer, når du kobler en. Det optager ikke lyd.

## Sundhed

På en iPhone læser Veloq træningspas fra Apple Health, med deres ruter, puls, effekt, kadence, fart og distance, og med wellness slået til hvilepuls, pulsvariabilitet, søvn, vægt og skridt. På Android giver Health Connect det samme gennem de læsetilladelser, Veloq erklærer: motion og dens ruter, puls, effekt, fart, distance, opnåede højdemeter, hvilepuls, pulsvariabilitet, søvn, vægt og den ældre historik. Veloq beder om at læse fra begge og erklærer ingen skrivning.

## Hvad Veloq beder Android om ikke at have

Veloq blokerer tilladelserne til at optage lyd, tegne over andre apps og læse og skrive delt lager. Telefonens egen filvælger er det, der lader Veloq læse en fil, du vælger.

## Lokalt netværk og gendannelsesnøglen

En computer på det samme netværk finder din telefon gennem det lokale netværk, og iOS spørger dig først. Gendannelsesnøglen vises, efter telefonens egen lås har bekræftet, at det er dig, hvor en lås er sat.
