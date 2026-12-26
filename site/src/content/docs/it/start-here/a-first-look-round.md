---
title: Un primo giro
description: Le cinque schede, cosa c'è in ognuna e dove sono le impostazioni.
sidebar:
  order: 4
translatedFrom: fa62281cde224fa213e0a92ddd859caffb8d1345
claims:
  - says: The app has five tabs, Feed, Map, Fitness, Insights and Settings.
    proof: src/shared/ui/BottomTabBar.tsx
  - says: The feed lists activities newest first and can be searched by name and filtered.
    proof: src/features/home/components/FeedScreen.tsx
  - says: The map shows every activity on one map.
    proof: src/features/maps/screens/MapScreen.tsx
  - says: The Fitness tab has four pages, Fitness, Calendar, Performance and Trends.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: With no intervals.icu and no wellness source, the Fitness tab opens on Calendar.
    proof: src/shared/app/fitnessEntry.ts
  - says: Insights cards are chosen by rules on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#rank
  - says: Settings groups its rows under Appearance, Data and recording, and Library and backup, with the app tour under About.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
---

Da qualunque porta tu sia entrato, atterri sulle stesse cinque schede in basso. Ecco cosa c'è in ciascuna. Non serve una guida turistica, ma ti risparmia qualche tocco.

## {{label navigation.feed}}

{{walk tab-feed}}

Le tue attività, dalla più recente, ognuna come una scheda con mappa, distanza, tempo e una barra che mostra quanto hai passato in ogni zona. Tira giù per sincronizzare, scrivi nel campo di ricerca per trovarne una per nome e apri i filtri per restringere per data, distanza, durata, sport o etichetta. Tocca una scheda per aprire l'attività. Tienila premuta per un menu.

## {{label navigation.map}}

{{walk tab-map}}

Ogni attività su un'unica mappa. I punti si raggruppano quando sono vicini, e le tracce si disegnano mentre ingrandisci. La mappa è dove vive la heatmap, e dove compaiono le sezioni quando Veloq ne ha trovata qualcuna. Vedi [mappe e grafici](../../maps-and-charts/).

## {{label navigation.fitness}}

{{walk tab-fitness}}

Quattro pagine tra cui scorrere: **Fitness** (forma e fatica nel tempo), **Calendar**, **Performance** (i tuoi migliori sforzi a ogni durata) e **Trends**. Vedi [scienza della forma](../../fitness/). Una libreria senza un account intervals.icu né una fonte di benessere si apre su **Calendar**, che non ha bisogno di nessuno dei due.

## {{label navigation.insights}}

{{walk tab-insights}}

Un breve elenco di cose utili da sapere, scelte da regole che girano sul tuo telefono: un nuovo record su una sezione, un traguardo di forma, questa settimana contro la scorsa. Ci sono anche elenchi dei tuoi percorsi e delle tue sezioni. Vedi [percorsi e sezioni](../../routes-and-sections/).

## {{label navigation.settings}}

{{walk tab-settings}}

Le righe sono raggruppate per scopo: **{{label settings.groupShows}}**, **{{label settings.groupCollects}}** e **{{label settings.groupKeeps}}**, che contiene percorsi e sezioni, back-up, computer collegati e importazione. Il tuo account è la riga in alto. In basso, **{{label settings.appTour}}** ripropone un breve giro dell'app, e **{{label settings.releaseNotes}}** mostra cosa è cambiato.

## Dove andare da qui

- Scegli una sezione che fai spesso in bici o di corsa e apri la sua pagina.
- Attiva il [back-up](../../data/) prima di averne bisogno.
- Torna alle [vie d'ingresso](../ways-in/) quando vuoi aggiungere una fonte.
