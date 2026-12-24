---
title: Wie die Zeit in den Zonen gezählt wird
description: Wie Veloq für eine Aktivität, die intervals.icu nicht hat, die Zeit in jeder Zone auf dem Telefon zählt und warum es keine Belastung berechnet.
sidebar:
  order: 1
translatedFrom: e37dbaecff8f57929cb6c6ae3d6ae54911b5193b
claims:
  - says: Veloq works out no load, intensity, normalised power, efficiency or decoupling for an activity, and clears any an earlier version worked out.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: An activity intervals.icu serves keeps the zone times intervals.icu gave, and Veloq counts none for it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#settle_zone_times
  - says: A reading is held across the gap to the next one up to a limit, and a longer gap counts as one second.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#held_seconds
  - says: Time in zones is counted per second, with up to seven power zones, against the zones the athlete or the sport settings gave, and power zones only with an FTP.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#zone_times
  - says: Normalised power for a range picked on an activity is the fourth root of the mean fourth power of a rolling mean, and a range shorter than the window has none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#range_normalised_power
  - says: Older activities are counted in pages, newest first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#run_pass
---

Wenn intervals.icu eine Aktivität hält, gehören Belastung, Intensität und Zonenzeiten intervals.icu, und Veloq zeigt sie so, wie sie sind. Für jede andere Aktivität (eine importierte Datei, eine Aufzeichnung vom Telefon, eine Aktivität von einem Garmin-Schlüssel) berechnet Veloq keine Belastung, keine Intensität, keine normalisierte Leistung, keine Effizienz und keine Entkopplung und zeigt lieber keinen Wert als eine Null. Eine Sache zählt Veloq selbst: die Zeit in jeder Zone. Diese Seite zeigt die Rechnung.

## Die Sekunden

Ein Aufzeichnungsgerät kann jede Sekunde einen Messwert speichern oder nur alle paar Sekunden. Veloq verteilt jeden Messwert auf die Sekunden bis zum nächsten, sodass auch ein Gerät, das nur alle paar Sekunden speichert, alle Sekunden zählt. Eine Lücke, die länger als {{fact rideScore.holdSeconds}} Sekunden ist, ist ein Halt des Aufzeichnungsgeräts, und nichts davon zählt als Bewegung.

## Zeit in den Zonen

Jede Sekunde Leistung kommt in eine Zone, bis zu {{fact rideScore.zoneSlots}} davon, und jede Sekunde Herzfrequenz in eine Herzfrequenzzone. Die Grenzen sind deine eigenen, wo du sie gesetzt hast, dann die Sporteinstellungen von intervals.icu. Leistungszonen beziehen sich auf eine FTP, deshalb zählt eine Aktivität Leistungszonen nur, wenn an ihrem Tag eine FTP gilt. Eine Aktivität, für die weder Zonen noch eine FTP aus einer Quelle vorliegen, hat keine Zonenzeiten: Veloq greift nicht auf eigene Zonen zurück.

Woher die Zonen und Schwellenwerte kommen, steht unter [Schwellenwerte und Zonen](../thresholds-and-zones/).

## Normalisierte Leistung für einen Bereich

Wenn du im Diagramm einer Aktivität einen Bereich wählst, gibt Veloq die normalisierte Leistung für diesen Bereich an. Es nimmt den gleitenden Mittelwert der Leistung über {{fact rideScore.rollingSeconds}} Sekunden, hebt jeden Mittelwert in die vierte Potenz, bildet den Durchschnitt davon und zieht dann die vierte Wurzel. Ein Bereich, der kürzer als das Fenster ist, hat keinen Wert. Es ist ein Wert für den Bereich, den du gewählt hast, und er fließt in keine Belastung ein.

## Eine große Bibliothek aufholen

Veloq zählt ältere Aktivitäten {{fact rideScore.pageSize}} auf einmal, die neueste zuerst, damit das Telefon flüssig bleibt, während eine große Bibliothek aufholt.
