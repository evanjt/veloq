---
title: Se arrivi dalla 0.4
description: Cosa cambia aggiornando dalla 0.4, cosa funziona come prima e dove è spiegato ogni cambiamento.
sidebar:
  order: 5
translatedFrom: 894dec1863f8e9c536f023bb52b8a2d57f840e43
claims:
  - says: Removing a source keeps the data it brought into the library.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
  - says: Form reads as absolute, as a percent of fitness, or on Auto, which follows the intervals.icu profile.
    proof: src/app/display-settings.tsx
---

L'aggiornamento mantiene la tua libreria sul telefono. intervals.icu funziona come prima. I cambiamenti qui sotto sono quelli da conoscere.

## Le novità

- **Più fonti.** Garmin, Apple Health o Health Connect e i tuoi file possono stare accanto a intervals.icu. [Fonti](../../sources/) spiega come ognuna riempie la libreria. Rimuoverne una conserva ciò che ha portato.
- **Quale fonte viene prima.** L'ordine del benessere decide quale cifra si usa quando due fonti danno la stessa. [Quale cifra vince](../../sources/advanced/which-figure-wins/) spiega la regola.
- **La forma come quota della fitness.** Imposta **{{label settings.formDisplay}}** su percentuale sotto **{{label settings.display}}**, oppure lascialo su Auto per seguire intervals.icu. [Fitness, fatica e forma](../../fitness/fitness-fatigue-and-form/) spiega le cifre.
- **I back-up aspettano una chiave di recupero.** Salvane una e i back-up giornalieri proseguono. [Chiave di recupero](../../backup-and-privacy/recovery-key/) mostra come.

{{walk settings-display}}

## Cosa è cambiato

- L'altitudine arriva solo da ciò che ha registrato il dispositivo. Profili, pendenze e migliori in salita possono leggersi diversamente.
- I conteggi dei passaggi vengono ricalcolati alla prima apertura e le sezioni possono spostarsi alla prossima esecuzione del rilevamento.
- Alcune cifre sono calcolate in modo diverso: passo di soglia, velocità media, zona di potenza più alta e periodi mobili.

## Cosa è sparito

- L'esportazione GPX o GeoJSON di ogni attività.
- Scan for matches su un'attività.
