---
title: Die Diagramme lesen
description: Eine Spur pro Datenstrom, die Markierung, die deinem Finger folgt, die Intervalltabelle und die Zonen.
sidebar:
  order: 5
translatedFrom: cd8c0008116be974bcce6e2c148d9c68bbe87d90
claims:
  - says: The charts are one lane per stream stacked on one axis, each at its own scale with its own average line.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: A lane appears only when the activity has the stream, and speed or pace shows, never both.
    proof: src/features/activity/lib/chartConfig.ts
  - says: At least one lane stays on, and the choice is kept for every activity.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: Dragging sideways along a chart moves a marker on the map with no hold, and up and down still scrolls.
    proof: src/shared/charts/useChartGestures.ts
  - says: The intervals or laps table is open and tapping a row marks its range on the map.
    proof: src/features/activity/components/IntervalsTable.tsx
  - says: One row previews the time in each zone and opens a full zones page.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: Samples under the sport's auto-pause speed count as stopped and are left out of the pace line and its average.
    proof: src/features/activity/lib/chartConfig.ts
  - says: The weather lanes show the air temperature, feels-like, wind and gust intervals.icu holds for the activity, and Veloq asks no weather service.
    proof: src/features/activity/lib/chartConfig.ts
---

Die Diagramme sind der erste Tab einer Aktivität. Jeder Datenstrom, den die Aktivität hat, bekommt eine Spur, und die Spuren stapeln sich auf einer gemeinsamen Achse, sodass du den Blick die Seite hinunterwandern lassen kannst: der Anstieg in der Höhenspur, darunter die Herzfrequenz, die klettert.

## Spuren

Mit den Chips schaltest du Spuren ein und aus:

| Chip | Zeigt |
|---|---|
| Power | Watt |
| HR | Herzfrequenz |
| Cad | Trittfrequenz, beim Laufen in Schritten pro Minute |
| Speed | für jede Sportart, die nicht als Pace gelesen wird |
| Pace | für Läufe und Spaziergänge sowie für Schwimmen pro 100 m oder 100 yd | <!-- figure: the swim pace unit in activity/lib/chartConfig.ts -->
| GAP | steigungsbereinigte Pace, von intervals.icu |
| Elev | Höhe |
| Grade | geglättetes Gefälle |
| W'bal | W'-Bilanz, von intervals.icu |
| Temp | die Temperatur des Geräts |
| {{label chartTypes.airTemp}} | Lufttemperatur |
| {{label chartTypes.feels}} | gefühlte Temperatur |
| {{label chartTypes.wind}} | Windgeschwindigkeit, mit der Himmelsrichtung des Winds am Punkt, zu dem du ziehst |
| {{label chartTypes.gust}} | Geschwindigkeit der Windböen |

Die vier Wetterspuren sind das Wetter, das intervals.icu für die Aktivität hält, eine Aktivität ohne Wetter hat also keinen solchen Chip. Veloq fragt keinen Wetterdienst. Der Titel jeder Spur endet mit ihrer Quelle, damit die Temperatur des Geräts und die des Wetters nicht verwechselt werden.

Ein Chip erscheint nur, wenn die Aktivität den Datenstrom hat. Ein Schwimmen hat also keinen Power-Chip, und Geschwindigkeit und Pace bekommst du nie zusammen. Steigungsbereinigte Pace und W'-Bilanz kommen von intervals.icu, deshalb haben Aktivitäten aus einer Datei, einer Aufzeichnung oder einem Gesundheitsspeicher keines von beiden.

Beim ersten Mal siehst du Leistung bei einer Sportart, die sie misst, Pace beim Schwimmen und Herzfrequenz bei allen anderen. Mindestens eine Spur bleibt an, und was du wählst, gilt für jede Aktivität. Die Höhe einer Spur schrumpft, wenn Spuren dazukommen, damit alle hineinpassen.

Jede Spur zeichnet ihre eigene Durchschnittslinie. Geschwindigkeit und Pace mitteln die Distanz über die Bewegungszeit, und ein Stück, das langsamer ist als die Auto-Pause-Geschwindigkeit der Sportart, zählt als Stillstand: Es bleibt aus der Pace-Linie und dem Durchschnitt heraus.

Die horizontale Achse kann Distanz oder Zeit sein.

## Einem Punkt folgen

Lege einen Finger auf ein Diagramm und ziehe seitwärts. Auf der Karte folgt eine Markierung. Du musst vorher nicht gedrückt halten. Ziehst du nach oben oder unten, scrollt die Seite weiter. Ein Tippen setzt einen Punkt fest.

Hat eine lange Aktivität mehr Messwerte, als das Diagramm Pixel hat, behält jedes Pixel seinen ersten, niedrigsten, höchsten und letzten Wert, damit die Spitze eines Sprints nicht weggeglättet wird.

Das Diagramm kann den ganzen Bildschirm füllen, wodurch ein Telefon ins Querformat wechselt. **Daten anzeigen** zeigt dasselbe Diagramm als Tabelle, die auch ein Screenreader vorliest.

{{walk activity-charts}}

## Intervalle und Runden

Unter den Spuren steht eine Tabelle, überschrieben mit Intervalle oder Runden, je nachdem, was die Einträge sind, mit Distanz, Zeit, Geschwindigkeit oder Pace, Herzfrequenz und Leistung für jeden. Chips darüber nennen Anzahl und Gesamtzeit pro Zone. Tippe auf eine Zeile, und ihr Bereich wird auf der Karte markiert. Tippe noch einmal, um die Markierung zu löschen. Die Tabelle ist aufgeklappt, nicht eingeklappt.

## Zonen

Eine Zeile gibt eine Vorschau auf die Zeit, die du in jeder Zone verbracht hast. Tippe darauf für die ganze Seite.

{{walk activity-zones}} Woher die Grenzen kommen und warum eine Herzfrequenz auf einer Grenze dort zählt, wo sie zählt, steht unter [Zeit in Zonen](../../maps-and-charts/advanced/time-in-zones/).
