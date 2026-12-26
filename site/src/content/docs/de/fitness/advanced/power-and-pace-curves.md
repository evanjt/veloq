---
title: Leistungs- und Tempokurven
description: Wie die Leistungskurve und die Tempokurven auf dem Telefon berechnet werden und was nur intervals.icu liefert.
sidebar:
  order: 3
translatedFrom: bf963e7165bb89cd6fe444861945e5130ed1754d
claims:
  - says: Veloq's own curves hold the best power at 61 durations and the best time at 20 distances.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#POWER_DURATIONS
  - says: Only the first stretch of an activity, up to a longest length, is read for the curves, and a missing reading or a gap in the clock reads as nought.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#resample_1hz
  - says: The pace chart shows D' and R² beside the model intervals.icu serves.
    proof: src/features/stats/components/PaceCurveChart.tsx
  - says: The pace curve's distances run from the shortest to the marathon.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#PACE_DISTANCES
  - says: No day's eFTP is fitted on the phone, and one an earlier version fitted is cleared.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local/daily.rs#clear_fitted_eftp
  - says: No critical power, critical speed or threshold pace is fitted on the phone, and the ones an earlier version fitted are cleared once.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local/daily.rs#clear_fitted_figures
  - says: The curves are kept for windows of seven, thirty, forty-two, ninety, a hundred and eighty and three hundred and sixty-five days, and for all time.
    proof: modules/veloqrs/rust/veloqrs/src/net/offline_prefetch.rs#CURVE_DAYS
  - says: The FTP line on the power curve is the cycling FTP the Thresholds page shows, from intervals.icu's sport settings or a file, never an estimate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#cycling_ftp
  - says: The chart tells you when its curve was worked out on the phone from your own activities.
    proof: src/features/stats/components/PowerCurveChart.tsx
---

Eine Leistungskurve beantwortet eine Frage: Welche Leistung hast du für jede Dauer am längsten gehalten? Eine Tempokurve beantwortet dasselbe fürs Laufen und Schwimmen: Wie schnell bist du jede Distanz gelaufen oder geschwommen?

Wo intervals.icu die Kurven liefert, zeichnet Veloq die von intervals.icu, mit seinen Leistungsmodellen. Für Aktivitäten, die es nicht liefert, rechnet Veloq die Kurven auf dem Telefon aus und sagt das im Diagramm.

## Die Kurven

Für jede Aktivität behält Veloq ihre Bestleistung bei {{fact curves.durations.length}} Zeitdauern, vom kürzesten Antritt bis zu zwei Stunden, und bei {{fact curves.distances.length}} Distanzen. Eine Bibliothekskurve nimmt die Bestleistung jeder Aktivität im Zeitfenster. Die Zeitfenster sind die letzten 7, 30, 42, 90, 180 und 365 Tage sowie die gesamte Zeit.

Veloq liest höchstens {{fact curves.maxRideHours}} Stunden einer Aktivität, denn mehr als das ist eine Aufzeichnung, die weitergelaufen ist. Ein fehlender Leistungswert zählt als null Watt. Ein Messwert gilt für die Sekunden bis zum nächsten, über die Lücke hinweg, die die Uhr der Aktivität meist lässt: den mittleren Schritt oder den längsten Schritt bis zu zehn Sekunden, der immer wiederkehrt. So wird eine Uhr, die nur bei einer Änderung schreibt, ein bis acht Sekunden auseinander, als lückenlos gelesen. Eine längere Lücke oder ein einzelner Halt des Rekorders ist ein Aussetzer: Er zählt bei der Leistung als null Watt und beendet bei der Herzfrequenz den Lauf. Bei der Pace ist ein Schritt, der schneller ist, als ein Mensch sich bewegen kann (12,5 m/s beim Laufen, 8 m/s beim Gehen, 4 m/s beim Schwimmen), ein schlechter GPS-Punkt, und die Leistung wird dort unterbrochen, statt den Sprung gutzuschreiben. <!-- figure: the gap and speed limits in persistence/fitness/curves_local.rs -->

{{walk fitness-power-curve}}

## Modelle

Veloq passt kein eigenes Modell an. Wo intervals.icu eine Kurve liefert, werden seine Modelle (kritische Leistung, W′ und die übrigen, beim Laufen kritische Geschwindigkeit und D′) so gezeigt, wie es sie gesendet hat. Eine Kurve, die auf dem Telefon berechnet wurde, zeigt deine Bestleistungen und kein Modell. Dasselbe gilt für eine gelieferte Kurve, deren Bestleistungen sich verschoben haben, nachdem intervals.icu entfernt wurde, denn dann beschreibt das Modell sie nicht mehr.

## Geschätzte FTP

Auf dem Telefon wird keine geschätzte FTP berechnet. Ein Tag zeigt den Wert, den intervals.icu geliefert hat, oder keinen, und eine Schätzung wird nie als deine FTP genommen. Dasselbe gilt für das Schwellentempo: Ein Wert ist einer, den intervals.icu geliefert hat.

Eine Version, die diese Werte selbst angepasst hat, hat in manchen Bibliotheken welche zurückgelassen. Beim nächsten Auffrischen der Werte der Bibliothek löscht Veloq die kritischen Geschwindigkeiten, die es angepasst hatte, und nimmt die Schwellentempo-Werte an Tagen mit einem Lauf oder Schwimmen heraus, den intervals.icu nicht liefert. Jeden anderen Wert lässt es stehen.

## Die FTP-Linie

Die gestrichelte FTP-Linie auf der Leistungskurve trägt die Beschriftung „FTP-Einstellung“. Sie liest die Rad-FTP, die {{label thresholds.title}} zeigt, aus deinen intervals.icu-Sporteinstellungen oder einer Aktivitätsdatei, und nie eine Schätzung. Ein Wert, den du unter {{label thresholds.title}} eintippst, verschiebt die Linie nur dort, wo Veloq diese Aktivität bewertet hat. Wo intervals.icu die FTP liefert, tut er es nicht.

## Was bei intervals.icu bleibt

Manche Kurven und Werte gehören immer nur intervals.icu: die Kurve des steigungsbereinigten Tempos, die W′-Bilanz, TRIMP und Strain, die Erholung der Herzfrequenz und die zusätzlichen Leistungsmodelle. Eine Bibliothek ohne intervals.icu zeigt sie nicht.
