---
title: Quellen
description: Woher deine Aktivitäten und Tageswerte kommen und was Veloq tut, wenn zwei Quellen dasselbe halten.
sidebar:
  order: 2
translatedFrom: 903da6cd60b4f0c27a2aa0f198342a65dd27af6f
claims:
  - says: A library is filled from intervals.icu, a Garmin key, imported files, activities recorded on the phone, Health Connect and Apple Health, and removing a source keeps what it brought.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
---

Veloq hält deine Bibliothek auf dem Telefon. Was sie füllt, ist eine **Quelle**: ein intervals.icu-Konto, ein Garmin-Schlüssel, Aktivitätsdateien, die du importierst, Aktivitäten, die du auf dem Telefon aufzeichnest, oder der Gesundheitsspeicher des Telefons selbst. Du kannst mehrere gleichzeitig haben.

## Jede Quelle

- [Dateien und ganze Exporte](files-and-whole-exports/)
- [intervals.icu](intervals-icu/)
- [Garmin](garmin/)
- [Apple Health](apple-health/)
- [Health Connect](health-connect/)
- [Eine Quelle entfernen](removing-a-source/)

## Die Details

Für den Fall, dass du wissen willst, welcher Wert gewinnt und wie jede Quelle ihre Daten hereinbringt.

- [Welcher Wert gewinnt](advanced/which-figure-wins/), mit der Reihenfolge, in der die Wellness-Quellen kommen
- [Wie die Synchronisierung funktioniert](advanced/how-sync-works/)
- [Was ohne intervals.icu funktioniert](advanced/without-intervals-icu/)
