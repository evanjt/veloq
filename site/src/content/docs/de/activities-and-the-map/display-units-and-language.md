---
title: Anzeige, Einheiten und Sprache
description: Hell und Dunkel, metrisch und imperial, wie die Form angezeigt wird, deine Hauptsportart und die Sprachen, die Veloq spricht.
sidebar:
  order: 9
translatedFrom: be3a3ce3c6ea82b91d30db16b1d636d511f0a44c
claims:
  - says: Appearance is System, Light or Dark.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: Units are Auto, Metric or Imperial, and Auto follows intervals.icu's setting when there is one and the phone's otherwise.
    proof: src/shared/app/UnitPreferenceStore.ts
  - says: Form can be shown as Auto, Absolute or Percent, and its row is drawn only when a connected source brings fitness.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: The primary sport is Cycling, Running or Swimming.
    proof: src/features/settings/components/DisplaySettings.tsx
  - says: Text follows the phone's size, grids and chart labels stop growing at 1.3 times, and from 2 times grids go to one column.
    proof: src/shared/ui/useLargeText.ts
  - says: Veloq is in seventeen locales, with System following the phone.
    proof: src/i18n/types.ts
---

**{{label settings.display}}** ist die erste Zeile unter „Erscheinungsbild“ in den Einstellungen.

{{walk settings-display}}

## Design

**System**, **Hell** oder **Dunkel**. System folgt dem Telefon.

## Einheiten

**{{label settings.units}}**: Auto, Metrisch oder Imperial. Auto folgt der Einheiteneinstellung bei intervals.icu, wenn du dort eine hast. Sonst folgt es dem Telefon, und wo das Telefon nichts sagt, der Region: Die USA, Liberia und Myanmar sind imperial.

## Form

**{{label settings.formDisplay}}** legt fest, wie die Form angezeigt wird: Auto, als absolute Zahl oder als Prozentwert. Die Form kommt von intervals.icu, also erscheint die Zeile nur, wenn eine verbundene Quelle Fitness liefert. Hat die Bibliothek keine, wird sie nicht angezeigt.

## Hauptsportart

**{{label settings.primarySport}}**: Radfahren, Laufen oder Schwimmen. Die Sportart, die Veloq als deine behandelt.

## Sprache

**{{label settings.language}}** listet Dänisch, Deutsch (Deutschland und Schweiz), Englisch (Australien, Großbritannien und USA), Spanisch (Spanien und Lateinamerika), Französisch, Italienisch, Japanisch, Niederländisch, Polnisch, Portugiesisch (Portugal und Brasilien) und vereinfachtes Chinesisch auf, dazu **System**, das dem Telefon folgt. Das sind zusammen siebzehn, wenn man jede regionale Fassung einzeln zählt. Das australische Englisch und das Schweizer Deutsch sind mit Absicht im Ton der jeweiligen Gegend geschrieben.

## So, wie du es brauchst

Der Text folgt der Größe, die du am Telefon eingestellt hast. Zahlenraster, Diagrammbeschriftungen und die Tab-Leiste wachsen nur bis zum 1,3-Fachen, damit sie lesbar bleiben und an ihrem Platz. Darüber verlieren die Raster eine Spalte, und ab der doppelten Größe haben sie nur noch eine. Schaltflächen sind auf dem iPhone mindestens 44 Punkte groß und unter Android 48. „Bewegung reduzieren“ wird beachtet, auch bei Karten. <!-- figure: the tap target sizes in theme/spacing.ts and the 1.3 and 2 times steps in DenseText and useLargeText -->

Diagramme sagen einem Screenreader ihre Punkte an, und **Daten anzeigen** zeigt jedes Diagramm als Tabelle. Cluster-Punkte auf der Karte werden mit ihrer Anzahl angesagt.

Auf einem Tablet oder einem aufgeklappten Telefon setzen Kartenseiten das Sheet neben die Karte, und unter iOS drehen sich diese Fenster mit dem Gerät. Telefone bleiben aufrecht, außer einem Diagramm im Vollbild.
