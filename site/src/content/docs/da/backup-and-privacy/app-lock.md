---
title: Applås
description: Hvad applåsen stopper, hvad den lader stå åbent, og hvordan du slår den til.
sidebar:
  order: 10
translatedFrom: 5d68c35dbb147de0a785473d1eacc38f271d8732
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

Applåsen beder om dit ansigt, dit fingeraftryk eller telefonens kode, når du åbner Veloq. Den er slået fra, til du slår den til, og intet i Veloq beder dig om det.

## Slå den til

Åbn **{{label settings.title}}**, derefter **{{label appLock.settings.title}}** under **{{label settings.groupKeeps}}**. Slå **{{label appLock.settings.switch}}** til.

{{walk settings-app-lock}}

Telefonen bekræfter først, at det er dig. Slår du den fra eller vælger en længere tid væk, bliver du spurgt igen. Hvis du afviser, ændres intet. En telefon uden skærmlås kan ikke bruge den: sæt først en kode, en pinkode eller et mønster.

Vælg, hvor længe Veloq må være i baggrunden, før den spørger igen: hver gang du kommer tilbage eller efter 1, 5 eller 15 minutter. Standarden er 1 minut. Når du lukker appen, spørger den altid.

## Hvad den stopper

Én, der holder din oplåste telefon, kan ikke kigge rundt i Veloq. Skærmene er skjult, og det samme er Veloqs billede i appskifteren.

## Hvad den ikke stopper

- **Filerne.** Den skjuler skærme. Den krypterer ikke biblioteket på telefonen.
- **Optagelse.** Optageren er aldrig dækket. Du kan sætte en aktivitet på pause, stoppe den og gemme den uden at låse op. Sensor- og lagerindstillinger venter stadig.
- **Widgets og notifikationer.** De viser det, du har valgt til dem.
- **Forbundne computere og browsere.** De kan stadig læse. De kan ikke ændre noget, før du låser Veloq op.
- **Skærmbilleder på Android 12 og ældre.** Mens låsen er slået til, kan telefonen ikke tage dem af Veloq. Nyere Android-versioner er ikke berørt.

## Telefonens lås og biblioteket

Veloq krypterer ikke biblioteksfilen. Det er din telefons skærmlås, der holder den fra enhver, der samler telefonen op. Noten under lagerbjælken i **{{label settings.storage}}** siger, hvilket tilfælde du er i.

Uden en skærmlås kan enhver, der holder telefonen, åbne Veloq og læse biblioteket. Vedkommende kan også vise gendannelsesnøglen, som ikke kræver noget. Sæt en kode, en pinkode eller et mønster for at stoppe det.

Låsen stopper ikke disse:

- **En rootet telefon** eller software med samme adgang som Veloq.
- **Software, der kører som Veloq.** Den kan læse det, Veloq kan læse.
- **Særligt udstyr**, brugt på en telefon, der har været låst op siden sidste genstart.

## iPhones egen lås

En nyere iPhone kan også kræve Face ID for enhver app, fra hjemmeskærmen. Den lås er adskilt fra denne. Den holder også appens indhold ude af notifikationsvisninger, som Apples vejledning om at [låse eller skjule en app](https://support.apple.com/guide/iphone/lock-or-hide-an-app-iph00f208d05/ios) beskriver. Veloqs lås rører ikke notifikationer.
