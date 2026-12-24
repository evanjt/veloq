---
title: Bronnen
description: Waar je activiteiten en dagelijkse cijfers vandaan komen, en wat Veloq doet als twee bronnen hetzelfde bevatten.
sidebar:
  order: 2
translatedFrom: 6925feb23a66eaa07b3305eebf31d1189a5e96f9
claims:
  - says: A library is filled from intervals.icu, a Garmin key, imported files, activities recorded on the phone, Health Connect and Apple Health, and removing a source keeps what it brought.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
---

Veloq bewaart je bibliotheek op de telefoon. Wat hem vult is een **bron**: een intervals.icu-account, een Garmin-sleutel, activiteitenbestanden die je importeert, activiteiten die je op de telefoon opneemt, of de gezondheidsopslag van de telefoon zelf. Je kunt er meerdere tegelijk hebben.

Je bronnen staan op je accountpagina onder **{{label sources.title}}**, en **{{label feed.emptyLibrary.addSource}}** daar voegt er een toe. Een bron kiezen opent zijn eigen pagina.

{{gallery sources-screen held}}

## Elke bron

- [Bestanden en complete exports](files-and-whole-exports/)
- [intervals.icu](intervals-icu/)
- [Garmin](garmin/)
- [Apple Health](apple-health/)
- [Health Connect](health-connect/)
- [Een bron verwijderen](removing-a-source/)

## De details

Voor als je wilt weten welk cijfer wint en hoe elke bron zijn gegevens binnenbrengt.

- [Welk cijfer wint](advanced/which-figure-wins/), met de volgorde waarin de welzijnsbronnen komen
- [Hoe synchroniseren werkt](advanced/how-sync-works/)
- [Wat werkt zonder intervals.icu](advanced/without-intervals-icu/)
