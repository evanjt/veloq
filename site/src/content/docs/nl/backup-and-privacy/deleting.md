---
title: Je gegevens verwijderen
description: Uitloggen, de bibliotheek op deze telefoon verwijderen en wat elk bewaart.
sidebar:
  order: 7
translatedFrom: 931148c869378258849ffba3edf4ef9d771136ad
claims:
  - says: Remove this source takes one source off the library and keeps every activity and figure it brought.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs#remove_source
  - says: With no other source connected, Sign out keeps the library on the phone and removes the credentials of the source it signed in through.
    proof: src/shared/app/AuthStore.ts#signOut
  - says: With another source connected, Sign out removes the source it signed in through and the library stays open on the others.
    proof: src/shared/app/AuthStore.ts#signOut
  - says: Removing intervals.icu can also end Veloq's access at intervals.icu, and the confirm says so.
    proof: src/shared/app/AuthStore.ts#removeSource
  - says: The confirm for Sign out names the source it removes and the sources that stay.
    proof: src/features/settings/components/LibraryActionsSection.tsx#LibraryActionsSection
  - says: Delete library signs out and deletes the library on the phone, and the confirm lists what comes back, what is deleted and what is kept.
    proof: src/shared/storage/wipeInventory.ts#WIPE_INVENTORY
  - says: Recordings made on the phone are kept by a wipe.
    proof: src/shared/storage/wipeInventory.ts#WIPE_INVENTORY
  - says: The confirm names the backups already saved to a folder, a server, Google Drive or iCloud Drive, which the wipe leaves where they are.
    proof: src/shared/storage/wipeInventory.ts#savedElsewhereText
  - says: Delete library offers to back up first.
    proof: src/features/settings/components/LibraryActionsSection.tsx#backUpFirst
---

Er zijn drie handelingen, en alleen de laatste verwijdert je bibliotheek.

{{gallery library-actions signed-in}}

## {{label sources.remove}}

Haalt één bron van de bibliotheek: intervals.icu, een Garmin-sleutel, geïmporteerde bestanden of de gezondheidsopslag op de telefoon. Elke activiteit en elk cijfer dat hij bracht blijft in de bibliotheek en telt nog mee in je secties, records en heatmap. De bevestiging noemt wat stopt, zoals geplande trainingen, uploads en meldingen terwijl Veloq gesloten is. Intervals.icu verwijderen kan ook de toegang van Veloq bij intervals.icu beëindigen, en de bevestiging zegt dat.

## {{label settings.signOut}}

Logt je uit bij de bron waarmee je inlogde. Zonder andere verbonden bron blijven je activiteiten, secties en instellingen op de telefoon, dus weer inloggen bij hetzelfde account gaat snel en werkt zonder netwerk.

Is er een andere bron verbonden, dan verwijdert het uitloggen de bron waarmee je inlogde, zoals {{label sources.remove}} dat doet. De bibliotheek blijft open op de andere, en de bevestiging noemt ze.

## {{label settings.deleteLibrary}}

Logt je uit en verwijdert de bibliotheek op deze telefoon. Het kan niet ongedaan worden gemaakt. Voordat het iets doet toont het een lijst in vier delen:

- wat terugkomt als je weer inlogt, zoals activiteiten uit intervals.icu en de secties die erin zijn gevonden;
- wat voorgoed wordt verwijderd, zoals je wijzigingen aan activiteiten, labels, drempels en zones, sectienamen en bewerkingen, de back-upinstelling, de herstelsleutel voor back-ups, gekoppelde sensoren, krachtsessies en gekoppelde browsers;
- wat op de telefoon blijft, namelijk activiteiten die je erop hebt opgenomen;
- back-ups die al in een map, een server, Google Drive of iCloud Drive zijn bewaard, die het wissen laat waar ze zijn. De lijst noemt ze alleen als er een back-up op een van die plekken staat.

Lees het middelste deel. Dat is het deel dat telt. Wil je eerst een kopie, dan biedt de bevestiging eerst een back-up aan, en vraagt dan opnieuw. Staat er al een back-up in een map, een server, Google Drive of iCloud Drive en heb je je herstelsleutel niet teruggetypt om hem te controleren, dan biedt de bevestiging in plaats daarvan eerst **{{label alerts.disconnectAndClearShowKey}}** aan. Bewaar de sleutel voordat je verwijdert, want de telefoon vergeet hem en een elders bewaarde back-up opent alleen met een kopie die je bewaarde. Kijk bij **{{label backup.title}}** om te zien wat een back-up bevat en waar hij heen gaat.

{{walk settings-backup}}

## Wat dit niet bereikt

Een back-up die je al in een map, een server, Google Drive of iCloud Drive zette blijft waar je hem zette. Uitloggen bij Google Drive laat de back-ups daar, en Veloq blijft vermeld in de verbindingen van je Google-account tot je hem daar verwijdert. Hem verwijderen, of de verborgen appgegevens verwijderen in de instellingen van Drive, is wat de back-ups verwijdert. Verwijder die waar ze staan.

De gegevens die wij hebben zijn klein: de inlogproxy en het pushtoken van je apparaat. [Verwijder je Veloq-gegevens](/delete-data/) zegt hoe je kunt vragen ze te laten gaan.
