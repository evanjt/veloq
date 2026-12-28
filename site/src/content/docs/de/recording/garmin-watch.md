---
title: Die Garmin-Uhr
description: Den Veloq-Bildschirm auf eine Garmin-Uhr bringen, der Plan, den die Uhr hält, einem Training Schritt für Schritt folgen und was ein iPhone stattdessen kann.
sidebar:
  order: 6
translatedFrom: e73e06d6ec76e435dd8fe8d3141559c0c6433a52
claims:
  - says: The Veloq screen is added to each sport's data screens on the watch, once for each sport, and Veloq cannot add it or start an activity there.
    proof: src/features/settings/components/GarminWatchPage.tsx
  - says: The watch holds the open sessions and races of the next days, today the first, up to a most, the dated ones before the ones for any day.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#MOST_ENTRIES
  - says: The watch holds entries only for a window of days from today, today the first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#WINDOW_DAYS
  - says: The watch lists entries by its own date, so tomorrow's entry becomes today's with no phone near.
    proof: watch/garmin/source/PlanStore.mc#todayText
  - says: The activity menu on the watch lists the plan entries for the open activity's sport, and picking one follows it.
    proof: watch/garmin/source/LiftMenu.mc#plan
  - says: A LAP press moves a followed workout to its next step, and a step with no time or distance waits for it.
    proof: watch/garmin/source/LiftField.mc#onTimerLap
  - says: A followed step runs on the activity's timer, which stops with a pause, and the screen reads Paused.
    proof: watch/garmin/source/WorkoutScreen.mc#head
  - says: The step buzz is the phone's Vibrate at each step setting, sent to the watch with the plan.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#current_settings
  - says: The plan goes to the watch only while the Plan on the watch switch is on, and turning it off makes the watch drop what it held.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/watch_plan.rs#plan_on
  - says: The watch writes the followed entry's handle into the activity, and an activity that names one open entry is joined to it as a recording, and with none or two it is left unpaired.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_pairs.rs#join_named
  - says: An iPhone does not send the plan to the Veloq screen, and with the exchange on intervals.icu can send workouts to a watch it supports.
    proof: src/features/settings/components/PlanSettingsPage.tsx
---

Eine Garmin-Uhr kann mit Veloq deinem Plan folgen. Der Veloq-Bildschirm ist ein Datenfeld auf den eigenen Aktivitätsbildschirmen der Uhr, Garmin zeichnet die Aktivität also auf wie immer. Veloqs Teil sind der Plan, die Schritte und die Abschnitte auf dem Bildschirm. Die Verbindung braucht ein Android-Telefon. Hast du ein iPhone, spring zu [Auf einem iPhone](#on-an-iphone).

Die Kraftseite der Uhr, mit ihren Sätzen und Pausen, steht unter [Krafttraining](../strength-workouts/). Hier wird sie nicht wiederholt.

## Den Bildschirm hinzufügen

Veloq kann den Bildschirm nicht zur Uhr hinzufügen und dort keine Aktivität starten. Das kann nur die Uhr. Installiere das Feld über Garmin Connect. Eine Uhr hat Datenseiten für jede Aktivität, füge den Veloq-Bildschirm also einmal für jede Sportart hinzu, in der du ihn willst:

1. Öffne auf der Uhr die Aktivität (Krafttraining, Laufen oder Rad) und ihre Einstellungen.
2. Wähle Datenseiten und füge eine Seite hinzu.
3. Stelle eines ihrer Felder auf das Veloq-Feld ein.
4. Starte die Aktivität und scrolle zu dieser Seite. Sie zeigt Veloq, dann deinen Plan.

Mach das für Krafttraining, dann Laufen, dann Rad. Die Menünamen unterscheiden sich je nach Modell ein wenig, prüf sie also im Handbuch deiner Uhr. Öffne **{{label remoteLink.title}}**, dann **{{label garminWatch.title}}**, und eine Sportart gilt als eingerichtet, sobald ihr Bildschirm Hallo gesagt hat.

{{walk settings-linked-devices}}

## Was die Uhr hält

Die Uhr hält die offenen Einheiten und Rennen der nächsten {{fact recording.watchPlanDays}} Tage, heute eingeschlossen, bis zu {{fact recording.watchPlanEntries}} Einträge. Einträge mit Datum kommen zuerst, Einträge für einen beliebigen Tag zuletzt. Notizen und Auszeiten gehen nie mit.

Die Uhr führt ihr eigenes Datum. Auch ohne Telefon in der Nähe werden die Einträge von morgen zu denen von heute, wenn der Tag wechselt, die Liste stimmt also am Morgen.

Der Plan geht nur an die Uhr, wenn **{{label garminWatch.watchPlan.switch}}** an ist. Die Seite zeigt, was die Uhr bestätigt hat und ob eine neuere Fassung wartet. Schaltest du den Schalter aus, verwirft die Uhr, was sie hielt.

## Einem Eintrag folgen

Öffne auf der Uhr eine Aktivität, dann ihr Menü, und wähle **Plan**. Die Liste enthält die Einträge für die Sportart dieser Aktivität, die von heute zuerst. Wähle einen, und der Bildschirm folgt seinen Schritten.

- Ein Schritt mit Zeit läuft auf dem Timer der Aktivität, ein Schritt mit Distanz auf der Distanz. Ein Schritt mit keinem von beiden wartet auf dich.
- LAP geht zum nächsten Schritt. Bei einem wartenden Schritt beendest du ihn mit LAP.
- Pausierst du die Aktivität, hält die Schrittuhr mit an. Der Bildschirm zeigt Pausiert.
- Das Menü kann einen Schritt überspringen, einen zurückgehen oder das Folgen beenden.

Garmin zeichnet die Aktivität auf. Veloq nicht.

## Wenn die Aktivität zurückkommt

Die Uhr schreibt den Eintrag, dem du gefolgt bist, in die Aktivität. Erreicht die Aktivität Veloq, wird sie diesem Eintrag zugeordnet, und der Eintrag gilt als getan. Lässt sich der Eintrag nicht finden oder passen zwei, wird nichts zugeordnet, und die Aktivität bleibt ohne Zuordnung. Gib sie selbst einem Eintrag, wie [Geplantes Training und Routen](../planned-workouts/) beschreibt.

## Die Abschnitte wählen

**{{label garminWatch.sections.listTitle}}** auf der Seite **{{label garminWatch.title}}** listet die Abschnitte, die die Uhr hält, jeden mit seiner Bestzeit. Eine Zeile sagt, wenn eine neuere Bestzeit auf den Weg zur Uhr wartet. Jede Zeile hat **{{label garminWatch.sections.alwaysInclude}}** und **{{label garminWatch.sections.leaveOut}}**. Ein Abschnitt, den du immer einschließt, wird zuerst gesendet. Ein Abschnitt, den du auslässt, wird nie gesendet. Tippe die Wahl noch einmal, um den Abschnitt wieder Veloq zu überlassen. Deine Wahlen kommen ins Backup und werden beim Abmelden gelöscht.

## Einstellungen

Drei Einstellungen stehen auf der Seite **{{label garminWatch.title}}** unter **{{label garminWatch.settings.title}}**. Die Uhr zeigt **{{label garminWatch.settings.waiting}}**, bis sie jede bestätigt.

- **{{label garminWatch.settings.show_sections}}** schaltet Abschnitte bei Läufen ein oder aus.
- **{{label garminWatch.settings.buzz_finish}}** lässt die Uhr am Ziel vibrieren.
- **{{label garminWatch.settings.buzz_rest}}** lässt die Uhr vibrieren, wenn eine Pause endet.

Zwei weitere Einstellungen stehen anderswo.

- **{{label garminWatch.watchPlan.switch}}** steht auf der Seite **{{label garminWatch.title}}** und sendet den Plan an die Uhr.
- **{{label planReminder.vibrateSwitch}}** steht auf der Seite **{{label planReminder.pageTitle}}**. Es lässt die Uhr bei jedem Schritt vibrieren, und das Telefon auch.

## Auf dem neuesten Stand bleiben

**{{label garminWatch.watchPlan.updates}}.** So funktioniert es heute: Die Uhr hört das Telefon, wenn eine Aktivität offen ist. Veloq verspricht nicht, dass ein geschlossen gelassener Uhrbildschirm aktualisiert wird.

<a id="on-an-iphone"></a>

## Auf einem iPhone

Der Plan geht nicht an den Veloq-Bildschirm auf der Uhr, denn der braucht ein Android-Telefon. Ist der Austausch an, kann intervals.icu Trainings an eine Uhr senden, die es unterstützt. Das stellst du auf intervals.icu ein. Die Seite **{{label planReminder.pageTitle}}** sagt das und enthält den Schalter für den Austausch.

{{walk settings-plan-exchange}}
