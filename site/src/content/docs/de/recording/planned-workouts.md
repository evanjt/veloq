---
title: Geplantes Training und Routen
description: Ein Training aus deinem intervals.icu-Kalender starten, wie die Schritte ablaufen und wie du beim Aufzeichnen einer gespeicherten Route folgst.
sidebar:
  order: 4
translatedFrom: 9405e822c53bd3f6d4497a7129df274c4fdc4ab1
claims:
  - says: Planned workouts come from the intervals.icu calendar, and the record screen lists today's.
    proof: src/features/recording/components/RecordScreen.tsx
  - says: The plan is copied when the recording starts, and later changes to the calendar do not alter it.
    proof: src/features/recording/hooks/useInitRecordingEffect.ts
  - says: A timed step runs on the moving clock, a distance step on distance, and a step with neither waits for the athlete.
    proof: src/features/recording/lib/planFollow.ts
  - says: A target is shown in the plan's own units, with the figure worked out from the athlete's threshold beside it for power and heart rate.
    proof: src/features/recording/lib/planFollow.ts
  - says: The record screen also lists the sessions and races of your own week plan for today and the ones on no day, never a note, time away or a target, and a line already recorded from is not offered again.
    proof: src/features/recording/lib/recordEntry.ts
  - says: A line of a running, riding or swimming line whose words read as timed or distance steps, such as 4x8min hard, 2min easy, shows those steps in its sheet beside a switch, off for a new line, and a recording started from the line follows them only once the switch is on.
    proof: src/features/fitness/screens/PlanLineSheet.tsx
  - says: A target typed in a line's steps, such as 95-100% on a ride, becomes the step's target, converted by the threshold stored for the sport, and with none stored the percentage stands alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_steps.rs
  - says: An activity saved from a line is joined to it, and the line's key is never sent with the upload.
    proof: src/features/recording/lib/saveReviewedRecording.ts
  - says: A line holding a strength workout keeps its own copy, taken when the workout was put on it, and starts from that copy, so a later change to the saved workout never alters a line already planned.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_workouts.rs
  - says: A planned strength line such as a lift with sets, reps and weight is read into an exercise, and a line that cannot be read becomes a note.
    proof: modules/veloqrs/rust/veloqrs/src/strength/plan_line.rs
  - says: Routes offered to follow are the athlete's own saved routes for the sport that start near the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/nearby_routes.rs
  - says: A section cannot be followed, only a route.
    proof: src/features/recording/hooks/useNearbyRouteOverlay.ts
---

Wenn du dein Training in intervals.icu planst, kann Veloq den Plan für dich starten. Eine Bibliothek ohne Kalender (nur Dateien, Garmin oder eine Gesundheitsbibliothek) hat kein geplantes Training anzubieten.

## Aus einem Plan starten

Öffne **{{label recording.startActivity}}**. Dort steht das geplante Training von heute. Tippe daneben auf **{{label recording.startWithPlan}}**, und der Plan ist angehängt. Die Aufzeichnung beginnt in der Sportart des Trainings, außer du hast auf diesem Bildschirm eine andere Sportart aus derselben Familie gewählt, Radfahren oder Laufen. So hält **{{label activityTypes.VirtualRide}}** über einer geplanten Fahrt den Plan auch drinnen, und **{{label activityTypes.Treadmill}}** über einem geplanten Lauf tut dasselbe. Jede andere Wahl oder keine lässt die Sportart des Trainings, und eine Sportart, die nur der Standard ist, ändert nie einen Plan.

{{walk feed-record}}

Veloq kopiert den Plan, wenn du startest. Änderst du das Training in intervals.icu mittendrin, behält die Aufzeichnung die Kopie, mit der sie begonnen hat. Die fertige Aktivität wird beim Hochladen dem Kalendereintrag zugeordnet.

## Aus einer Zeile deines Wochenplans starten

Die Einheiten und Rennen deines eigenen Wochenplans für heute und die, die auf keinem Tag stehen, werden unter dem Kalendertraining mit demselben **{{label recording.startWithPlan}}** aufgelistet. Eine Notiz, eine Auszeit oder ein Ziel liest man und startet man nicht, darum steht es nie dort. Eine Zeile mit einem Krafttraining startet mit ihrer eigenen Kopie davon, die beim Einplanen entstanden ist. Änderst oder löschst du das gespeicherte Training später, bleibt eine schon geplante Zeile unberührt. Eine kopierte Einheit startet mit ihren Sätzen, und jede andere Zeile startet eine schlichte Aufzeichnung ihrer Sportart oder der Sportart aus derselben Familie, die du gewählt hast, wie oben. Wenn du speicherst, wird die Aktivität mit der Zeile verbunden, und eine Zeile, aus der schon aufgezeichnet wurde, wird nicht noch einmal angeboten. Verwirfst du die Aufzeichnung, bleibt die Zeile, wie sie war. Die Zeile wird nie an intervals.icu gesendet: Nur ein Kalendertraining wird dem Upload zugeordnet.

### Schritte in einer Zeile

Wenn sich die Worte einer Zeile für ihre Sportart als Schritte lesen lassen, etwa `4x8min hard, 2min easy`, listet das Blatt die Schritte mit ihren Zeiten und Distanzen unter dem Text auf, neben **Diesen Schritten folgen**. Der Schalter ist für eine neue Zeile aus. Ist er an, führt eine Aufzeichnung, die aus der Zeile gestartet wurde, diese Schritte aus wie bei einem Kalendertraining. Eine Zeile, deren Worte sich nicht als Schritte lesen lassen, ein gespeichertes Krafttraining und eine Sportart ohne Auswertung bleiben Text und zeigen weder die Liste noch den Schalter. Änderst du die Worte so, dass sie sich anders lesen, geht der Schalter wieder aus.

Ein Ziel in den Worten wird zum Ziel des Schritts. So folgt `4x8min @ 95-100%, 2min easy` auf einer Radfahrt vier Schritten von 8 Minuten bei 95 bis 100 % der FTP, und die Aufzeichnung zeigt die Schrittleiste. Veloq liest `% FTP`, Watt, eine Leistungszone, `% LTHR`, `% max. HF`, bpm, eine Herzfrequenzzone und eine Pace wie `4:30/km`. Ein Prozentwert oder eine Zone ohne genanntes Maß ist Leistung, und nur auf einer Radfahrt. Ein Prozentwert wird mit der für die Sportart gespeicherten Schwelle in Watt oder bpm umgerechnet. Ist keine gespeichert, steht der Prozentwert allein. Worte mit zwei Zielen, oder mit einem, das Veloq nicht zuordnen kann, bleiben Worte.

## Wie die Schritte laufen

- Ein Schritt mit Zeit zählt auf der Bewegungsuhr herunter, eine Pause frisst also nichts davon.
- Ein Schritt mit Distanz endet, wenn du sie zurückgelegt hast.
- Ein Schritt mit keinem von beiden wartet, bis du auf **Nächster Schritt** tippst.
- Ein Ziel wird so angezeigt, wie der Plan es geschrieben hat, und bei Leistung und Herzfrequenz steht der echte Wert aus deiner Schwelle daneben, etwa `75% FTP (180 W)`. Ein Pace-Ziel bleibt, wie es geschrieben ist.

Ein Schrittwechsel wird auf dem Aufzeichnungsbildschirm angezeigt. Er wird nicht angesagt, nicht per Vibration gemeldet und nicht auf dem Sperrbildschirm gezeigt, und er beendet keine Runde.

## Eine geplante Krafteinheit

Eine geplante Krafteinheit wird Zeile für Zeile gelesen. Eine Zeile wie `Squat 3x10 40 kg rest 90s` wird zu einer Übung mit drei Sätzen zu je zehn Wiederholungen, vierzig Kilogramm und neunzig Sekunden Pause. Ein Bereich wie `3x8-12` plant die niedrigere Zahl. Eine Zeile, die Veloq nicht lesen kann, wird als Notiz behalten, damit nichts verloren geht. [Krafteinheiten](../strength-workouts/) beschreibt, wie die Einheit aufgezeichnet wird.

## Einer gespeicherten Route folgen

Tippe auf dem Aufzeichnungsbildschirm auf eine Routenlinie auf der Karte oder wähle **{{label recording.routeOverlay.title}}**. Veloq bietet dir deine eigenen gespeicherten Routen für diese Sportart an, die in deiner Nähe beginnen, danach **{{label recording.routeOverlay.allRoutes}}**. Es wird nichts verfolgt, bis du eine auswählst, und einem Abschnitt kann man nicht folgen.

Während du folgst, zeigt der Bildschirm die verbleibende Distanz. Die nächste Abbiegung wird rechtzeitig angezeigt, und ein Abweichen von der Route wird sofort angezeigt, unter Android mit einer Vibration. Die Abbiegehinweise bleiben auf dem Bildschirm. [Einer Route folgen](../../routes-and-sections/following-a-route/) enthält die Regeln für an, aus und zurück.
