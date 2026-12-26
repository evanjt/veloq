---
title: Fitness in fünf Minuten
description: Der Fitness-Tab, seine vier Seiten und die eine Idee, die erklärt, wessen Zahl du gerade ansiehst.
sidebar:
  order: 2
translatedFrom: aacfcb1cb6d99daf5515c51a1d3348852b293a88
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
  - says: Trends opens on a Volume card, a bar a day for a week or a month and a bar a week beyond, stacked by sport, whose average leaves out the bar still running.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations/pooled/totals.rs#volume_spans
  - says: Hours, distance or load is one choice for the Trends page, shared by the Volume card and the year comparison.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: The cards on a page can be hidden or reordered from the screen's edit sheet.
    proof: src/features/fitness/lib/fitnessLayout.ts
  - says: With no intervals.icu and no wellness source, the Fitness tab opens on Calendar.
    proof: src/shared/app/fitnessEntry.ts
  - says: Load, fitness, fatigue and form are intervals.icu's, and a library without intervals.icu has none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: The Calendar page holds the Week plan card, eight rows a week, Monday to Sunday then Any day, with arrows to step the week and an Open plan row that opens the Plan screen on that week.
    proof: src/features/fitness/components/sections/WeekPlanCard.tsx
  - says: The week plan is kept on the phone and in its backup, and works with no intervals.icu account.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_read.rs#build_weeks
---

Im Tab **{{label navigation.fitness}}** wohnen die Zahlen über _dich_, im Gegensatz zu den Zahlen über eine einzelne Aktivität. Wie fit du bist, wie müde, wie sich deine Bestleistungen schlagen, wie deine Schwellenwerte aussehen.

{{walk tab-fitness}}

## Vier Seiten

Wische zur Seite oder tippe oben auf den Namen.

- **{{label fitnessScreen.places.fitness}}** enthält das Diagramm {{label fitnessScreen.fitnessAndFatigue}} und deine Wellness-Trends. [Fitness, Ermüdung und Form](../fitness-fatigue-and-form/) sagt, wie du es liest.
- **{{label fitnessScreen.places.calendar}}** ist dein eigener Plan für die Woche, die Wochenkarte und ein Jahr voller Tage, eingefärbt danach, wie lange du in Bewegung warst. [Der Plan-Bildschirm](../the-plan-screen/) behandelt den Plan.
- **{{label fitnessScreen.places.performance}}** ist deine Leistungs- oder Tempokurve. [Kurven und Bestleistungen](../curves-and-best-efforts/) behandelt sie.
- **{{label fitnessScreen.places.trends}}** ist das, was du getrieben hast: dein {{label fitnessScreen.volume}} über den Zeitraum, Trainingszonen und dieses Jahr gegen das letzte.

Ohne intervals.icu und ohne Wellness-Quelle gibt es keine Fitness zu zeigen, also öffnet sich der Tab auf dem **{{label fitnessScreen.places.calendar}}**, der deine eigenen Summen hat.

Eine Zeitraumauswahl (von einer Woche bis zu einem Jahr) legt die Spanne für Fitness, Leistung und Trends gemeinsam fest. Auf der Fitness-Seite sitzt die Auswahl über einem Streifen der Tage des Jahres, ein Block pro Tag, schattiert danach, wie lange du in Bewegung warst, mit dem gewählten Zeitraum dahinter getönt. Drücke oder ziehe auf dem Streifen, um einen Tag zu wählen: Die Fitness- und Wellness-Diagramme lesen diesen Tag, und **{{label fitnessScreen.clearDay}}** setzt sie zurück. Die Kalenderseite hat dieselbe Auswahl und denselben Streifen darüber angeheftet, sodass ein auf einer der beiden Seiten gewählter Tag auf beiden angezeigt wird. Ihre Wochenkarte hat eine eigene Auswahl für Woche, Monat und länger. Leistung hat eine Reihe aus drei Sport-Symbolen (Radfahren, Laufen und Schwimmen) und nennt den Sport, den du wählst. Bis du einen wählst, nimmt Veloq den der drei, den du zuletzt am meisten gemacht hast, oder du stellst **{{label settings.primarySport}}** in den Einstellungen ein. Trends hat ein Symbol für jede Sportart, die du gemacht hast. Tippe so viele an, wie du willst, oder keins, um alles zu zählen. Wählst du dort Radfahren, Laufen oder Schwimmen, wechselt Leistung zur selben Kurve. Ein Sport ohne Kurve, etwa eine Krafteinheit, lässt Leistung, wo es war.

Die Karte **{{label fitnessScreen.volume}}** zeichnet für eine Woche oder einen Monat einen Balken pro Tag und für alles Längere einen Balken pro Woche, Montag bis Sonntag. Jeder Balken ist nach Sportart gestapelt, in der Farbe dieser Sportart, ein Koppeltraining aus Radfahren und Laufen zeigt also beides. Wähle in der Reihe darüber eine Sportart, und nur ihre Balken bleiben, mit neu angepasster Skala. Die zwei Zahlen über den Balken sind der Durchschnitt pro Tag oder Woche und die Summe des Zeitraums. Der Durchschnitt zählt nur Balken, die zu Ende sind, der noch laufende ist also als Umriss gezeichnet und bleibt draußen. Tippe oder ziehe über einen Balken, um seine Daten und Werte an dieselben zwei Stellen zu setzen. **{{label stats.hours}}**, **{{label activity.distance}}** oder **{{label metrics.load}}** ist eine Wahl für die Seite, und der Jahresvergleich folgt ihr. Kraft hat keine Distanz, diese Kombination bekommt also ein leeres Diagramm, das das sagt.

Zieh nach unten, um eine Synchronisierung anzufordern.

## Dein Wochenplan

Die Kalenderseite enthält die Karte **{{label weekPlan.title}}**, unter der Wochenkarte, bis du sie umordnest. Es ist der Plan, den du für die Woche schreibst, in acht Zeilen: Montag bis Sonntag, dann **{{label weekPlan.anyDay}}**. Jede Zeile ist eine Zeile hoch, leer oder voll, die Karte ändert ihre Höhe also nie, wenn Daten eintreffen. Sie enthält den Plan und sonst nichts. Was du getan hast, steht auf der Wochenkarte darunter und auf der Fitness-Seite. Vorausplanen, zurückblättern und zuordnen, was du getan hast, steht unter [Dein Training planen](../planning/).

{{walk fitness-calendar}}

- Tippe auf eine Zeile mit einem Eintrag, um seinen Tag zu öffnen.
- Tippe auf eine leere Zeile, um diesem Tag einen Eintrag hinzuzufügen.
- Mit den Pfeilen oben gehst du zu einer anderen Woche.
- **{{label plan.open}}** am Fuß öffnet den [Plan-Bildschirm](../the-plan-screen/) auf der Woche, die die Karte zeigt, mit dem, was du geplant hast, neben dem, was du getan hast.

Der Plan liegt auf deinem Telefon und in seinem Backup. Er funktioniert ohne intervals.icu-Konto, und eine Veloq-Bibliothek nur mit Dateien, Garmin oder einer Gesundheitsquelle hat genauso einen.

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
