---
title: Fonti
description: Da dove arrivano le tue attività e i dati giornalieri, e cosa fa Veloq quando due fonti hanno la stessa cosa.
sidebar:
  order: 2
translatedFrom: 968a4fe401296a078d1defea682961795825cfc0
claims:
  - says: A library is filled from intervals.icu, a Garmin key, imported files, activities recorded on the phone, Health Connect and Apple Health, and removing a source keeps what it brought.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
---

Veloq tiene la tua libreria sul telefono. Ciò che la riempie è una **fonte**: un account intervals.icu, una chiave Garmin, file di attività che importi, attività che registri sul telefono, un orologio con il cavo, oppure l'archivio salute del telefono stesso. Puoi averne più di una insieme.

Le tue fonti sono elencate nella pagina del tuo account sotto **{{label sources.title}}**, e lì **{{label feed.emptyLibrary.addSource}}** ne aggiunge un'altra. Scegliere una fonte apre la sua pagina.

{{gallery sources-screen held}}

## Ogni fonte

- [File ed esportazioni complete](files-and-whole-exports/)
- [intervals.icu](intervals-icu/)
- [Garmin](garmin/)
- [Un orologio Garmin con il cavo](garmin-watch-cable/)
- [Apple Health](apple-health/)
- [Health Connect](health-connect/)
- [Rimuovere una fonte](removing-a-source/)

## Il dettaglio

Per quando vuoi sapere quale dato vince e come ogni fonte porta dentro i suoi dati.

- [Quale dato vince](advanced/which-figure-wins/), con l'ordine in cui arrivano le fonti del benessere
- [Come funziona la sincronizzazione](advanced/how-sync-works/)
- [Cosa funziona senza intervals.icu](advanced/without-intervals-icu/)
