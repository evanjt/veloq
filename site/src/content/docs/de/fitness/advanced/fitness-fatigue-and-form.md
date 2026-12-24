---
title: Fitness, Ermüdung und Form
description: Woher Fitness, Ermüdung, Form und Anstiegsrate kommen, was eine einzelne Aktivität zu ihnen beiträgt und wie Form gelesen wird.
sidebar:
  order: 2
translatedFrom: cf86dde65d743c6aac9dc800eebb7487518f8198
claims:
  - says: Fitness, fatigue and form are the days intervals.icu served, and Veloq adds nothing to them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#wellness_days
  - says: A library without intervals.icu holds no fitness, fatigue or form, and an earlier version's are cleared.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/fitness_series.rs#clear_worked_out_figures
  - says: What one activity adds to fitness and fatigue is its load times one minus the exponential of minus one over the days, and a strength session adds nothing to fitness.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#activity_load_impact
  - says: The days default to 42 for fitness and 7 for fatigue.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_FITNESS_DAYS
  - says: Form is rounded fitness minus rounded fatigue, or that as a share of rounded fitness, and has no figure when fitness rounds to nothing.
    proof: modules/veloqrs/rust/veloqrs/src/form.rs#form_in_unit
  - says: The same four edges place absolute form and percentage form in a zone.
    proof: modules/veloqrs/rust/veloqrs/src/form.rs#FORM_ZONE_BOUNDS
  - says: The Form setting follows the intervals.icu profile on Auto, and reads absolute when the library has no profile.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#reads_form_as_percent
---

Fitness, Ermüdung und Form gehören intervals.icu. Es rechnet sie aus der Belastung jedes Tages, den es hält, und Veloq zeigt jeden Tag so, wie intervals.icu ihn geliefert hat. Veloq rechnet nichts davon auf dem Telefon aus: Eine Aktivität, die intervals.icu nicht hat, trägt also nichts bei, und eine Bibliothek ohne intervals.icu hat überhaupt keine Fitness, Ermüdung und Form.

## Zwei gleitende Durchschnitte

Fitness und Ermüdung sind beide ein Durchschnitt der täglichen Belastung, der jüngeren Tagen mehr Gewicht gibt als alten. An jedem Tag bewegt sich der Durchschnitt um einen Anteil der Lücke auf die Belastung dieses Tages zu:

```
average = average + (load − average) × weight
weight  = 1 − e^(−1 ÷ days)
```

Die Fitness nutzt eine lange Reihe von Tagen und bewegt sich deshalb langsam. Die Ermüdung nutzt eine kurze Reihe und bewegt sich schnell. Die Tage sind die, die intervals.icu für jedes Datum hält, und {{label thresholds.title}} zeigt sie. Gibt es keine, gelten die Standardwerte: {{fact fitness.defaultDays.fitness}} Tage für die Fitness und {{fact fitness.defaultDays.fatigue}} für die Ermüdung. In Veloq stellst du die Tage nicht ein.

Die Seite einer Aktivität zeigt, was genau diese eine Aktivität beigetragen hat: ihre Belastung mal das Gewicht von oben, für Fitness und für Ermüdung an ihrem Datum. Eine Krafteinheit erhöht die Ermüdung, aber nicht die Fitness. Eine Aktivität ohne Belastung von intervals.icu zeigt keinen Anteil.

Die **Anstiegsrate** ist, wie stark sich die Fitness in der vergangenen Woche verändert hat, so wie intervals.icu sie für den Tag angibt.

{{walk fitness-chart}}

## Form

Form ist Fitness minus Ermüdung, jeweils zuerst gerundet, sodass die drei Zahlen eines Tages immer zusammenpassen. Als Prozentwert ist es diese Differenz als Anteil der gerundeten Fitness. Ein Tag, dessen Fitness auf null rundet, hat keinen Prozentwert.

| Form                                                           | Zone                           |
| -------------------------------------------------------------- | ------------------------------ |
| Unter {{fact form.edges.highRisk}}                             | {{label formZones.highRisk}}   |
| {{fact form.edges.highRisk}} bis {{fact form.edges.optimal}}   | {{label formZones.optimal}}    |
| {{fact form.edges.optimal}} bis {{fact form.edges.greyZone}}   | {{label formZones.greyZone}}   |
| {{fact form.edges.greyZone}} bis {{fact form.edges.fresh}}     | {{label formZones.fresh}}      |
| {{fact form.edges.fresh}} und mehr                             | {{label formZones.transition}} |

Dieselben Grenzen gelten, egal ob Form als Zahl oder als Prozentwert gelesen wird. Die Auswahl **{{label settings.formDisplay}}** in den Einstellungen unter {{label settings.display}} legt fest, was gezeigt wird: **{{label settings.formDisplayAuto}}** folgt deinem intervals.icu-Profil und liest als Zahl, wenn es keines gibt.

## Wessen Belastungen

Die Belastungen hinter jedem Tag stammen von intervals.icu. Eine Aktivität, die es nicht hält (eine Datei, eine Garmin-Aktivität, eine Aufzeichnung vom Telefon), hat keine Belastung, und das Diagramm sieht mit ihr genauso aus wie ohne sie. [Wessen Wert zählt](../../whose-number-it-is/) beschreibt, was eine Bibliothek ohne intervals.icu trotzdem zeigt.

Wenn zwei Quellen denselben Tag melden, sagt [Welcher Wert gewinnt](../../../sources/advanced/which-figure-wins/), welche davon der Tag zeigt.
