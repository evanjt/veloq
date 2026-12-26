---
title: Routen und Abschnitte
description: Wie Veloq die Straßen findet, die du immer wieder fährst, und was es damit macht.
sidebar:
  order: 1
translatedFrom: bd6185168579224bc0bbe2577f8edaa4b7092c10
claims:
  - says: Routes and sections are found on the phone, from the GPS tracks already in your library.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs
  - says: A route groups whole activities that follow the same path.
    proof: modules/veloqrs/rust/tracematch/src/grouping.rs
---

Du fährst dieselben Straßen. Veloq merkt das.

Eine **Route** ist eine ganze Ausfahrt, die du mehr als einmal gemacht hast, wie die Sonntagsrunde. Ein **Abschnitt** ist ein Stück Straße innerhalb deiner Ausfahrten, das du immer wieder überquerst, wie der Berg am Ortsausgang. Routen beantworten „Wie schlägt sich diese Aktivität im Vergleich?“. Abschnitte beantworten „Wie bin ich diesen Berg hinaufgekommen, jedes Mal?“.

Beides wird auf deinem Telefon berechnet, aus Strecken, die du schon hast. Dafür wird nichts irgendwohin gesendet.

## Hier geht's los

- [In fünf Minuten](in-five-minutes/): was du siehst und worauf du tippst.
- [Einen Abschnitt lesen](reading-a-section/): die Zeiten, der Rekord, der Trend.
- [Einen Abschnitt korrigieren](fixing-a-section/): umbenennen, kürzen, zusammenführen, ausschalten.
- [Wenn sich ein Abschnitt oder eine Route ändert](when-a-section-changes/): warum sich eine Linie verschiebt, teilt, zusammenführt oder verschwindet, und wie du das liest.
- [Einer Route folgen](following-a-route/): eine gespeicherte Route fahren, während das Telefon mitzählt.

## Die Details

Für den Fall, dass du die Methode und die Zahlen willst.

- [Wie Abschnitte gefunden werden](advanced/how-sections-are-found/)
- [Wie Routen zugeordnet werden](advanced/how-routes-are-matched/)
- [Wann eine Zeit ein Rekord ist](advanced/when-a-time-is-a-record/)
- [Feinabstimmung](advanced/tuning/)
- [Konstanten](advanced/constants/)
