---
title: Dein Training planen
description: Plane diese Woche oder jede andere, blättere zurück, ordne zu, was du getan hast, was du geplant hattest, und lass dich jeden Morgen erinnern. Kein intervals.icu-Konto nötig.
sidebar:
  order: 9
translatedFrom: a6933bf07798a3b2c83b864a2aba8d9557f4d472
claims:
  - says: The plan is kept on the phone, held in every backup and needs no intervals.icu account.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_read.rs#build_weeks
  - says: Weeks lists the weeks of the plan, earlier and later, and a week opens from it.
    proof: src/features/plan/screens/PlanWeeksView.tsx
  - says: A race has its own sheet, and Weeks can show the weeks before it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/race.rs
  - says: Assigning past weeks lists past sessions and races that no activity answers, and assigns only what the athlete ticks.
    proof: src/features/plan/screens/PlanAssignScreen.tsx
  - says: An activity's page can add the activity to an entry, change its entry, or start a new entry from it.
    proof: src/features/fitness/lib/activityPlan.ts
  - says: Saving weeks as a plan and using a plan only add, and never change a week already written.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_use.rs#use_plan
  - says: The Share the plan sheet writes a calendar file or a spreadsheet for the days chosen.
    proof: src/features/plan/screens/PlanShareSheet.tsx
  - says: A workout file is read and shown before anything is added to the plan.
    proof: src/features/plan/lib/workoutFile.ts
  - says: The daily reminder holds one notification a day for each of the next 14 days, none for a day with nothing planned.
    proof: src/features/settings/lib/planReminder/planReminder.ts
  - says: The Plan widget keeps the coming week on the phone and picks today by the phone's date.
    proof: modules/veloqrs/rust/veloqrs/src/widget_snapshot/plan.rs#shown
---

Ein Plan in Veloq gehört dir. Schreib ihn auf dem Telefon, änder ihn, wenn die Woche aus dem Ruder läuft, und stell neben das, was du vorhattest, was du getan hast. Das alles funktioniert ohne intervals.icu-Konto. Hast du eins, lässt sich der Plan auch abgleichen. Das entscheidest du später, und es steht am Ende.

## Deine erste Woche

Öffne den Fitness-Tab und geh zur Kalenderseite. Die Karte **{{label weekPlan.title}}** ist die Woche. Tippe an einem Tag, sagen wir Dienstag, auf **{{label weekPlan.add}}** und schreib, was du vorhast, etwa „Lockerer Lauf, 45 Minuten“. Das reicht. Sportart, Zeit und der Rest liegen unter **{{label weekPlan.more}}**, für wenn du sie willst.

{{walk fitness-plan}}

Der Bildschirm **{{label plan.title}}** ist dieselbe Woche in voller Größe. Die zwei Wege hinein, die drei Zahlen oben und was jede Zeile bedeutet, stehen unter [Der Plan-Bildschirm](../the-plan-screen/).

## Eine normale Woche

Die meisten Wochen sind die letzte mit Änderungen. **{{label weekPlan.copy}}** holt die Zeilen einer früheren Woche herein, oder was du darin tatsächlich getan hast. Halte einen Eintrag gedrückt, um ihn auf morgen, auf nächste Woche oder auf einen beliebigen Tag zu legen. Unter **{{label weekPlan.more}}** macht **{{label weekPlan.repeats}}** aus einem Lauf oder einem Schwimmtraining eine Serie, die jede Woche oder jede zweite Woche wiederkehrt.

Eine Auszeit hat ihre eigene Art von Eintrag, mit einem ersten und einem letzten Tag, oder ohne letzten Tag, solange sie noch läuft. Eine Woche kann außerdem eine Notiz und Ziele für Zeit, Distanz oder Belastung halten. Ein Ziel ist eine Zahl, die du geschrieben hast. Veloq rechnet nichts dafür aus und füllt nichts auf.

## Zurückblättern und vorausschauen

Jede Woche lässt sich öffnen, vergangen oder kommend, ohne Grenze in Jahren. Blättere mit **{{label weekPlan.previousWeek}}** und **{{label weekPlan.nextWeek}}**, oder öffne **{{label plan.weeks.switchWeeks}}**, um die Wochen als Liste zu sehen. Eine Woche vom letzten Monat oder von vor Jahren zu öffnen kostet nicht mehr als diese.

In den Wochen hakt **{{label plan.weeks.select}}** Wochen an, um sie mit **{{label plan.weeks.copy}}** zu kopieren, mit **{{label plan.weeks.move}}** zu verschieben oder als Plan zu behalten.

## Ein Rennen und die Wochen dorthin

**{{label weekPlan.addRace}}** legt ein Rennen auf einen Tag, mit einem Buchstaben dafür, wie wichtig es ist. Tippe darauf für sein eigenes Blatt, das die Tage bis dahin zählt. **{{label plan.race.weeksBefore}}** öffnet die Wochen mit dem Rennen am Fuß, sodass der Aufbau darüber steht.

## Gespeicherte Trainings und Pläne

**{{label planLibrary.title}}** im Menü oben auf dem Plan-Bildschirm bewahrt Trainings auf, die du wieder verwendest, etwa ein Schwimmset oder einen Beintag, und Pläne. Ein Plan ist eine Reihe von Wochen ohne Daten. **{{label planLibrary.beginPlan}}** lässt ihn an einem Montag beginnen oder an einem Rennen enden, das schon in deinem Plan steht, sodass ein Aufbau von acht Wochen in der Rennwoche endet. Einen Plan zu verwenden fügt nur hinzu. Eine Woche, die du schon geschrieben hast, ändert er nie.

**{{label planLibrary.addFromFile}}** liest eine FIT-, ZWO-, MRC- oder ERG-Trainingsdatei und zeigt sie, bevor etwas geschrieben wird.

## Den Plan hinausschicken

**{{label plan.share.title}}** im Menü oben schreibt die Tage, die du wählst, als Kalenderdatei oder als Tabelle. Einträge ohne Tag stehen nur in der Tabelle.

## Zuordnen, was du getan hast

Veloq wählt nie die Aktivität für einen Eintrag. Ein Eintrag wird nur dann von einer Aktivität beantwortet, wenn du es sagst oder wenn du die Aufzeichnung von diesem Eintrag aus gestartet hast. Nichts wird allein nach Tag oder Sportart zugeordnet.

Sagen kannst du es an vier Stellen:

- Von einem Eintrag aus: Öffne seinen Tag und wähle **{{label weekPlan.chooseActivity}}**.
- Von einer Aktivität aus: Ihr Menü hat **{{label weekPlan.planRow}}**. Dort fügst du sie einem Eintrag hinzu, änderst ihren Eintrag oder beginnst mit ihr einen neuen Eintrag.
- Nach einer Aufzeichnung: Die Auswertung hat eine Zeile **{{label recording.plan.row}}**.
- Viele auf einmal: **{{label weekPlan.assignTitle}}** im Menü oben auf dem Plan-Bildschirm listet die vergangenen Einheiten und Rennen, die nichts beantwortet. Wurde an dem Tag eine Aktivität derselben Sportart gemacht, nennt die Zeile sie, aber jedes Kästchen beginnt leer. Hake an, was stimmt, und drücke **{{label weekPlan.assignButton}}**. Der Stapel ist eine Änderung mit einem Rückgängig.

Ein vergangener Eintrag, den nichts beantwortet, zeigt unter getan einen Strich. Verpasst heißt er nie.

## Die Erinnerung am Morgen

Auf der Seite **{{label planReminder.pageTitle}}** in den Einstellungen ist **{{label planReminder.switch}}** aus, bis du sie einschaltest. Danach nennt sie die für den Tag geplanten Einheiten und Rennen. Ein Tag ohne Plan bekommt keine Erinnerung.

Das Telefon hält die Erinnerungen der nächsten 14 Tage bereit. Öffnest du Veloq 14 Tage lang nicht, hören sie auf, bis du es wieder öffnest. Die Seite sagt das unter dem Schalter. Die Erinnerungen laufen über einen Kanal, **{{label planReminder.channelName}}**, also stellst du seinen Ton und die Anzeige auf dem Sperrbildschirm in den Einstellungen des Telefons selbst ein.

{{walk settings-plan-exchange}}

## Auf dem Home-Bildschirm

Das Plan-Widget zeigt heute und, als mittleres Widget, die nächsten zwei Tage. Tippe auf eine Zeile, und der Plan öffnet sich an diesem Tag. Wie du es einrichtest, steht unter [Widgets und Kurzbefehle](../../recording/widgets-and-shortcuts/).

## Mit intervals.icu

Mit einem intervals.icu-Konto erscheinen Trainings aus deinem Kalender in derselben Woche wie deine eigenen. Du kannst eines allein in Veloq verschieben oder ändern. Deine eigenen Einträge mit intervals.icu abzugleichen ist ein Schalter auf der Seite **{{label planReminder.pageTitle}}**, **{{label planExchange.switch}}**, aus, bis du ihn einschaltest. Beides steht unter [Der Plan-Bildschirm](../the-plan-screen/) und [Pläne austauschen](../../sources/exchanging-plans/).

Ohne Konto ist der Plan genau derselbe, nur gibt es keine empfangenen Trainings, die erscheinen.
