---
title: Ein erster Rundblick
description: Die fünf Tabs, was auf jedem liegt, und wo die Einstellungen sind.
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

Auf welchem Weg du auch hereingekommen bist, du landest auf denselben fünf Tabs unten. Hier steht, was auf jedem ist. Nichts davon braucht einen Fremdenführer, aber es spart etwas Herumtippen.

## {{label navigation.feed}}

{{walk tab-feed}}

Deine Aktivitäten, die neueste zuerst, jede als Karte mit Kartenausschnitt, Distanz, Zeit und einem Balken, der zeigt, wie lange du in jeder Zone warst. Zieh nach unten, um zu synchronisieren, tippe ins Suchfeld, um eine nach Namen zu finden, und öffne die Filter, um nach Datum, Distanz, Dauer, Sportart oder Label einzugrenzen. Tippe auf eine Karte, um die Aktivität zu öffnen. Halte sie gedrückt für ein Menü.

## {{label navigation.map}}

{{walk tab-map}}

Jede Aktivität auf einer Karte. Punkte bündeln sich, wenn sie nah beieinander liegen, und Strecken werden gezeichnet, wenn du hineinzoomst. Auf der Karte lebt die Heatmap, und dort erscheinen Abschnitte, sobald Veloq welche gefunden hat. Siehe [Karten und Diagramme](../../maps-and-charts/).

## {{label navigation.fitness}}

{{walk tab-fitness}}

Vier Seiten, zwischen denen du wischst: **Fitness** (Fitness und Ermüdung im Zeitverlauf), **Kalender**, **Leistung** (deine Bestleistungen bei jeder Dauer) und **Trends**. Siehe [Fitness-Wissenschaft](../../fitness/). Eine Bibliothek ohne intervals.icu-Konto und ohne Wellness-Quelle öffnet sich auf dem **Kalender**, der keines von beiden braucht.

## {{label navigation.insights}}

{{walk tab-insights}}

Eine kurze Liste von Dingen, die man wissen sollte, ausgewählt von Regeln, die auf deinem Telefon laufen: ein neuer Rekord auf einem Abschnitt, ein Fitness-Meilenstein, diese Woche gegenüber der letzten. Dazu gibt es Listen deiner Routen und Abschnitte. Siehe [Routen und Abschnitte](../../routes-and-sections/).

## {{label navigation.settings}}

{{walk tab-settings}}

Die Zeilen sind nach Zweck gruppiert: **{{label settings.groupShows}}**, **{{label settings.groupCollects}}** und **{{label settings.groupKeeps}}**, was Routen und Abschnitte, Backup, verknüpfte Computer und Import enthält. Dein Konto ist die oberste Zeile. Weiter unten spielt **{{label settings.appTour}}** eine kurze Tour durch die App noch einmal ab, und **{{label settings.releaseNotes}}** zeigt, was sich geändert hat.

## Wie es weitergeht

- Such dir einen Abschnitt aus, den du oft fährst oder läufst, und öffne seine Seite.
- Schalte das [Backup](../../data/) ein, bevor du es brauchst.
- Komm zu den [Wegen hinein](../ways-in/) zurück, wenn du eine Quelle hinzufügen willst.
