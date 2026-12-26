---
title: Pause und Hantelscheiben
description: Wie eine Pausenzeit in einer laufenden Krafteinheit gewählt und gezählt wird, wie eine vergessene Einheit erkannt wird und wie Veloq Hantelscheiben für ein Gewicht auswählt.
sidebar:
  order: 3
translatedFrom: 41a842b093c7701fb3b6ce5db51b98af545bc320
claims:
  - says: A rest is off until you set one, and the menu lists a set of presets plus any stored value that is not among them.
    proof: src/features/recording/lib/strengthRest.ts#restOptions
  - says: A default rest is applied to an exercise when it is added, from the one set in Recording settings.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs#take_default_rest
  - says: The rest steps by a fixed number of seconds while it runs.
    proof: modules/veloqrs/rust/veloqrs/src/strength/weight.rs#step_sizes
  - says: A workout started from an old session takes the median rest between its sets, rounded to a step and held within a range.
    proof: modules/veloqrs/rust/veloqrs/src/strength/live_edit/from_rows.rs#inferred_rest
  - says: Lifts done in turn with a short median rest between them are brought back as a superset.
    proof: modules/veloqrs/rust/veloqrs/src/strength/live_edit/from_rows.rs#SUPERSET_REST_SECS
  - says: Grouped lifts alternate set by set, and the rest waits for the end of the round.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: After a time with nothing ticked the workout is stopped at its last activity, and saved later.
    proof: modules/veloqrs/rust/veloqrs/src/strength/live_edit.rs#FORGOTTEN_AFTER_SECS
  - says: The end of a rest is a scheduled notification with the system's default sound, and a timer presents it when the app is in front.
    proof: src/features/recording/lib/liveActivity/restAlert.ts#notificationRestAlertPort
  - says: Weight steps are 2 kg for dumbbells and kettlebells, 2.5 kg for other equipment, and 5 lb.
    proof: modules/veloqrs/rust/veloqrs/src/strength/weight.rs#step_sizes
  - says: Weights are compared in whole micrograms, within a tolerance that absorbs a pound conversion.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#ROUNDING
  - says: A fixed dumbbell or kettlebell that is the weight asked for is used before any plates.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#load
  - says: A lift takes the bars of its own kind first, the lightest first, and a later kind only when no bar of an earlier one can make the weight.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#bar_kinds
  - says: Of the ways to make a weight, the one with the fewest plates is chosen, then the one with the heavier plates first.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#beats
  - says: Plates are shared by every side loaded at once, so two dumbbells share them over four sides.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#load
  - says: A weight the setup cannot make is answered with the nearest weights below and above.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs#Loading
---

Auf dieser Seite geht es um die Zahlen hinter zwei Dingen in einer laufenden Krafteinheit: die Pause zwischen den Sätzen und die Scheiben auf der Stange.

## Pause

### Eine festlegen

Eine Pause ist **aus**, bis du eine festlegst. Für eine Übung oder eine Gruppe von Übungen bietet das Menü {{fact recording.restPresetsSeconds}} Sekunden an, wobei 0 aus bedeutet. Ein gespeicherter Wert, der nicht in der Liste steht, wird ihr hinzugefügt. Während eine Pause läuft, kannst du sie in Schritten von 15 s ändern. <!-- figure: the rest step of step_sizes in strength/weight.rs, a match arm no fact reader takes -->

Eine Standardpause findest du unter **{{label recording.settings}}**, **{{label strength.equipment.group}}**, und sie wird jeder Übung gegeben, wenn du sie hinzufügst.

### Pause aus einer alten Einheit gelesen

Wenn du von einer früheren Einheit aus startest, errechnet Veloq aus den Lücken, die es zwischen deinen Sätzen sieht, die Pause, die du gemacht hast. Es nimmt den **Median**, rundet ihn auf einen Schritt von {{fact recording.inferredRestStepSeconds}} s und hält ihn zwischen {{fact recording.inferredRestSeconds.min}} und {{fact recording.inferredRestSeconds.max}} s. Gibt es keine Lücke zum Ablesen, bleibt die Pause ungesetzt.

Zwei Übungen, die abwechselnd gemacht wurden, mit einer Median-Pause von unter {{fact recording.supersetRestSeconds}} s dazwischen, kommen als **Superset** zurück statt als zwei getrennte Übungen.

### Gruppierte Übungen

Übungen in einem Superset oder einem Zirkel wechseln sich Satz für Satz ab. Die Pause wartet bis zum Ende der Runde, nicht zwischen den Übungen darin.

### Eine Einheit, die du vergessen hast

Wenn seit dem Spätesten von Start, zuletzt abgehaktem Satz und Beginn einer Pause {{fact recording.forgottenHours}} Stunden vergangen sind, beendet Veloq die Einheit zu diesem spätesten Zeitpunkt, damit eine laufen gelassene Einheit nicht einen ganzen Tag aufzeichnet. Sie speichert sich {{fact recording.assumedSaveHours}} Stunden nach diesem Zeitpunkt selbst, nie solange ihre Übersicht auf dem Bildschirm ist.

### Der Pausenalarm

Das Ende einer Pause ist eine gewöhnliche geplante Benachrichtigung mit dem Titel **{{label strength.nowBar.restOver}}** und dem Standardton des Systems. Solange die App lebt, zeigt ein Timer den Alarm selbst an, statt der geplanten Benachrichtigung. Dafür müssen Benachrichtigungen erlaubt sein. Der Alarm verschwindet, wenn der nächste Satz beginnt und wenn die Einheit beendet, gespeichert oder verworfen wird.

Das System entscheidet, wann genau es eine geplante Benachrichtigung zustellt, und Android liefert sie unter Umständen verspätet. Veloq hat das nur auf einem Emulator gemessen, nicht auf einem Telefon. Nimm den Alarm also als Erinnerung und nicht als Stoppuhr.

## Hantelscheiben

Du listest auf, was du besitzt, unter **{{label recording.settings}}**, **{{label strength.equipment.group}}**, **{{label strength.equipment.title}}**: deine **{{label strength.equipment.bars}}**, deine **{{label strength.equipment.plates}}** und deine **{{label strength.equipment.fixed}}**. Die Fokusansicht zeichnet dann die Scheiben für jede Seite der Stange.

### Schritte

Ein Tipp auf ein Gewicht verschiebt es um einen Schritt: 2 kg für Kurzhanteln und Kettlebells, 2,5 kg für alles andere oder 5 lb, wenn du Pfund benutzt. Eine Wiederholung steigt um 1, ein Halten um 5 Sekunden. <!-- figure: the step sizes of step_sizes in strength/weight.rs, a match arm no fact reader takes -->

### Wie ein Gewicht zusammengestellt wird

Veloq wählt in dieser Reihenfolge:

{{diagram plates-are-chosen}}

1. **Ein festes Gerät.** Wenn du eine Kurzhantel oder Kettlebell besitzt, die genau dieses Gewicht hat, wird sie ohne Scheiben benutzt. Eine beidhändige Kurzhantelübung braucht zwei davon, eine einseitige oder eine Kettlebell-Übung eine.
2. **Eine Stange der passenden Art für die Übung.** Eine Langhantelübung nimmt zuerst deine Langhantel, die leichteste zuerst, und deine SZ-Stange nur, wenn keine Langhantel das Gewicht schaffen kann. Eine Übung, die nach der SZ-Stange benannt ist, macht es umgekehrt. Eine Kurzhantelübung nimmt einen Kurzhantelgriff. Die Fokusansicht nennt die Stange und ihr Gewicht.
3. **Die wenigsten Scheiben.** Von den Möglichkeiten, dasselbe Gewicht auf einer Stange zu bilden, nimmt es die mit den wenigsten Scheiben, und unter diesen die mit den schwereren Scheiben näher an der Stange.

Scheiben werden für jede Seite gezählt, die gleichzeitig beladen wird. Zwei Kurzhanteln haben zwei Griffe und vier Seiten, eine Scheibe, von der du vier besitzt, ist also eine auf jeder Seite, und ein Scheibenpaar ist eine pro Seite einer einzelnen Stange.

Ein Gewicht wird in ganzen Mikrogramm verglichen, mit einer Toleranz von {{fact recording.plateToleranceGrams}} g. Das ist weit genug, dass ein in Pfund eingetipptes und umgerechnetes Gewicht bei den Scheiben landet, die es bilden, und eng genug, dass keine echte Scheibe mit einer anderen verwechselt wird.

### Ein Gewicht, das sich nicht bilden lässt

Wenn das Setup das Gewicht nicht bilden kann, rundet Veloq es nicht. Die Fokusansicht sagt das und nennt das nächste Gewicht darunter und das nächste darüber, das deine Scheiben bilden können, oder das eine, das es gibt, wenn nur eine Seite existiert.

Unter **{{label strength.equipment.title}}** kannst du dein Setup außerdem **{{label strength.equipment.share}}**, eines **{{label strength.equipment.import}}** und **{{label strength.equipment.clear}}**. Ein Import ersetzt das Setup, das du hast.
