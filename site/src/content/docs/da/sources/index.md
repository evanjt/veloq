---
title: Kilder
description: Hvor dine aktiviteter og daglige tal kommer fra, og hvad Veloq gør, når to kilder har det samme.
sidebar:
  order: 2
translatedFrom: 968a4fe401296a078d1defea682961795825cfc0
claims:
  - says: A library is filled from intervals.icu, a Garmin key, imported files, activities recorded on the phone, Health Connect and Apple Health, and removing a source keeps what it brought.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
---

Veloq har dit bibliotek på telefonen. Det, der fylder det, er en **kilde**: en intervals.icu-konto, en Garmin-nøgle, aktivitetsfiler, du importerer, aktiviteter, du optager på telefonen, et ur på et kabel eller selve telefonens sundhedslager. Du kan have flere på én gang.

Dine kilder står på din kontoside under **{{label sources.title}}**, og **{{label feed.emptyLibrary.addSource}}** dér tilføjer en ny. Når du vælger en kilde, åbner dens egen side.

{{gallery sources-screen held}}

## Hver kilde

- [Filer og hele eksporter](files-and-whole-exports/)
- [intervals.icu](intervals-icu/)
- [Garmin](garmin/)
- [Et Garmin-ur på et kabel](garmin-watch-cable/)
- [Apple Health](apple-health/)
- [Health Connect](health-connect/)
- [At fjerne en kilde](removing-a-source/)

## Detaljerne

Til dig, der vil vide, hvilket tal der vinder, og hvordan hver kilde henter sine data ind.

- [Hvilket tal vinder](advanced/which-figure-wins/), med den rækkefølge wellnesskilderne kommer i
- [Sådan virker synkronisering](advanced/how-sync-works/)
- [Hvad der virker uden intervals.icu](advanced/without-intervals-icu/)
