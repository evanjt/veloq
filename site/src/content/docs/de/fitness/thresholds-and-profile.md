---
title: Schwellenwerte und Profil
description: Woher deine FTP, Herzfrequenzen und Zonen kommen, wessen Wert zählt und was angezeigt wird, wenn niemand einen angegeben hat.
sidebar:
  order: 7
translatedFrom: 4c595938091e3d8244fb5544c01a945bff95b278
claims:
  - says: A threshold is read for the day of the activity.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: A figure no source gives is blank, never estimated.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: Zone edges are the sport settings', else the defaults.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#zone_bounds
  - says: The Thresholds and profile screen is a row in Settings.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
  - says: An activity's time in each zone is counted against the zones cut from the thresholds.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#settle_zone_times
---

Deine Aktivitäten werden an deinen Schwellenwerten gemessen: der Leistung, Herzfrequenz oder dem Tempo, die du etwa eine Stunde halten könntest. Liegen sie ungefähr richtig, bedeuten deine Belastung, deine Zonen und deine Form etwas.

Veloq übernimmt diese aus deinen Quellen. Du tippst sie nicht in Veloq ein. Öffne **{{label thresholds.title}}** in den Einstellungen unter **{{label settings.groupCollects}}**, um jeden Wert und seine Herkunft zu sehen. Du kommst auch über eine leere Schwellenwert-Karte bei Trends und über den Hinweis bei den Herzfrequenzzonen einer Aktivität, der nach deinem Maximum fragt, dorthin.

{{walk settings-thresholds}}

Öffne oben auf der Seite **{{label thresholds.changes.title}}** für eine datierte Liste jeder Änderung deiner FTP, Schwellenherzfrequenz, maximalen Herzfrequenz und deines Schwellentempos, nach Sportart gruppiert und die neueste zuerst. Eine Änderung öffnet die Aktivität, die sie zuerst trug. Wenn manche Aktivitäten nicht heruntergeladen sind, sagt die Liste, dass frühere Änderungen fehlen können.

Die erste Aktivität, die gegen eine geänderte FTP, Schwellenherzfrequenz oder maximale Herzfrequenz gewertet wurde, sagt das unter **{{label activity.places.changes.scored.title}}** in ihrem Blatt **{{label activity.places.title}}**. Es nennt den Wert und den davor, und nicht mehr.

## Was darauf steht

- **{{label thresholds.profileHeading}}:** Name, Geschlecht, Geburtsdatum, Gewicht und Ruheherzfrequenz.
- **Fitness- und Ermüdungstage** von intervals.icu, wo es sie hat. [Fitness, Ermüdung und Form lesen](../fitness-fatigue-and-form/) sagt, was sie tun.
- **Für Radfahren, Laufen und Schwimmen:** FTP, Schwellenherzfrequenz, maximale Herzfrequenz und Schwellentempo.
- **Zonengrenzen** für Leistung, Herzfrequenz und Tempo.

Jede Zeile zeigt ihren Wert, mit einer Zeile darunter, die die Quelle nennt, zum Beispiel {{label thresholds.profileSource.intervals}}. Ein Wert, den auch eine andere Quelle liefert, wird neben dem ersten aufgeführt.

## Einen Wert ändern

Ändere ihn an seiner Quelle, etwa bei intervals.icu oder Garmin. Veloq liest den neuen Wert bei der nächsten Synchronisierung.

## Wessen Wert zählt

Für eine Aktivität an einem bestimmten Tag nimmt Veloq das Erste davon, das es hat:

1. Eine Quelle, in dieser Reihenfolge: intervals.icu, Garmin, Aktivitätsdateien, das Telefon, Health Connect, Apple Health. [Welcher Wert gewinnt](../../sources/advanced/which-figure-wins/) sagt, wie du die Reihenfolge änderst.
2. Für Ruheherzfrequenz und Gewicht der neueste Wellness-Tag.

## Wenn niemand einen angegeben hat

Ist nichts davon da, bleibt der Wert leer. Veloq schätzt keinen Schwellenwert aus deinen Aktivitäten. Eine Zeile ohne Wert zeigt keinen Wert und keine Quellenzeile.

Was ein Schwellenwert dagegen liefert, ist die Zeit in den Zonen: Die Zeit einer Aktivität in jeder Zone wird gegen die Zonen gezählt, die aus den Schwellenwerten abgeleitet sind. Die Belastung kommt nicht aus einem Schwellenwert. Sie stammt von intervals.icu, und eine Aktivität, die intervals.icu nicht hat, zeigt deshalb keine, nicht eine geratene.

## Zonen

Zonen werden standardmäßig aus deinen Schwellenwerten abgeleitet: Leistung aus deiner FTP, Herzfrequenz aus deinem Maximum, Tempo aus deinem Schwellenwert. Die Zonengrenzen kommen aus den Sporteinstellungen in intervals.icu. Wo keine gesetzt sind, nutzt Veloq seine Standardwerte. Eine Aktivität, die schon die Zonen von intervals.icu mitbringt, behält sie.

[Schwellenwerte und Zonen](../advanced/thresholds-and-zones/) nennt die Standardgrenzen und die Reihenfolge vollständig.
