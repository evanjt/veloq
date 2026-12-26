---
title: Slet dine data
description: At logge ud, slette biblioteket på denne telefon, og hvad hver af dem beholder.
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

Der er tre handlinger, og kun den sidste sletter dit bibliotek.

{{gallery library-actions signed-in}}

## {{label sources.remove}}

Tager én kilde af biblioteket: intervals.icu, en Garmin-nøgle, importerede filer eller sundhedslageret på telefonen. Hver aktivitet og hvert tal, den bragte, bliver i biblioteket og tæller stadig med i dine strækninger, rekorder og dit heatmap. Bekræftelsen nævner, hvad der stopper, som planlagte træninger, uploads og advarsler, mens Veloq er lukket. Når du fjerner intervals.icu, kan det også afslutte Veloqs adgang hos intervals.icu, og bekræftelsen siger det.

## {{label settings.signOut}}

Logger dig ud af den kilde, du loggede ind gennem. Hvis ingen anden kilde er tilsluttet, bliver dine aktiviteter, strækninger og indstillinger på telefonen, så det er hurtigt at logge ind igen på samme konto, og det virker uden netværk.

Hvis en anden kilde er tilsluttet, fjerner udlogningen den kilde, du loggede ind gennem, på samme måde som {{label sources.remove}} gør. Biblioteket bliver åbent på de andre, og bekræftelsen nævner dem.

## {{label settings.deleteLibrary}}

Logger dig ud og sletter biblioteket på denne telefon. Det kan ikke fortrydes. Før den gør noget, viser den en liste i fire dele:

- det, der kommer tilbage, når du logger ind igen, som aktiviteter fra intervals.icu og de strækninger, der er fundet i dem
- det, der slettes for altid, som dine ændringer af aktiviteter, labels, tærskler og zoner, strækningsnavne og redigeringer, backupopsætning, gendannelsesnøglen til backups, parrede sensorer, styrkepas og forbundne browsere
- det, der bliver på telefonen, nemlig aktiviteter, du optog på den
- backups, der allerede er gemt i en mappe, på en server, i Google Drive eller i iCloud Drive, som sletningen lader blive, hvor de er. Listen nævner dem kun, når en backup ligger et af de steder.

Læs den midterste del. Det er den, der betyder noget. Hvis du vil have en kopi først, tilbyder bekræftelsen en backup først og spørger dig så igen. Hvis en backup allerede ligger i en mappe, på en server, i Google Drive eller i iCloud Drive, og du ikke har skrevet din gendannelsesnøgle ind igen for at tjekke den, tilbyder bekræftelsen i stedet **{{label alerts.disconnectAndClearShowKey}}** først. Gem nøglen, før du sletter, for telefonen glemmer den, og en backup, der ligger andre steder, kan kun åbnes med en kopi, du har gemt. For at se, hvad en backup rummer, og hvor den ender, kig i **{{label backup.title}}**.

{{walk settings-backup}}

## Hvad det ikke rækker til

En backup, du allerede har lagt i en mappe, på en server, i Google Drive eller i iCloud Drive, bliver, hvor du lagde den. Når du logger ud af Google Drive, bliver backupperne der, og Veloq står stadig på listen over forbindelser i din Google-konto, til du fjerner den dér. At fjerne den eller slette de skjulte appdata i Drives indstillinger er det, der sletter backupperne. Slet dem, hvor de ligger.

De data, vi selv har, er få: login-proxyen og push-tokenet til din enhed. [Slet dine Veloq-data](/delete-data/) beskriver, hvordan du beder om, at de forsvinder.
