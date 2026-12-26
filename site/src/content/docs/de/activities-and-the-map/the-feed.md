---
title: Der Feed
description: Die Liste der Aktivitäten auf dem ersten Tab, die Karte darüber und was jede Karte zeigt.
sidebar:
  order: 2
translatedFrom: 1cd69f223b018efff1cce8e9621aa9fd0f9151ff
claims:
  - says: The feed lists activities newest first, loads more as you scroll, and syncs when you pull down.
    proof: src/features/home/components/FeedScreen.tsx
  - says: A card shows a map picture, the sport, name and date, then distance, moving time and elevation, a bar of time in zones, then average pace for a run, walk, hike or swim, and load, average heart rate and average power.
    proof: src/features/activity/components/ActivityCard.tsx
  - says: Holding a card opens a menu with details, share, edit card stats, map style, 3D terrain and reset.
    proof: src/features/activity/components/ActivityCardContextMenu.tsx
  - says: The summary card shows one main figure with a sparkline and up to four smaller ones, chosen in Settings.
    proof: src/features/settings/stores/summaryCardPreferences.ts
  - says: A library with no fitness source leads with the week's time, the week's activity count and weight, with no line, and the card is hidden when the library is empty too.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/summary_card_choice.rs
  - says: An activity with no GPS gets a compact card with no map, and a strength session gets a muscle card.
    proof: src/features/activity/components/ActivityCard.tsx
---

Der Tab **{{label navigation.feed}}** ist der Ort, an dem Veloq sich öffnet. Die neueste Aktivität steht oben, und es reicht so weit zurück, wie du synchronisiert hast.

{{walk tab-feed}}

## Die Liste

Scrolle, und ältere Aktivitäten werden nachgeladen. Zieh nach unten, und Veloq synchronisiert. Der Aufnahme-Button geht dir beim Scrollen nach unten aus dem Weg und kommt zurück, sobald du nach oben scrollst.

## Die Übersichtskarte

Ganz oben liegt eine Karte mit einer großen Kennzahl und einer Linie, an der du mit dem Finger entlangfahren kannst. Der kleine Button oben rechts zeigt den Zeitraum: 1W, 1M, 3M, 6M oder 1Y. Tippe darauf, um zum nächsten zu springen, und nach 1Y geht es zurück zu 1W. Beim Öffnen steht er auf 1M. Unter der Linie der Karte stehen bis zu vier kleinere Kennzahlen. Tippe auf eine, und ihr Diagramm öffnet sich. Welche Kennzahlen erscheinen, bestimmst du selbst unter **{{label settings.summaryCard}}** in den Einstellungen. <!-- figure: the period list in TIME_RANGES, shared/app/constants.ts -->

{{walk settings-summary-card}}

Wenn keine deiner Quellen Herzfrequenzvariabilität, Ruheherzfrequenz oder Gewicht liefert, werden diese Kennzahlen weggelassen, statt leer angezeigt zu werden.

Eine Bibliothek ohne Fitnessquelle hat nichts zu zeichnen. Dann führt die Karte mit der Zeit der Woche in Stunden und Minuten, daneben die Anzahl der Aktivitäten der Woche und dein Gewicht, ohne Linie. Eine Woche ohne Aktivität steht als 0 min da. Ohne Fitness und mit leerer Bibliothek ist die Karte verborgen. Wählst du unter **{{label settings.summaryCard}}** eine eigene Hauptkennzahl, gilt deine Wahl.

## Eine Karte

Jede Aktivität ist eine Karte:

- ein Bild der Strecke, oder keins, wenn es kein GPS gibt und stattdessen eine kleinere Karte erscheint;
- die Sportart, der Name und das Datum, und der Name der Quelle, wenn die Aktivität nicht von intervals.icu kam;
- Distanz, Bewegungszeit und Höhenmeter. Eine Kennzahl, die null ist, wird weggelassen;
- ein Balken mit der Zeit, die du in jeder Zone verbracht hast, bis zu sieben, nach Leistung, wo die Sportart sie hat, sonst nach Herzfrequenz;
- bei Lauf, Spaziergang, Wanderung und Schwimmen zuerst das durchschnittliche Tempo, dann Belastung, durchschnittliche Herzfrequenz und durchschnittliche Leistung.

Auf einer Karte können zwei Chips sitzen. Der eine sagt, dass du auf einer Route einen Rekord aufgestellt hast, oder wie weit du hinter deiner Bestleistung lagst. Der andere sagt, dass ein Abschnitt darauf ein Rekord oder eine Verbesserung ist. Tippe auf einen davon, um diesen Teil der Aktivität zu öffnen.

Eine Krafteinheit bekommt statt eines Kartenbilds eine Karte mit den trainierten Muskeln. Ein fehlgeschlagener Download wird auf der Karte gemeldet, mit der Möglichkeit, es erneut zu versuchen.

## Eine Karte gedrückt halten

Wenn du eine Karte gedrückt hältst, öffnet sich ein Menü: Details ansehen, teilen, die Kennzahlen der Karte bearbeiten, einen Kartenstil für genau diese Aktivität wählen, 3D-Gelände umschalten und alles auf den Standard zurücksetzen. Teilen gibt es nur, wenn intervals.icu der Aktivität einen Namen gegeben hat, und geteilt wird der Link zu dieser Seite.

## Der erste Start

Ist die Bibliothek leer, sagt der Feed, worauf er wartet: auf den ersten Download, auf eine Anmeldung, auf eine pausierte Synchronisierung, oder dass es noch nichts gibt. Zu jedem davon gibt es einen Button für den nächsten Schritt.

## Was der Feed nicht hat

Im Feed gibt es keinen Kalender. Das geplante Training von heute steht auf der ersten Seite von Insights, und der Jahreskalender ist unter Fitness. Es gibt auch keine Summenzeile, nur eine Anzahl, solange du filterst. Siehe [eine Aktivität finden](../finding-an-activity/).
