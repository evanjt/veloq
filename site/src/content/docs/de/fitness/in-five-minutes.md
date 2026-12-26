---
title: Fitness in fünf Minuten
description: Der Fitness-Tab, seine vier Seiten und die eine Idee, die erklärt, wessen Zahl du gerade ansiehst.
sidebar:
  order: 2
translatedFrom: 3c57dc3e4abf3463f82c616ca3eff6ca147ce3ed
claims:
  - says: The Fitness tab has four pages, Fitness, Calendar, Performance and Trends.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: One range picker serves the Fitness, Performance and Trends pages, and Performance picks one sport of cycling, running and swimming from a row of icons.
    proof: src/features/fitness/components/FitnessSportRow.tsx
  - says: Trends offers an icon for every sport family the library holds, any number of them chosen, none chosen meaning every sport.
    proof: src/features/fitness/components/TrendsSportRow.tsx
  - says: Choosing cycling, running or swimming on Trends puts Performance on that sport's curve, and choosing a sport with no curve leaves Performance as it was.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: On the Fitness page the range picker sits over a strip of the year's days, and pressing or dragging on it selects a day that the fitness and wellness charts read until it is cleared.
    proof: src/features/stats/components/PeriodDayBar.tsx
  - says: The cards on a page can be hidden or reordered from the screen's edit sheet.
    proof: src/features/fitness/lib/fitnessLayout.ts
  - says: Load, fitness, fatigue and form are intervals.icu's, and a library without intervals.icu has none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
---

Im Tab **{{label navigation.fitness}}** wohnen die Zahlen über _dich_, im Gegensatz zu den Zahlen über eine einzelne Aktivität. Wie fit du bist, wie müde, wie sich deine Bestleistungen schlagen, wie deine Schwellenwerte aussehen.

{{walk tab-fitness}}

## Vier Seiten

Wische zur Seite oder tippe oben auf den Namen.

- **{{label fitnessScreen.places.fitness}}** enthält das Diagramm {{label fitnessScreen.fitnessAndFatigue}} und deine Wellness-Trends. [Fitness, Ermüdung und Form](../fitness-fatigue-and-form/) sagt, wie du es liest.
- **{{label fitnessScreen.places.calendar}}** ist die Wochenkarte, ein Jahr voller Tage, eingefärbt danach, wie lange du in Bewegung warst, und dieses Jahr gegen das letzte.
- **{{label fitnessScreen.places.performance}}** ist deine Leistungs- oder Tempokurve. [Kurven und Bestleistungen](../curves-and-best-efforts/) behandelt sie.
- **{{label fitnessScreen.places.trends}}** sind Trainingszonen, geschätzte FTP, Schwellenwert und aerobe Entkopplung.

Eine Zeitraumauswahl (von einer Woche bis zu einem Jahr) legt die Spanne für Fitness, Leistung und Trends gemeinsam fest. Auf der Fitness-Seite sitzt die Auswahl über einem Streifen der Tage des Jahres, ein Block pro Tag, schattiert danach, wie lange du in Bewegung warst, mit dem gewählten Zeitraum dahinter getönt. Drücke oder ziehe auf dem Streifen, um einen Tag zu wählen: Die Fitness- und Wellness-Diagramme lesen diesen Tag, und **{{label fitnessScreen.clearDay}}** setzt sie zurück. Die Kalenderseite hat keine, und ihre Wochenkarte hat eine eigene Auswahl für Woche, Monat und länger. Leistung hat eine Reihe aus drei Sport-Symbolen (Radfahren, Laufen und Schwimmen) und nennt den Sport, den du wählst. Bis du einen wählst, nimmt Veloq den der drei, den du zuletzt am meisten gemacht hast, oder du stellst **{{label settings.primarySport}}** in den Einstellungen ein. Trends hat ein Symbol für jede Sportart, die du gemacht hast. Tippe so viele an, wie du willst, oder keins, um alles zu zählen. Wählst du dort Radfahren, Laufen oder Schwimmen, wechselt Leistung zur selben Kurve. Ein Sport ohne Kurve, etwa eine Krafteinheit, lässt Leistung, wo es war.

Zieh nach unten, um eine Synchronisierung anzufordern.

## Die eine Idee: Wessen Zahl ist das?

Belastung, Fitness, Ermüdung und Form sind die von intervals.icu. Veloq zeigt sie so, wie intervals.icu sie liefert, und berechnet keine davon selbst:

- **Nur intervals.icu.** Jeder Wert ist der von intervals.icu.
- **intervals.icu plus andere Quellen** (Dateien, Garmin, die eigenen Aufzeichnungen des Telefons). Fitness, Ermüdung und Form sind die Tage von intervals.icu. Eine Aktivität, die intervals.icu nicht hat, hat keine Belastung und trägt dazu nichts bei.
- **Ohne intervals.icu.** Es gibt keine Belastung, Fitness, Ermüdung oder Form. Summen, der Kalender, Kurven, Bestleistungen und Wellness gibt es weiterhin.

[Wessen Zahl es ist](../whose-number-it-is/) geht ins Detail und nennt die kurze Liste der Dinge, die du ohne intervals.icu nicht bekommst.

## Zwei Dinge, die du zuerst tun solltest

1. Öffne die Schaltfläche **{{label fitnessScreen.understandingMetrics}}** am Diagramm. Sie sagt, was die Werte sind und woher sie kommen.
2. Prüfe deine Schwellenwerte. Sie kommen aus deinen Quellen, und deine Zonen und die Zeit in jeder folgen ihnen. [Schwellenwerte und Profil](../thresholds-and-profile/) sagt, woher jeder kommt.

## Die Details

Wenn du die Methode hinter einer Zahl willst, liefern die [Vertiefungsseiten](../#die-details) die Rechnung.
