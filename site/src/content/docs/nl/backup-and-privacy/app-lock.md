---
title: Appvergrendeling
description: Wat de appvergrendeling tegenhoudt, wat hij openlaat en hoe je hem aanzet.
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

De appvergrendeling vraagt om je gezicht, vingerafdruk of de toegangscode van de telefoon als je Veloq opent. Hij staat uit tot je hem aanzet, en niets in Veloq vraagt je dat te doen.

## Aanzetten

Open **{{label settings.title}}**, dan **{{label appLock.settings.title}}** onder **{{label settings.groupKeeps}}**. Zet **{{label appLock.settings.switch}}** aan.

{{walk settings-app-lock}}

De telefoon bevestigt eerst dat jij het bent. Uitzetten, of een langere tijd weg kiezen, vraagt opnieuw. Weiger je, dan verandert er niets. Een telefoon zonder schermvergrendeling kan hem niet gebruiken: stel eerst een toegangscode, pincode of patroon in.

Kies hoe lang Veloq op de achtergrond mag blijven voordat hij opnieuw vraagt: elke keer dat je terugkomt, of na 1, 5 of 15 minuten. De standaard is 1 minuut. De app sluiten vraagt altijd.

## Wat hij tegenhoudt

Iemand die je ontgrendelde telefoon vasthoudt kan niet door Veloq heen kijken. De schermen zijn verborgen, en ook het plaatje van Veloq in de appwisselaar.

## Wat hij niet tegenhoudt

- **De bestanden.** Hij verbergt schermen. Hij versleutelt de bibliotheek op de telefoon niet.
- **Opnemen.** De recorder wordt nooit bedekt. Je kunt een activiteit pauzeren, stoppen en opslaan zonder te ontgrendelen. Sensor- en opslaginstellingen wachten nog wel.
- **Widgets en meldingen.** Ze tonen wat jij ervoor koos.
- **Gekoppelde computers en browsers.** Ze kunnen nog lezen. Ze kunnen niets wijzigen tot je Veloq ontgrendelt.
- **Schermafbeeldingen op Android 12 en ouder.** Terwijl de vergrendeling aan staat kan de telefoon ze niet van Veloq maken. Nieuwere Android-versies hebben er geen last van.

## Het slot van de telefoon en de bibliotheek

Veloq versleutelt het bibliotheekbestand niet. De schermvergrendeling van je telefoon is wat het weghoudt van iedereen die de telefoon oppakt. De opmerking onder de opslagbalk in **{{label settings.storage}}** zegt in welk geval je zit.

Zonder schermvergrendeling kan iedereen die de telefoon vasthoudt Veloq openen en de bibliotheek lezen. Diegene kan ook de herstelsleutel tonen, die om niets vraagt. Stel een toegangscode, pincode of patroon in om dat te stoppen.

De vergrendeling houdt dit niet tegen:

- **Een geroote telefoon**, of software met dezelfde toegang als Veloq.
- **Software die als Veloq draait.** Die kan lezen wat Veloq kan lezen.
- **Speciale apparatuur**, gebruikt op een telefoon die sinds de laatste herstart is ontgrendeld.

## Het eigen slot van de iPhone

Een recente iPhone kan ook Face ID eisen voor elke app, vanaf het beginscherm. Dat slot staat los van dit. Het houdt ook de inhoud van de app uit voorvertoningen van meldingen, wat de gids van Apple over [een app vergrendelen of verbergen](https://support.apple.com/guide/iphone/lock-or-hide-an-app-iph00f208d05/ios) beschrijft. De vergrendeling van Veloq raakt meldingen niet aan.
