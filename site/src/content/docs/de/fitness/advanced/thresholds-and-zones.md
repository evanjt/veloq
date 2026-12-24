---
title: Schwellenwerte und Zonen
description: An welcher FTP, welchen Herzfrequenzen und welchen Tempi Veloq eine Aktivität misst, woher jeder Wert kommt und wo die Zonengrenzen liegen.
sidebar:
  order: 4
translatedFrom: dd31a0905cee8788e40d40344ee4ecfa5ad7a8fc
claims:
  - says: A threshold is read for the day of the activity.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: The library's sources are tried in order, then the newest wellness day for resting heart rate and weight. A figure none of them gives is blank, never estimated.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: The default source order is intervals.icu, Garmin, files, the phone, Health Connect and Apple Health, and your wellness connector order comes first when you set one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_order.rs#threshold_order
  - says: An activity's heart rate zones fall back to an assumed maximum when no source carries one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_MAX_HR
  - says: Zone edges are the sport settings', else the defaults.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#zone_bounds
  - says: The default power zones are percentages of FTP, with an open top zone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#DEFAULT_POWER_ZONE_PERCENTS
  - says: The default pace zones are percentages of threshold speed, with an open top zone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#DEFAULT_PACE_ZONE_PERCENTS
  - says: The default heart rate zones are fractions of maximum heart rate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_HR_ZONE_UPPER_FRACTIONS
---

Veloq misst eine Aktivität an Schwellenwerten: deiner FTP für die Leistung, deiner Schwellenherzfrequenz und maximalen Herzfrequenz für die Herzfrequenz, deinem Schwellentempo fürs Tempo. Diese Seite sagt, welchen Wert es nimmt und wie die Zonen daraus geschnitten werden.

Die Werte kommen aus deinen Quellen. Du siehst sie in den Einstellungen unter {{label settings.groupCollects}}, auf **{{label thresholds.title}}**. Der Bildschirm ist nur lesbar. Um einen Wert zu ändern, änderst du ihn an seiner Quelle.

{{walk settings-thresholds}}

## Welcher Wert gilt

Ein Wert wird für den Tag der Aktivität gelesen, nicht für heute. Für eine Aktivität und einen Wert nimmt Veloq das Erste davon, das einen hat:

1. Die Quellen der Bibliothek, in dieser Reihenfolge. Die Standardreihenfolge ist intervals.icu, Garmin, importierte Dateien, das Telefon, Health Connect und Apple Health. Wenn du eine Reihenfolge für Wellness-Anbindungen festlegst, [kommt sie zuerst](../../../sources/advanced/which-figure-wins/).
2. Der neueste Wellness-Tag, für Ruheherzfrequenz und Gewicht.

intervals.icu datiert deine FTP, Schwellenherzfrequenz und maximale Herzfrequenz nach den Aktivitäten, die es bewertet hat. Für einen Tag zwischen zweien davon gibt es den Wert der neueren an oder vor diesem Tag an. Ab der neuesten gibt es seine Sporteinstellungen an. Für einen Tag vor der ersten antwortet zuerst der Wert, den eine andere Quelle bis dahin geliefert hat, sodass eine ältere Aktivität von Garmin oder aus einer Datei an der FTP gemessen wird, bei der sie gefahren wurde, nicht an der heutigen.

Hat nichts davon einen Wert, bleibt der Wert leer. Veloq schätzt keinen Schwellenwert aus deinen Aktivitäten, ein Wert, den keine Quelle liefert, wird also nie ergänzt.

Herzfrequenzzonen einer Aktivität ohne Maximum aus irgendeiner Quelle gehen von {{fact thresholds.assumedMaxHr}} bpm aus, und die Karte sagt, dass sie es getan hat.

### Wo jeder Wert steht

Jede Zeile auf dem Bildschirm zeigt den Wert und die Quelle, die geantwortet hat. Wenn mehr als eine Quelle einen Wert liefert, werden die anderen neben der ersten aufgeführt. Ein Wert, den keine Quelle liefert, zeigt keinen Wert.

## Die Zonen

Die Zonengrenzen kommen aus den Sporteinstellungen in intervals.icu, und wo keine gesetzt sind, aus diesen Standardwerten.

| Zonen      | Obere Grenzen                      | Als Anteil von           |
| ---------- | ---------------------------------- | ------------------------ |
| Leistung   | {{fact zones.power}}, dann offen   | FTP                      |
| Herzfrequenz | {{fact zones.heartRate}}         | Maximale Herzfrequenz    |
| Tempo      | {{fact zones.pace}}, dann offen    | Schwellengeschwindigkeit |
