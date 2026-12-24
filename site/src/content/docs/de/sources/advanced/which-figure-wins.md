---
title: Welcher Wert gewinnt
description: Was passiert, wenn zwei Quellen dieselbe Aktivität oder den Schlaf, das Gewicht oder den Puls desselben Tages halten.
sidebar:
  order: 1
translatedFrom: 4a44b0d06651a3d5a0df3182cefefee19b6ef15c
claims:
  - says: An activity from a second source joins the row that already holds it, found by its source's own reference first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_sources.rs
  - says: Otherwise a file carrying both a recording device's serial number and creation time joins the row with the same pair.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#existing_ride_for
  - says: Failing that, an activity joins the row with the same sport that started within the tolerance, a sport the file could not name matches any, and an exact sport is tried first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#existing_ride_for
  - says: For a lift, one side of which this phone recorded, two lifts are one workout when they run at once for at least half of the shorter, even when their starts are apart.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#overlapping_lift_for
  - says: Garmin and intervals.icu each name an activity once, so a row that holds one of their activities does not take a second from the same source.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_door.rs#exclusive
  - says: When more than one row fits, nothing is linked and the activity is stored as a row of its own.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_identity.rs#Ambiguous
  - says: Each part of an activity is stamped with the source that last wrote it, and the parts are the points, the sample series, the laps, the figures, the zones, the intervals.icu figures and the exercise sets.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_parts.rs#stamp
  - says: A source that joins a row adds its reference to it, and each part it gives is stamped with it, while a part it does not give keeps the source that gave it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_parts.rs#stamp
  - says: A phone lift paired by hand with a recording of the same day becomes one row, and the phone's session, sets and sources move onto it, with its file kept beside the other.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#pair_lift
  - says: A pairing made by hand is held by the row's sources, which are asked before anything else, so a later sync finds the pair rather than undoing it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_door.rs#held
  - says: A phone recording of a lift that the athlete parted from its pair is never paired again by Veloq, from either side.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#holds_parted
  - says: The phone's own upload of a lift is that lift's copy on intervals.icu, so it is not a second workout beside the watch's copy.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#own_lift_upload
  - says: A source that stops serving an activity is marked gone, not deleted.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_sources.rs
  - says: A wellness day resolves group by group, and the first source in the order that holds any value of the group gives the whole group.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
  - says: Fitness, fatigue, ramp rate and eFTP come from intervals.icu alone, and are blank without it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#LOCAL_LAST
  - says: HRV, resting heart rate, sleep, steps, VO2 max, weight and body fat are tried in intervals.icu, Garmin, Health Connect, Apple Health, then imported files.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#DEVICES
  - says: An account export's daily summaries, sleep, HRV, weighings and VO2 max are stored as imported files' wellness, one day at a time.
    proof: modules/veloqrs/rust/veloq-import/src/wellness.rs#read
  - says: The watch's own monitoring, sleep, HRV and weight files in an account export fill the days and figures its JSON lacks, and the JSON leads on a day both hold.
    proof: modules/veloqrs/rust/veloq-import/src/wellness.rs#into_days
  - says: Soreness, fatigue, stress, mood and motivation come from intervals.icu alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#SelfReport
  - says: Your connector order puts the connectors you list first, and leaves the rest after them in the default order.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#from_connectors
  - says: Taking wellness from one connector only gives that connector's rows alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#from_connectors
  - says: The order is shown when two or more connectors are held, and changing it resolves every wellness day again.
    proof: src/features/settings/components/WellnessConnectorOrder.tsx#WellnessConnectorOrder
---

Eine Bibliothek hält jede Aktivität einmal, egal wie sie ankommt, es sei denn, eine Quelle benennt eine Aktivität für sich. Sie hält auch die Werte jedes Tages einmal, egal wie viele Quellen sie melden. Diese Seite sagt, wie Veloq entscheidet, was was ist und was zwei bleibt.

## Eine Aktivität, mehrere Quellen

Eine Aktivität kann von intervals.icu zu dir kommen, von einem Garmin-Schlüssel, aus einer Datei und aus einer Aufzeichnung auf diesem Telefon. Bevor eine Aktivität aus einer davon gespeichert wird, fragt Veloq, ob die Bibliothek sie schon hat.

{{diagram ride-from-several-sources}}

Zwei Dinge klären die Frage über die Referenz hinaus, die eine Quelle ihrer eigenen Aktivität gibt:

- Eine Datei, die ein Gerät geschrieben hat, trägt die Seriennummer des Geräts und den Zeitpunkt, zu dem die Datei erstellt wurde. Hat eine gespeicherte Aktivität dasselbe Paar, sind sie eine Aktivität. So treffen sich die eigene Datei eines Radcomputers und eine Kopie davon.
- Sonst entscheiden Start und Sportart. Zwei Starts gelten als einer, wenn sie höchstens {{fact rides.sameStartSeconds}} Sekunden auseinanderliegen. Eine Datei, die ihre Sportart nicht nennen kann, passt zu jeder Sportart, aber eine Übereinstimmung mit einer genauen Sportart wird zuerst versucht. Bei einem Krafttraining, das dieses Telefon aufgezeichnet hat, wird als Nächstes die Zeit versucht, in der es lief, wie der nächste Abschnitt sagt.

Passt mehr als eine gespeicherte Aktivität, verknüpft Veloq nichts und speichert die Aktivität als eigene Zeile.

Eine Aktivität, die zu einer Zeile kommt, hält fest, dass diese Quelle sie hat. Liefert die Quelle die Aktivität später nicht mehr, wird der Eintrag als verschwunden markiert, und die Aktivität bleibt.

## Krafttrainings, nach der Zeit abgeglichen, in der sie liefen

Eine Aufzeichnung einer Krafteinheit von der Uhr und vom Telefon beginnt oft Minuten versetzt, weil die zweite nach der ersten gestartet wird. Ist also eine Seite ein Krafttraining, das dieses Telefon aufgezeichnet hat, versucht Veloq zuerst die Startregel und, wenn sie keine Zeile findet, diese: Zwei Krafttrainings sind ein Training, wenn sie mindestens die Hälfte des kürzeren gleichzeitig laufen.

Die Regel gilt für Krafteinheiten und jedes Training ohne Spur, das zur Kraftfamilie gehört. Sie gilt nicht für Ausdauereinheiten, denn zwei Einheiten können sich überschneiden, ohne eine zu sein, deshalb behalten sie die Startregel allein. Wie bei der Startregel wird nichts verknüpft, wenn mehr als ein gespeichertes Krafttraining passt.

Ein Paar, das Veloq nicht für dich findet, kannst du von Hand bilden, auf der Seite des Krafttrainings. Die Seite [Krafttraining](../../../recording/strength-workouts/) hat die Schritte.

## Was zwei bleibt

Garmin und intervals.icu benennen jede eine Aktivität nur einmal. Hält eine Zeile also schon eine Aktivität von einer der beiden, ist eine zweite Aktivität derselben Quelle eine andere Aktivität und bleibt eine eigene Zeile. Eine Datei, eine Telefonaufzeichnung und eine Gesundheitseinheit benennen eine Aktivität nicht nur einmal, zwei Dateien einer Aktivität teilen sich also eine Zeile.

Der eigene Upload eines Krafttrainings vom Telefon zu intervals.icu ist die Kopie dieses Trainings und kein zweites Training neben der Kopie der Uhr. Eine Telefonaufzeichnung, die die Athletin oder der Athlet von ihrem Paar getrennt hat, wird von Veloq von keiner Seite wieder zugeordnet, bis sie oder er sie von Hand paart.

## Welche Quelle welchen Teil lieferte

Eine Aktivität ist nicht eine Sache. Die Zeile hält für jeden Teil fest, welche Quelle ihn geliefert hat: die gespeicherten Punkte, die Messreihen (Puls, Leistung und der Rest), die Runden, die bewerteten Werte, die Zeit in jeder Zone, die Werte, die intervals.icu geliefert hat, und die Übungssätze. Ein Teil trägt die Quelle, die ihn zuletzt geschrieben hat. Schreibt dieselbe Quelle ihn erneut, ändert sich nichts.

Eine Quelle, die zu einer Zeile kommt, fügt ihre eigene Referenz hinzu. Die Teile, die sie liefert, werden mit dieser Quelle gestempelt, und ein Teil, den sie nicht liefert, behält die Quelle, die ihn geliefert hat.

## Ein Tag, mehrere Quellen

Ein Wellness-Tag kann Werte von intervals.icu, von Garmin, von Health Connect, von Apple Health und aus importierten Dateien halten. Der Tag zeigt jede **Gruppe** von Werten aus einer Quelle:

| Gruppe | In dieser Reihenfolge versucht |
|---|---|
| Fitness, Ermüdung, Anstiegsrate und eFTP | nur {{label sources.kind.intervals}}, leer ohne sie |
| HRV, Ruhepuls, Schlaf, Schritte, VO2 max, Gewicht, Körperfett | {{label sources.kind.intervals}}, {{label sources.kind.garmin}}, {{label sources.kind.healthConnect}}, {{label sources.kind.appleHealth}}, {{label sources.kind.files}} |
| Muskelkater, Ermüdung, Stress, Stimmung, Motivation | nur {{label sources.kind.intervals}} |

{{diagram wellness-day-resolves}}

Importierte Dateien kommen zuletzt, weil sie nichts auffrischt. Ein Kontoexport bringt deine alten Tage mit, aus seinen Zusammenfassungen und aus den eigenen Schlaf-, HRV-, Monitoring- und Gewichtsdateien der Uhr, und jede noch aktive Quelle führt an einem Tag, den beide halten.

Die erste Quelle in der Liste, die irgendeinen Wert der Gruppe hält, liefert die ganze Gruppe. Eine Schlafdauer und ein Schlafwert kommen deshalb nie aus verschiedenen Quellen, und ein HRV-Wert behält die Methode der Zeile, aus der er kam.

## Die Reihenfolge ändern

Bei zwei oder mehr verbundenen Quellen listet die Kontoseite sie auf und zeigt **{{label sources.wellnessOrder.title}}**. {{label sources.wellnessOrder.rule}}

{{gallery sources-list two-sources}}

{{gallery wellness-connector-order two-connectors}}

Die Reihenfolge, die du festlegst, gilt für jede Gruppe, die dieser Connector bedient. Ein Connector, den du aus der Liste lässt, folgt den gelisteten in der Standardreihenfolge. Stellst du **{{label sources.wellnessOrder.useFrom}}** auf einen Connector, geht das bei den gemessenen Werten weiter: HRV, Ruhepuls, Schlaf, Schritte, VO2 max, Gewicht und Körperfett kommen dann nur aus den Zeilen dieses Connectors und zeigen an einem Tag, den er nicht hält, keinen Wert. Fitness, Ermüdung, Anstiegsrate, eFTP und die Werte dafür, wie du dich gefühlt hast, ändern sich nicht. Werte, die die anderen Quellen halten, werden ausgeblendet, nicht gelöscht.

Die Reihenfolge zu ändern aktualisiert jeden Wellness-Tag, und die App sagt das dazu, solange es läuft.
