---
title: Schlaf und Wellness
description: Woher deine HRV, Ruheherzfrequenz, dein Schlaf, Gewicht, deine Schritte und Garmin-Werte kommen, wie die Trendlinien geglättet werden und wie du eine Quelle wählst.
sidebar:
  order: 5
translatedFrom: a5a39684936f3d5857434f4f8e4d22ab82a533f0
claims:
  - says: The wellness card charts five measures, HRV, resting heart rate, sleep, sleep score and weight.
    proof: src/features/wellness/components/WellnessTrendsChart.tsx
  - says: The card also draws steps, VO2max, body fat, Body Battery, Garmin stress, respiration and pulse ox, each only when a day holds it.
    proof: src/features/wellness/components/WellnessTrendsChart.tsx#EXTRA_FIGURES
  - says: A day selected on the activity calendar lists the same extra figures after the logged values.
    proof: src/features/fitness/lib/calendarDayReadout.ts#LOGGED_ORDER
  - says: The card is absent when no source gives wellness.
    proof: src/features/wellness/hooks/useHasWellnessSource.ts
  - says: The wellness order screen offers each connector Up and Down, and a way to take wellness from one only.
    proof: src/features/settings/components/WellnessConnectorOrder.tsx
  - says: Each wellness figure is taken from the first source in the order that has it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#resolve_day
  - says: HRV measured by different methods is labelled and never mixed in one trend.
    proof: src/features/wellness/lib/wellnessSourceCopy.ts
  - says: Smoothing offers Auto and a choice of window, and Auto widens with the range.
    proof: src/shared/math/smoothing.ts
---

Unter dem Fitness-Diagramm gibt es eine Karte dafür, wie es deinem Körper geht: **{{label metrics.hrv}}**, **{{label wellness.restingHR}}**, **{{label wellness.sleep}}**, **{{label wellness.sleepScore}}** und **{{label wellness.weight}}**.

{{walk fitness-wellness}}

Wenn keine Quelle Veloq Wellness-Daten liefert, ist die Karte gar nicht da. Wähle einen Zeitraum, und jede Zeile zeigt den niedrigsten, höchsten und durchschnittlichen Wert dafür. Zieh auf einen Tag, um ihn abzulesen.

## Woher jeder Wert kommt

Vier Dinge können Wellness liefern: intervals.icu, eine Garmin-Verbindung, Health Connect auf Android und Apple Health auf iPhone und iPad. Für jeden Tag nimmt Veloq jeden Wert aus der **ersten Quelle in deiner Reihenfolge, die diesen Wert hat**. Die HRV kann von Garmin kommen, während das Gewicht am selben Tag von intervals.icu kommt. Das Gewicht liest nach den vier Quellen auch die Aktivitätsdateien, die du importiert hast.

Standardmäßig lautet die Reihenfolge intervals.icu, Garmin, Health Connect, Apple Health. Sind zwei oder mehr Konnektoren aktiv, erscheint auf dem Konto-Bildschirm ein Regler **{{label sources.wellnessOrder.title}}**. Schiebe einen Konnektor nach oben oder unten, oder stelle **{{label sources.wellnessOrder.useFrom}}** auf einen Konnektor.

Was jede Quelle liefern kann:

- **Garmin** (braucht deinen Garmin-Schlüssel): Ruheherzfrequenz, HRV als Durchschnitt der letzten Nacht, Schlaf, Schlaf-Score, Gewicht, Körperfett, VO2max und Schritte. Nur Garmin liefert außerdem Body Battery, den eigenen Stress, Atmung und Pulsoxymetrie.
- **Health Connect** (Android): Ruheherzfrequenz, HRV, Schlaf und Gewicht.
- **Apple Health** (iPhone und iPad): Ruheherzfrequenz, HRV, Schlaf, Gewicht und Schritte.
- **intervals.icu** ist die einzige Quelle für Muskelkater, Müdigkeit, Stress, Stimmung und Motivation.

## Schritte und Garmins Werte

Unter den fünf Messwerten ergänzt die Karte für jeden der folgenden, den deine Tage enthalten, eine Zeile: **{{label wellness.steps}}**, **{{label wellness.vo2max}}**, **{{label wellness.bodyFat}}**, **{{label wellness.bodyBattery}}**, **{{label wellness.garminStress}}**, **{{label wellness.respiration}}** und **{{label wellness.pulseOx}}**. Eine Zeile ohne Wert im Zeitraum bleibt weg. Zieh auf einen Tag, und die Karte nennt, woher die Schritte und die VO2max dieses Tages kamen, und sagt, welche Werte von Garmin sind.

**{{label wellness.garminStress}}** ist das, was die Uhr gemessen hat. Es ist nicht der Stresswert, den du selbst auf intervals.icu einträgst, und die beiden teilen sich nie eine Zeile. Dieselben Werte erscheinen, wenn du im Aktivitätskalender einen Tag auswählst.

## HRV ist nicht einfach eine Zahl

Garmin, Apple Health und die anderen messen die HRV auf verschiedene Weise. Veloq beschriftet jede („HRV, Durchschnitt über Nacht“, „HRV nach SDNN“). Wechselt eine deiner Quellen mittendrin die Methode, bleibt jede Messung gezeichnet, aber die Linie reißt dort ab, wo die Methode wechselt, und die Glättung reicht nie über den Bruch hinweg. Spanne und Durchschnitt neben der Zeile gelten für die Methode des gezeigten Tages.

## Glättung

Tageswerte sind verrauscht. Tippe auf den Glättungs-Chip, um **{{label wellness.smoothingNone}}**, ein Fenster von 3 bis 28 Tagen oder **{{label wellness.smoothingAuto}}** zu wählen. Auto glättet eine Woche lang nicht und wird breiter, wenn der Zeitraum es wird. Die Linie ist geglättet, aber wenn du auf einen Tag ziehst, ist der Wert der eigene dieses Tages.

## Pfeile in der Übersicht

Auf der Übersichtskarte und im Widget vergleicht ein Pfeil heute mit dem nächsten Wert einen Tag davor (beim Gewicht eine Woche). Er braucht frühere Werte zum Vergleich und ignoriert Änderungen, die zu klein sind, um etwas zu bedeuten: 2 ms HRV, 1 bpm Ruheherzfrequenz, 0.3 kg Gewicht. Gewicht, Ermüdung und Form gelten nie als besser oder schlechter.
