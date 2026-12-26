---
title: Die Analyseseiten
description: Was Umfang, Kurven, Zonen, Zeiträume und Erkunden auf einem Computer berechnen, und die Grenzen und Regeln hinter jedem Wert.
sidebar:
  order: 1
translatedFrom: 5bfd95b778851f01aa1c52a9bc0b9dd51dd30d2c
claims:
  - says: The Analysis group lists Fitness, Volume, Curves, Zones, Periods, Explore and Insights.
    proof: web/connect/pages.ts#NAV
  - says: Volume groups by week, month or year, measures time, distance, climb, load or the count of activities, and draws totals or a running total through the year.
    proof: web/connect/volume.ts#MEASURES
  - says: A power curve is read for cycling, a pace curve for running and swimming, and a heart rate curve for cycling and running.
    proof: web/connect/curves.ts#KIND_SPORTS
  - says: Grade-adjusted pace is offered for a running pace curve.
    proof: web/connect/curves.ts
  - says: Power zones are set for cycling only, and the other sports are read by heart rate.
    proof: web/connect/zones.ts#hasPowerZones
  - says: Zones groups time by week or month and shows it as time or as a share.
    proof: web/connect/zones.ts#zonesChoices
  - says: Explore draws any of thirteen figures against another, or a figure against the date.
    proof: web/connect/explore.ts#FIGURES
  - says: Explore fits an ordinary least squares line, and its spread is the square root of the squared residuals over the points less two, and zero for two points.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/activity_columns.rs#fit_line
  - says: No line is drawn for fewer than two points or for points that all share one horizontal value.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/activity_columns.rs#fit_line
  - says: Normalised power, efficiency factor and decoupling are intervals.icu's, and are blank for an activity it does not hold.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs
  - says: A change on Periods is marked only when it passes a deadband set for each figure, and fatigue, form, climb and load carry no good or bad.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend_table.rs#TREND_METRICS
  - says: The percentage change is the move over the earlier total, rounded, and absent when the earlier total is not above zero.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/trends.rs#stat_trend
  - says: No change is judged while either period is not fully on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/trends.rs#summary_comparison
---

Die Analyseseiten stehen in der Gruppe **{{label connectPage.nav.analysis}}** der Seitenleiste. Sie lesen dieselbe Bibliothek wie das Telefon und ergänzen die Wahlmöglichkeiten, für die ein breiter Bildschirm gut ist: jeder Zeitraum, mehrere Sportarten auf einmal, und jede Wahl steht in der Adresse der Seite, sodass ein Lesezeichen oder ein kopierter Link dasselbe Diagramm wieder öffnet.

{{walk connect-fitness}}

## Umfang

**{{label connectPage.volume.bucketLabel}}** ist eine Woche, ein Monat oder ein Jahr. **{{label connectPage.volume.measureLabel}}** ist Zeit, Distanz, Anstieg, Belastung oder die Anzahl der Aktivitäten. **{{label connectPage.volume.viewLabel}}** sind die Summen jedes Zeitfachs oder **{{label connectPage.volume.view.cumulative}}**, was durch das Jahr läuft. Aktivitäten ohne aufgezeichnete Belastung werden getrennt gezählt, damit eine Belastungssumme nie so gelesen wird, als stünde bei ihnen eine Null.

## Kurven

Eine Kurve ist der beste Wert, den du für jede Dauer erreicht hast, jeweils für eine Sportart: Leistung beim Radfahren, Pace beim Laufen und Schwimmen und Herzfrequenz beim Radfahren und Laufen. Eine Lauf-Pace-Kurve kann **{{label connectPage.curves.gap}}** sein.

Ein Diagramm fasst bis zu {{fact link.curveWindows}} Fenster, jedes ein Zeitraum, sodass dieses Jahr über dem {{label connectPage.curves.lastYearSameDates}} des Vorjahres liegen kann. Ein Fenster ohne Leistung darin sagt das, statt eine flache Linie zu zeichnen.

## Zonen

**{{label connectPage.zones.kind}}** ist Leistung oder Herzfrequenz. Leistungszonen gibt es nur für das Radfahren, jede andere Sportart wird nach Herzfrequenz gelesen. Die Zeit in jeder Zone wird nach Woche oder Monat zusammengefasst und als Zeit oder als Anteil gezeigt. Die Zonen sind die aus den Einstellungen, also verschiebt eine Änderung an einer Schwelle, was diese Seite zählt. [Schwellen und Zonen](../../../fitness/advanced/thresholds-and-zones/) sagt, woher sie kommen.

## Zeiträume

Zwei Zeiträume nebeneinander, **{{label connectPage.periods.a}}** und **{{label connectPage.periods.b}}**, mit der Summe jedes Werts und der Veränderung dazwischen. **{{label connectPage.periods.swap}}** vertauscht sie.

Die Felder für Zeit in Zonen und Kurven lesen eine Sportart, die darüber gewählt und in der Adresse gehalten wird. Die Seite beginnt mit der Sportart mit der meisten Zeit in beiden Zeiträumen. Radfahren wird nach Leistung gelesen. Laufen und Schwimmen werden für die Zonen nach Herzfrequenz und für die Kurve nach Pace gelesen.

Eine Markierung wird nur gezeichnet, wenn die Veränderung eine Totzone überschreitet, die zum jeweiligen Wert gehört: Fitness und Ermüdung müssen sich um mehr als einen Punkt bewegen und die Form um doppelt so viel, denn die Form ist die Differenz der beiden. Die Prozentangabe ist die Veränderung im Verhältnis zur früheren Summe, auf eine ganze Zahl gerundet, und sie entfällt, wenn die frühere Summe null ist.

Ermüdung, Form, Anstieg und Belastung tragen kein Gut oder Schlecht, denn ein höherer Wert ist weder das eine noch das andere. Fitness sowie die Stunden, Aktivitäten und Distanz einer Woche tun es.

Wenn einer der beiden Zeiträume nicht vollständig auf dem Telefon liegt, sagt die Seite **{{label connectPage.periods.partial}}** Die Summe dessen, was das Telefon hält, ist nicht die Summe des Zeitraums, und eine Veränderung dagegen wäre eine, die du nie gemacht hast.

## Erkunden

**{{label connectPage.explore.xAxis}}** und **{{label connectPage.explore.yAxis}}** nehmen je einen von dreizehn Werten, und die waagerechte Achse kann stattdessen das **{{label connectPage.explore.figure.date}}** sein, was einen Wert über die Zeit zeichnet. Die Abfrage umfasst die neuesten {{fact link.exploreMostActivities}} Aktivitäten des Zeitraums, sodass ein weiter Zeitraum bei einer großen Bibliothek die jüngsten zeichnet.

Die Linie ist eine Anpassung nach der Methode der kleinsten Quadrate, `y = a + bx`. Die Streuung daneben zeigt, wie weit die Punkte von der Linie entfernt liegen: die Quadratwurzel aus der Summe der quadrierten Abstände, geteilt durch die Anzahl der Punkte minus zwei. Eine Linie durch ein einzelnes Paar passt genau, also ist ihre Streuung null. Für einen einzelnen Punkt wird keine Linie gezeichnet, ebenso wenig, wenn alle Punkte denselben waagerechten Wert haben.

Drei der Werte stammen von intervals.icu, und Veloq berechnet keinen davon selbst: **{{label connectPage.explore.figure.normalisedPower}}**, **{{label connectPage.explore.figure.efficiencyFactor}}** und **{{label connectPage.explore.figure.decoupling}}**. Eine Aktivität, die intervals.icu nicht hat, ist bei allen dreien leer, nicht null.
