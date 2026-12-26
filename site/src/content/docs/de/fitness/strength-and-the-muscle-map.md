---
title: Kraft und die Muskelkarte
description: Was der Tab Kraft zeigt, wie du die Muskelkarte, die Ausgewogenheit und die Progression liest und wie du einen Satz korrigierst, den die Uhr falsch erfasst hat.
sidebar:
  order: 9
translatedFrom: 3b6cde607c75ae6edf3e58c9d57ccf6c6d7136c1
claims:
  - says: Sets come from the file of a strength activity, or from a session recorded in Veloq, and only active sets count.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/mod.rs
  - says: There are fifteen muscle groups.
    proof: modules/veloqrs/rust/veloqrs/src/strength/muscles.rs#MUSCLES
  - says: A set counts one for each primary muscle and half for each secondary muscle.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs
  - says: Balance compares quadriceps with hamstrings, chest with upper back, and biceps with triceps.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#BALANCE_PAIRS
  - says: A pair with too few weighted sets in total is not judged.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#MIN_BALANCE_SIGNAL
  - says: Estimated one-rep max is for sets of one to ten repetitions only.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/strength.rs#estimated_one_rep_max
  - says: A set can be reassigned to another exercise, and reverted.
    proof: src/features/strength/hooks/useCorrectExercise.ts
  - says: Equipment holds bars, plates and fixed weights, and is shared and imported as a file.
    proof: src/app/strength-equipment.tsx
---

Unter **{{label insights.title}}** verwandelt der Tab **{{label insights.strength}}** deine Sätze in ein Bild davon, wohin die Arbeit geht. Er erscheint, sobald deine Bibliothek Krafteinheiten enthält.

{{walk insights-strength}}

Wähle einen Zeitraum, von einer Woche bis zu sechs Monaten. Sätze kommen aus der Datei einer Kraftaktivität (etwa von einer Uhr) oder aus einer Einheit, die du in Veloq aufgezeichnet hast. Nur Arbeitssätze zählen. Pausen, Aufwärmen und Abkühlen zählen nicht.

## Die Muskelkarte

Ein Körper, vorn und hinten, schattiert danach, wie viel Arbeit jede der 15 Muskelgruppen geleistet hat. Je dunkler der Ton, desto mehr. Die Töne sind relativ zu deinem am meisten geforderten Muskel im Zeitraum, die Karte zeigt also, wohin die Arbeit ging, nicht ob sie genug war.

Tippe auf einen Muskel, oder halte und ziehe über die Karte, um ihn zu lesen und zu sehen, welche Übungen ihn treffen.

Welche Muskeln eine Übung beansprucht, ist Veloqs eigene Tabelle nach Übungstyp. Eine Kniebeuge mit Langhantel wird zum Beispiel als Quadrizeps-Übung gezählt. Es ist ein Richtwert, kein Scan. Der gezeichnete Körper folgt dem Geschlecht in deinem Profil.

## Gewichtete Sätze

Ein Satz zählt voll für den Hauptmuskel, den er beansprucht, und halb für jeden Helfer. Bankdrücken ist ein Brustsatz und je ein halber Satz für Trizeps und Schultern. Wiederholungen und Volumen werden genauso halbiert, sodass eine Übung nie doppelt zählt.

## Ausgewogenheit

**{{label insights.strengthBalance.volumeSplit}}** stellt die eine Seite eines Paars der anderen gegenüber: Quadrizeps gegen Beinbeuger, Brust gegen oberen Rücken, Bizeps gegen Trizeps. Sie sagt dir, wie schief das Volumen ist: nah beieinander, beobachtenswert, weit daneben oder **{{label insights.strengthBalance.oneSided}}**. Sie nennt nie eine Seite besser. Hat ein Paar zwischen beiden Seiten kaum Sätze, wird es weggelassen, statt nach Rauschen beurteilt zu werden.

## Progression

Egal, welchen Zeitraum du gewählt hast, die Progression betrachtet die letzten vier Wochen. Sie stellt den Durchschnitt der letzten zwei Wochen dem der zwei davor gegenüber. Eine Veränderung von 15 Prozent oder mehr wird als aufwärts oder abwärts gezeigt.

## Eine Übung

Tippe auf eine Übung für deinen besten Satz, dein geschätztes Ein-Wiederholungs-Maximum, dein bestes Volumen, das Ein-Wiederholungs-Maximum im Zeitverlauf und jede Einheit. Das Ein-Wiederholungs-Maximum ist eine Schätzung aus Sätzen von einer bis zehn Wiederholungen, ein Satz mit zwanzig fließt also nicht ein.

## Wenn die Uhr es falsch erfasst hat

Öffne die Aktivität, dann **{{label activityDetail.tabs.exercises}}**. Wähle die Sätze aus, die falsch benannt wurden, tippe auf **{{label strength.changeExercise}}** und wähle die richtige. **{{label strength.revertCorrection}}** stellt den Zustand wieder her.

Hast du ein Krafttraining in Veloq aufgezeichnet, während nebenher eine Uhr lief, zeigt ein Satz, dessen Wiederholungen oder Gewicht von der Datei der Uhr abweichen, die Werte der Uhr darunter. Tippe darauf, um sie zu übernehmen. Bis dahin behält der Satz, was du protokolliert hast.

## Ausrüstung

Wenn du Krafteinheiten in Veloq aufzeichnest, nimmt **{{label strength.equipment.title}}** (unter Aufzeichnung, dann Krafteinstellungen) deine Stangen, Scheiben und festen Gewichte auf. Beim Aufzeichnen sagt dir Veloq dann, was du auf jede Seite der Stange legen sollst.

## Die Details

[Kraftwerte](../advanced/strength-figures/) hat die Rechnungen, und die Karten bei Insights stehen in [Der Insights-Tab](../insights/).
