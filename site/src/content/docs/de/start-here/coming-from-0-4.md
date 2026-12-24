---
title: Von 0.4 kommend
description: Was sich ändert, wenn du von 0.4 aktualisierst, was wie bisher funktioniert und wo jede Änderung erklärt wird.
sidebar:
  order: 5
translatedFrom: 894dec1863f8e9c536f023bb52b8a2d57f840e43
claims:
  - says: Removing a source keeps the data it brought into the library.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
  - says: Form reads as absolute, as a percent of fitness, or on Auto, which follows the intervals.icu profile.
    proof: src/app/display-settings.tsx
---

Das Update behält deine Bibliothek auf dem Telefon. intervals.icu funktioniert wie bisher. Die folgenden Änderungen solltest du kennen.

## Was neu ist

- **Mehr Quellen.** Garmin, Apple Health oder Health Connect und deine eigenen Dateien können neben intervals.icu stehen. [Quellen](../../sources/) sagt, wie jede die Bibliothek füllt. Entfernst du eine, bleibt, was sie gebracht hat.
- **Welche Quelle zuerst kommt.** Die Wellness-Reihenfolge entscheidet, welcher Wert gilt, wenn zwei Quellen denselben liefern. [Welcher Wert gewinnt](../../sources/advanced/which-figure-wins/) erklärt die Regel.
- **Form als Anteil der Fitness.** Stelle **{{label settings.formDisplay}}** unter **{{label settings.display}}** auf Prozent, oder lass sie auf Auto, um intervals.icu zu folgen. [Fitness, Ermüdung und Form](../../fitness/fitness-fatigue-and-form/) erklärt die Zahlen.
- **Backups warten auf einen Wiederherstellungsschlüssel.** Speichere einen einmal, und die täglichen Backups laufen weiter. [Wiederherstellungsschlüssel](../../backup-and-privacy/recovery-key/) zeigt, wie.

{{walk settings-display}}

## Was sich geändert hat

- Die Höhe stammt nur noch aus dem, was das Gerät aufgezeichnet hat. Profile, Steigungen und Anstiegsbestleistungen können anders ausfallen.
- Die Durchfahrtszahlen werden beim ersten Öffnen neu gezählt, und Abschnitte können sich verschieben, wenn die Erkennung das nächste Mal läuft.
- Manche Zahlen werden anders berechnet: Schwellenpace, Durchschnittsgeschwindigkeit, höchste Leistungszone und gleitende Zeiträume.

## Was weggefallen ist

- Der GPX- oder GeoJSON-Export jeder Aktivität.
- Nach Übereinstimmungen suchen bei einer Aktivität.
