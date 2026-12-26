---
title: "Źródła"
description: "Skąd pochodzą twoje aktywności i dzienne liczby i co robi Veloq, gdy dwa źródła mają to samo."
sidebar:
  order: 2
translatedFrom: 968a4fe401296a078d1defea682961795825cfc0
claims:
  - says: A library is filled from intervals.icu, a Garmin key, imported files, activities recorded on the phone, Health Connect and Apple Health, and removing a source keeps what it brought.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
---

Veloq trzyma twoją bibliotekę na telefonie. To, co ją napełnia, to **źródło**: konto intervals.icu, klucz Garmina, pliki aktywności, które importujesz, aktywności nagrywane na telefonie, zegarek na kablu albo sklep zdrowia samego telefonu. Możesz mieć kilka naraz.

Twoje źródła są wymienione na stronie konta w **{{label sources.title}}**, a **{{label feed.emptyLibrary.addSource}}** tam dodaje kolejne. Wybranie źródła otwiera jego własną stronę.

{{gallery sources-screen held}}

## Każde źródło

- [Pliki i całe eksporty](files-and-whole-exports/)
- [intervals.icu](intervals-icu/)
- [Garmin](garmin/)
- [Zegarek Garmin na kablu](garmin-watch-cable/)
- [Apple Health](apple-health/)
- [Health Connect](health-connect/)
- [Usuwanie źródła](removing-a-source/)

## Szczegóły

Na wypadek, gdy chcesz wiedzieć, która liczba wygrywa i jak każde źródło wprowadza swoje dane.

- [Która liczba wygrywa](advanced/which-figure-wins/), z kolejnością, w jakiej idą źródła samopoczucia
- [Jak działa synchronizacja](advanced/how-sync-works/)
- [Co działa bez intervals.icu](advanced/without-intervals-icu/)
