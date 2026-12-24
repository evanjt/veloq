---
title: Fitness, Ermüdung und Form lesen
description: Was die drei Linien im Fitness-Diagramm bedeuten, wie du die Form-Zonen liest und was Kalender und Wochenkarte dazu beitragen.
sidebar:
  order: 4
translatedFrom: 9947ec04f6eb243dad02803acbd0443e3a782851
claims:
  - says: Fitness, fatigue and form are the days intervals.icu served, and Veloq adds nothing to them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#wellness_days
  - says: A library without intervals.icu holds no fitness, fatigue or form, and an earlier version's are cleared.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: The days default to 42 for fitness and 7 for fatigue.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_FITNESS_DAYS
  - says: Form is rounded fitness minus rounded fatigue, and the same four edges place absolute and percentage form in a zone.
    proof: modules/veloqrs/rust/veloqrs/src/form.rs#FORM_ZONE_BOUNDS
  - says: The Form setting follows the intervals.icu profile on Auto, and reads absolute when the library has no profile.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#reads_form_as_percent
  - says: A day picked on the grid under the period opens its activity, or a picker when it holds several.
    proof: src/app/sheets/day-activities.tsx
---

Das Diagramm {{label fitnessScreen.fitnessAndFatigue}} ist das Erste auf der Seite {{label fitnessScreen.places.fitness}} und das, wofür die meisten Veloq überhaupt öffnen.

{{walk tab-fitness}}

## Die drei Zahlen

- **Fitness** ist deine Trainingsbelastung, gemittelt über eine lange Spanne, {{fact fitness.defaultDays.fitness}} Tage, sofern intervals.icu nichts anderes sagt. Sie steigt langsam und fällt langsam. Sie ist das, was du aufgebaut hast.
- **Ermüdung** ist dieselbe Belastung, gemittelt über eine kurze Spanne, {{fact fitness.defaultDays.fatigue}} Tage. Sie springt nach einer harten Woche hoch und sinkt nach einer Pause. Sie ist das, was du mit dir herumträgst.
- **Form** ist Fitness minus Ermüdung. Positiv heißt, du trägst weniger mit dir herum, als du aufgebaut hast. Negativ heißt, du gehst an deine Reserven.

Alle drei stammen von intervals.icu und werden dort aus den Belastungen berechnet, die es hält. Veloq zeigt sie, wie sie sind, und fügt nichts hinzu, deshalb bewegt eine Aktivität, die intervals.icu nicht hat, keine davon. Eine Bibliothek ohne intervals.icu hat kein Fitness-Diagramm.

## Die Zonen

Das Form-Diagramm unter den Linien ist in Zonen eingefärbt:

- **{{label formZones.highRisk}}**, stark negativ: viel Ermüdung für die Fitness, die dahintersteht.
- **{{label formZones.optimal}}**: der Bereich, in dem meist hart trainiert wird.
- **{{label formZones.greyZone}}**, um null: weder müde noch frisch.
- **{{label formZones.fresh}}**: ausgeruht, bereit fürs Rennen.
- **{{label formZones.transition}}**: so ausgeruht, dass du wahrscheinlich Fitness verloren hast.

Die genauen Grenzen und die Rechnung stehen unter [Fitness, Ermüdung und Form](../advanced/fitness-fatigue-and-form/). Sie sind Richtwerte, keine Regeln. Viele fühlen sich am Rand einer Zone prima und mitten in einer mies.

**{{label settings.formDisplay}}** in den Einstellungen unter {{label settings.display}} legt fest, ob die Form als Zahl oder als Prozentsatz der Fitness angezeigt wird. **{{label settings.formDisplayAuto}}** folgt deinem intervals.icu-Profil und zeigt eine Zahl, wenn du keines hast.

## Einen Tag lesen

Zieh am Diagramm entlang, um jeden Tag abzulesen. Das kleine Raster unter dem Zeitraum ist dein letztes Jahr, ein Quadrat pro Tag, und die getönten Quadrate sind der gewählte Zeitraum. Drücke oder zieh darauf, und Datum, Aktivitäten und Bewegungszeit des Tages treten an die Stelle des Zeitraums. Tippe auf diese Zeile, und der Tag öffnet sich. Hast du an dem Tag mehr als eine Sache gemacht, wählst du aus, welche. Das Kreuz bringt den Zeitraum zurück.

**{{label fitnessScreen.rampRate}}** ist, wie stark sich deine Fitness in der letzten Woche verändert hat, so wie intervals.icu sie angibt. Über einen steilen Anstieg verletzen sich viele, behalte ihn also nach einem Block harter Wochen im Auge.

Tippe auf **{{label fitnessScreen.understandingMetrics}}**, um die geltenden Tage zu sehen und woher die Zahlen kommen. [Wessen Zahl es ist](../whose-number-it-is/) erklärt, warum das wichtig ist.

## Die Kalenderseite

**{{label fitnessScreen.places.calendar}}** gibt dir eine andere Ansicht derselben Wochen:

- Die **Wochenkarte** vergleicht diese Woche, diesen Monat oder eine längere Spanne mit der gleichen Spanne davor: Aktivitäten, Zeit, Distanz und Belastung. Sie zeigt nur dann einen Pfeil, wenn beide Spannen vollständig auf deinem Telefon liegen.
- Der **Aktivitätskalender** zeigt bis zu einem Jahr an Tagen, gefärbt nach der gesamten Bewegungszeit. Berühre und zieh, um Fitness, Ermüdung, Form, Schlaf und Gewicht eines Tages abzulesen.
- Der **Jahresvergleich** stellt dieses Jahr dem letzten gegenüber, Monat für Monat.

Wenn eine Meldung sagt, ein Teil des Zeitraums sei noch nicht heruntergeladen, tippe darauf, und im Verlaufsblatt kannst du den Rest holen.
