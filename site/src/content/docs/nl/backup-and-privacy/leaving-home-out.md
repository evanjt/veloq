---
title: Thuis weglaten
description: Hoe je het begin en einde van je activiteiten, waar je woont, uit een gedeelde track houdt.
sidebar:
  order: 6
translatedFrom: 6cdfffe6038346915ba872637d29bf7a1771e60c
claims:
  - says: With a home set and a radius, GPX and FIT files leave out every part of each track inside a displaced circle that holds the radius around home, and only the exported copy is shortened.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#PrivacyTrim
  - says: A library export of GPX or FIT files is trimmed the same way as a single share.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/tests/library_export.rs#a_fit_export_is_trimmed_by_the_privacy_radius_as_a_single_share_is
  - says: The decrypted and encrypted library exports are complete copies that keep the home location.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/tests/library_export.rs#a_decrypted_export_keeps_every_record_and_the_original_whole_under_a_privacy_radius
  - says: No backup carries the home coordinates; a backup carries a marker that a home was chosen, and the restore asks for it again.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/record_backup.rs#home_as_marker
  - says: A home that was chosen and is not held trims around where each track starts and stops.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/export.rs#PrivacyTrim
---

Een activiteit die bij je deur begint toont je deur. Deel je de track, of post je het bestand, dan is dat waar je woont.

## Instellen

Open onder **{{label backup.sectionExport}}** **{{label settings.exportPrivacyRowTitle}}**.

{{walk backup-export}}

Veloq kijkt waar de meeste van je activiteiten beginnen. Springt één plek eruit, dan biedt hij die aan, en **{{label settings.exportPrivacyConfirm}}** neemt hem als thuis. Of tik op de kaart om thuis te zetten waar het hoort. Kies dan een straal. Veloq zegt hoeveel van je activiteiten dat inkort voordat je erop vertrouwt.

{{walk backup-export-home}}

Met **{{label settings.exportPrivacyTitle}}** aan laten GPX- en FIT-bestanden elk deel van een track binnen een cirkel rond thuis weg, waar in de activiteit het ook valt. Die cirkel is niet gecentreerd op je deur: hij is ervan weggeschoven met tussen een derde en de helft van de straal en met evenveel breder gemaakt, zodat de straal die je koos er altijd in valt en bestanden die in de loop van de tijd worden gedeeld niet vastleggen waar thuis is. De verschuiving ligt vast door een geheim dat op het apparaat wordt bewaard en verandert als je thuis verplaatst. De kaart toont deze cirkel, en het aantal ingekorte activiteiten wordt ertegen genomen, ook activiteiten die halverwege langs thuis komen. Alleen de geëxporteerde kopie wordt ingekort. Er verandert niets in je bibliotheek, en je secties en tijden worden op de volledige tracks gemeten.

## Wat het dekt

- GPX- en FIT-bestanden, of je nu één activiteit deelt of er veel exporteert.
- Dezelfde bestanden gemaakt vanaf de pagina Connect, die op zijn pagina Exporteren zegt of een inkorting is ingesteld.

## Wat het niet dekt

- De versleutelde export en de ontsleutelde export zijn volledige kopieën. Ze bewaren je thuislocatie en je volledige tracks, omdat ze bedoeld zijn om je bibliotheek te verhuizen of te bewaren, niet om te delen.
- Een back-up. Die bevat je thuiscoördinaten helemaal nooit. Hij bevat alleen een notitie dat je er een koos, en na een herstel vraagt Veloq je hem opnieuw in te stellen.

## Als een activiteit te kort is om te delen

Laat het inkorten te weinig van een track over, dan zegt Veloq dat er niets meer te exporteren is in plaats van een bestand te schrijven.
