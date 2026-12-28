---
title: Forbind en computer
description: Scan én kode, så kan en browser læse dit bibliotek. Hvad du skal trykke på i hver ende, hvad du bliver spurgt om, og hvordan du fortryder.
sidebar:
  order: 2
translatedFrom: 295030c1752493f652d1075a93468799bcc89471
claims:
  - says: A removed computer's name and its changes stay for ninety days unless cleared, and its deletes, imports and exports stay for ninety days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/link/devices.rs#REMOVED_KEEP_DAYS
  - says: Connect is not behind an experimental switch, and Linked devices is always in Settings.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
  - says: A link code lasts two minutes and can be used once.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#PAIRING_TTL_SECS
  - says: A link lapses after thirty days without a connection, and each connection renews it.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#LINK_TTL_SECS
  - says: The phone asks what the browser may do before anything is shared, reading is always given, and deleting starts off.
    proof: src/features/settings/components/PairingAskSheet.tsx
  - says: The page keeps a copy of the library in the browser unless the athlete turns that off, and anyone who can use that browser can read it.
    proof: web/connect/session.ts#KEEP_COPY
  - says: A browser that is unlinked from the page can also be removed from the phone, and the phone can remove it on its own.
    proof: web/connect/shell/AccountMenu.tsx
  - says: The page says to use a current Chrome, Edge or Firefox where it cannot link.
    proof: src/i18n/locales/en-GB.json#unsupported
  - says: A day after a computer is linked, the phone posts one notification that names it and when it was linked, and removing the computer cancels that notification.
    proof: src/features/settings/lib/notifications/notificationService.ts#scheduleLinkNotice
---

Connect lægger dit bibliotek i en browser på en computer, mens selve biblioteket bliver på din telefon. Det at forbinde er det ene trin, der skal ske først. Det tager et minut, og du behøver ikke oprette en konto.

## På computeren

Åbn **veloq.fit/connect** i en aktuel Chrome, Edge eller Firefox. Siden viser en QR-kode og tre trin.

{{walk connect-link}}

## På telefonen

Åbn **{{label settings.groupKeeps}}** i Indstillinger og derefter **{{label remoteLink.title}}**.

{{walk settings-linked-devices}}

Tryk på **{{label remoteLink.link}}**. Kameraet åbner som **{{label remoteLink.scanTitle}}**. Ret det mod koden på computeren. Telefonen accepterer en kode i {{fact link.pairingSeconds}} sekunder og kun én gang. Siden tegner en ny, mens den venter, og en kode, der er brugt eller er blevet gammel, afvises.

## Hvad du bliver spurgt om

Før noget deles, spørger telefonen, hvad browseren må. At læse dit bibliotek er altid givet. De andre er kontakter, vist for de rettigheder, browseren bad om, og siden beder om dem alle. Redigering og import starter slået til, og sletning starter slået fra:

- **{{label remoteLink.allowEdit}}** lader den omdøbe og ændre indstillinger og strækninger.
- **{{label remoteLink.allowImport}}** lader den hente aktivitetsfiler ind.
- **{{label remoteLink.allowDelete}}** lader den fjerne strækninger, styrketræningspas og labels. Ingen rettighed sletter en aktivitet.

Tryk på **{{label remoteLink.confirm}}** for at forbinde, eller **{{label remoteLink.decline}}** for at stoppe. Browseren navngives efter mærke og system, for eksempel Chrome på Windows. Du kan omdøbe den bagefter.

Når linket er lavet, kan telefonen spørge, om Veloq må sende notifikationer. Sådan beder en forbundet browser telefonen om det, der er ændret, når Veloq ikke er åben.

Et døgn efter, at en computer er forbundet, sender telefonen én notifikation, der nævner den og dagen, den blev forbundet. Tryk på den, så åbner du computerens side, hvor {{label remoteLink.remove}} er. Fjerner du computeren, annulleres notifikationen.

## Hvad den kan se

En forbundet browser kan læse alt i dit bibliotek, som dens rettigheder tillader, og telefonen viser, hvem der læser, mens det sker. Der er ingen kopi på en Veloq-server. Som standard gemmer siden en kopi i browseren, så den stadig kan åbnes, når telefonen er væk, og kontomenuen har en kontakt til at gemme ingen. Kopien er krypteret under en nøgle, der ligger i samme browserlager, så den er lige så privat som computerens konto og disk: enhver, der kan bruge den browser, kan læse den. På en delt computer skal du kun forbinde for én omgang eller slå kopien fra. Detaljerne om, hvad der krydser linket, står i [hvad linket sender](../advanced/what-the-link-sends/).

## Hvor længe det holder

Et link udløber efter {{fact link.idleDays}} dage uden forbindelse, og hver forbindelse fornyer det. En computer, du bruger hver uge, forbliver forbundet. En, du lader ligge en sæson, beder om en ny scanning.

## Fjern et link

Begge ender kan afslutte det.

- På computeren åbner du kontomenuen og vælger **{{label connectPage.unlink}}**. Mens telefonen er forbundet, tilbyder en boks at fjerne den fra telefonen også. Ellers dropper telefonen browseren, når dens link udløber, eller du fjerner den dér. Siden sletter sine nøgler og sin kopi i begge tilfælde.
- På telefonen åbner du **{{label remoteLink.title}}**, vælger enheden og **{{label remoteLink.remove}}**. Siden sletter sin kopi, næste gang den når telefonen, eller når linket udløber.

Intet på din telefon bliver slettet af nogen af delene.

En fjernet computer flytter til **{{label remoteLink.removedTitle}}** nederst på listen, med det, den ændrede. Dens navn bliver i op til {{fact link.removedKeepDays}} dage, medmindre du trykker på **{{label remoteLink.removedClear}}**. Sletninger, importer og eksporter, den lavede, bliver også i {{fact link.removedKeepDays}} dage.

## Hvis den ikke vil forbinde

Se [når linket ikke dannes](../when-the-link-does-not-form/).
