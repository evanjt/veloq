---
title: Kraftwerte
description: Wie gewichtete Sätze, die Muskelkarte, Ausgewogenheit, Progression und das geschätzte Ein-Wiederholungs-Maximum berechnet werden.
sidebar:
  order: 6
translatedFrom: 3c5fd0b9a658dd4550d9bdad8a9675abc6bcd713
claims:
  - says: Sets come from the file of a strength activity, or from a session recorded in Veloq, and only active sets count.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/mod.rs
  - says: There are fifteen muscle groups.
    proof: modules/veloqrs/rust/veloqrs/src/strength/muscles.rs#MUSCLES
  - says: A set counts one for each primary muscle and half for each secondary muscle.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs
  - says: A set's volume is its weight times its repetitions, and a set with no repetitions has none.
    proof: modules/veloqrs/rust/veloqrs/src/strength/volume.rs#set_volume_kg
  - says: The diagram has five shades, and each shade's ceiling is a round step.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#diagram_shade_ceilings
  - says: Progression sets the average of the last two weeks against the average of the first two, and moves at a share of change.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#progressions_for
  - says: Balance compares quadriceps with hamstrings, chest with upper back, and biceps with triceps, larger side over smaller.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#BALANCE_PAIRS
  - says: A pair with too few weighted sets in total is not judged, and the total of both sides is what counts.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#MIN_BALANCE_SIGNAL
  - says: A balance is called out at one ratio and imbalanced at a larger one.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#WATCH_RATIO
  - says: Estimated one-rep max is weight times one plus repetitions over thirty, for sets of one to ten repetitions only.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/strength.rs#estimated_one_rep_max
  - says: A set can be reassigned to another exercise, and reverted.
    proof: src/features/strength/hooks/useCorrectExercise.ts
---

Der Tab Kraft in Insights zählt Sätze. Diese Seite sagt, was ein Satz wert ist und wie jeder Wert im Tab daraus entsteht.

Kraft ist ein Tab in Insights, **{{label insights.strength}}**. Er erscheint, sobald deine Bibliothek Kraftsätze enthält oder Kraftaktivitäten kennt, deren Dateien noch kommen.

{{walk insights-strength}}

## Woher Sätze kommen

Die Datei einer Kraftaktivität listet ihre Sätze auf. Eine Einheit, die du in Veloq aufgezeichnet hast, tut das auch. Nur Arbeitssätze zählen: Pausen, Aufwärmen und Abkühlen nicht.

## Gewichtete Sätze

Ein Satz wird jedem Muskel gutgeschrieben, den seine Übung beansprucht. Ein Muskel, den die Übung hauptsächlich beansprucht, zählt eins, einer, den sie nur an zweiter Stelle beansprucht, zählt halb. Diese Summe sind die **gewichteten Sätze** des Muskels, und sie sind die Einheit, in der der Tab die meiste Zeit spricht.

Das **Volumen** eines Satzes ist sein Gewicht mal seine Wiederholungen. Ein Satz ohne Wiederholungen, etwa ein Halten oder Tragen, hat kein Volumen.

## Die Muskelkarte

Die Karte schattiert {{fact strength.diagramShades}} Stufen über die 15 Muskelgruppen, vorn und hinten. Das obere Ende jeder Stufe ist eine runde Zahl (das 1-, 2-, 2,5- oder 5-Fache einer Zehnerpotenz), so gewählt, dass der am meisten geforderte Muskel in die oberste Stufe fällt. Tippe auf einen Muskel, oder halte und ziehe über die Karte, um ihn zu lesen.

Welche Muskeln eine Übung beansprucht, ist Veloqs eigene Tabelle nach Übungstyp, mit einem Eintrag für jede benannte Übung, die von ihrem Typ abweicht.

## Ausgewogenheit

**{{label insights.strengthBalance.volumeSplit}}** vergleicht die gewichteten Sätze über drei Paare gegenüberliegender Muskeln: Quadrizeps und Beinbeuger, Brust und oberer Rücken, Bizeps und Trizeps. Für jedes Paar wird die größere Seite durch die kleinere geteilt:

| Verhältnis                                                           | Wird gelesen als                            |
| -------------------------------------------------------------------- | ------------------------------------------- |
| Unter {{fact strength.watchRatio}}                                   | Ausgewogen                                  |
| {{fact strength.watchRatio}} bis {{fact strength.imbalancedRatio}}   | Beobachtenswert                             |
| {{fact strength.imbalancedRatio}} oder mehr                          | Unausgewogen                                |
| Eine Seite hat keine                                                 | {{label insights.strengthBalance.oneSided}} |

Ein Paar mit weniger als {{fact strength.minBalanceSets}} gewichteten Sätzen auf beiden Seiten zusammen bleibt außen vor, egal wie das Verhältnis aussieht: Zwei Sätze gegen einen ergeben dasselbe Verhältnis wie zwanzig gegen zehn und sagen weit weniger. Keine Seite wird als die bessere bezeichnet.

## Progression

Die Progression vergleicht die durchschnittlichen gewichteten Sätze der letzten zwei Wochen mit den ersten zwei Wochen der Wochen, die sie betrachtet. Eine Veränderung von {{fact insights.volumeChangePercent}} Prozent oder mehr wird als aufwärts oder abwärts bezeichnet, alles Kleinere als gleichbleibend. Ein Muskel, der in den ersten zwei Wochen nichts hatte und seither etwas, gilt als aufwärts.

## Geschätztes Ein-Wiederholungs-Maximum

Für einen Satz von einer bis zehn Wiederholungen ist die Schätzung Gewicht × (1 + Wiederholungen ÷ 30). Ein Satz außerhalb dieses Bereichs ergibt keine. Tippe auf eine Übung, um ihren besten Satz, ihr bestes Volumen, ihr geschätztes Ein-Wiederholungs-Maximum im Zeitverlauf und jede Einheit zu sehen.

## Eine Übung korrigieren

Eine Uhr kann einen Satz falsch benennen. In den Übungen einer Aktivität kannst du Sätze auswählen und die Übung wählen, die sie waren, und **{{label strength.revertCorrection}}** stellt sie wieder zurück. Der Tab zählt dann die korrigierten Sätze.
