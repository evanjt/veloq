---
title: Geplantes Training und Routen
description: Ein Training aus deinem intervals.icu-Kalender starten, wie die Schritte ablaufen und wie du beim Aufzeichnen einer gespeicherten Route folgst.
sidebar:
  order: 4
translatedFrom: 23049c78fc949a0acd8c50a158b32f59358ac15b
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
  - says: A target typed in a line's steps, such as 95-100% on a cycling workout, becomes the step's target, converted by the threshold stored for the sport, and with none stored the percentage stands alone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_steps.rs
  - says: An activity saved from a line is joined to it, and with Keep my plan in step off the line is never sent, and only a calendar workout's number goes with the upload.
    proof: src/features/recording/lib/saveReviewedRecording.ts
  - says: A line holding a strength workout keeps its own copy, taken when the workout was put on it, and starts from that copy, so a later change to the saved workout never alters a line already planned.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_workouts.rs
  - says: A planned strength line such as a lift with sets, reps and weight is read into an exercise, and a line that cannot be read becomes a note.
    proof: modules/veloqrs/rust/veloqrs/src/strength/plan_line.rs
  - says: The plan entry chosen in a strength review is kept with the session, and a session saved by itself answers that entry.
    proof: modules/veloqrs/rust/veloqrs/src/strength/recording.rs
  - says: An open session or race of today or a past day can be given an activity afterwards, from its day, and the choice can be changed or removed with one Undo.
    proof: src/features/fitness/lib/weekPlanSheet.ts
  - says: A saved recording keeps when each followed step began and ended, in the saved activity's time, moved with the review's trim as laps are, and a step the trim took whole is dropped.
    proof: src/features/recording/lib/savedLaps.ts#rebaseSteps
  - says: A step log too long to keep loses its words first, and one too long even then is not kept, while the activity is saved.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_step_logs.rs#bounded_body
  - says: An activity's page shows the plan entry it answers under its labels, and its menu adds it to an entry, changes its entry, adds a new entry from it, or says it is in no plan.
    proof: src/features/fitness/lib/activityPlan.ts
  - says: Routes offered to follow are the athlete's own saved routes for the sport that start near the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/nearby_routes.rs
  - says: A section cannot be followed, only a route.
    proof: src/features/recording/hooks/useNearbyRouteOverlay.ts
---

Wenn du dein Training in intervals.icu planst, kann Veloq den Plan für dich starten. Eine Bibliothek ohne Kalender (nur Dateien, Garmin oder eine Gesundheitsbibliothek) hat kein geplantes Training anzubieten, dein eigener Plan funktioniert aber trotzdem. Wie du ihn schreibst, steht unter [Dein Training planen](../../fitness/planning/).

## Aus einem Plan starten

Öffne **{{label recording.startActivity}}**. Dort steht das geplante Training von heute. Tippe daneben auf **{{label recording.startWithPlan}}**, und der Plan ist angehängt. Die Aufzeichnung beginnt in der Sportart des Trainings, außer du hast auf diesem Bildschirm eine andere Sportart aus derselben Familie gewählt, Radfahren oder Laufen. So hält **{{label activityTypes.VirtualRide}}** über einer geplanten Fahrt den Plan auch drinnen, und **{{label activityTypes.Treadmill}}** über einem geplanten Lauf tut dasselbe. Jede andere Wahl oder keine lässt die Sportart des Trainings, und eine Sportart, die nur der Standard ist, ändert nie einen Plan.

{{walk feed-record}}

Veloq kopiert den Plan, wenn du startest. Änderst du das Training in intervals.icu mittendrin, behält die Aufzeichnung die Kopie, mit der sie begonnen hat. Die fertige Aktivität wird beim Hochladen dem Kalendereintrag zugeordnet.

## Aus einer Zeile deines Wochenplans starten

Eine neue Lauf-, Rad- oder Schwimmzeile kann Schritte aus **{{label weekPlan.buildSteps}}** übernehmen, bevor sie gespeichert wird. Änderst du die Schritte eines gespeicherten Trainings, listet Veloq die kommenden Einträge mit einer Kopie davon auf, jeden mit einem Schalter. Schalte die ein, die die Änderung übernehmen sollen, und tippe auf Anwenden. Ein einziges Rückgängig stellt sie wieder her. Kopien, die du inzwischen bearbeitet hast, und schon vergangene Tage stehen nicht in der Liste.

Die Einheiten und Rennen deines eigenen Wochenplans für heute und die, die auf keinem Tag stehen, werden unter dem Kalendertraining mit demselben **{{label recording.startWithPlan}}** aufgelistet. Eine Notiz, eine Auszeit oder ein Ziel liest man und startet man nicht, darum steht es nie dort. Eine Zeile mit einem Krafttraining startet mit ihrer eigenen Kopie davon, die beim Einplanen entstanden ist. Änderst oder löschst du das gespeicherte Training später, bleibt eine schon geplante Zeile unberührt. Eine kopierte Einheit startet mit ihren Sätzen, und jede andere Zeile startet eine schlichte Aufzeichnung ihrer Sportart oder der Sportart aus derselben Familie, die du gewählt hast, wie oben. Wenn du speicherst, wird die Aktivität mit der Zeile verbunden, und eine Zeile, aus der schon aufgezeichnet wurde, wird nicht noch einmal angeboten. Verwirfst du die Aufzeichnung, bleibt die Zeile, wie sie war. Die Zeile bleibt in Veloq, es sei denn, du schaltest **{{label planExchange.switch}}** auf der Seite **{{label planReminder.pageTitle}}** ein. Ist er an, wird die Zeile mit Tag, Sportart, Worten, Zeit, Distanz, Schritten und Notiz gesendet, und die Zuordnung kann mitgehen. Ist er aus, geht wie zuvor nur die Nummer eines Kalendertrainings mit dem Upload. Siehe [Pläne austauschen](../../sources/exchanging-plans/).

## Den Eintrag wählen, dem eine Aufzeichnung antwortet

Die Prüfung einer Aufzeichnung hat eine Zeile **{{label recording.plan.row}}**, wenn die Aufzeichnung von einem Eintrag kam oder diese Woche einen offenen enthält. Sie zeigt den Eintrag oder **{{label recording.plan.choose}}**. Tippe darauf, um einen anderen offenen Eintrag der Woche zu wählen, eigen oder aus dem Kalender, oder **{{label recording.plan.none}}**. Sie fragt nie nach und hält Speichern nie auf. Die Wahl wird sofort in Veloq gespeichert, ohne Netz, der Eintrag gilt also gleich als erledigt. Die Nummer des Kalendertrainings geht nur dann mit dem Upload zu intervals.icu, wenn der beantwortete Eintrag das Training ist, von dem du gestartet bist. Jede andere Wahl, oder keine, sendet keine Nummer. Keiner nach dem Start von einem Eintrag lässt die Aktivität in keinem Plan, die eigene Zuordnung des Kalenders bringt sie also nicht zurück.

### Schritte in einer Zeile

Wenn sich die Worte einer Zeile für ihre Sportart als Schritte lesen lassen, etwa `4x8min hard, 2min easy`, listet das Blatt die Schritte mit ihren Zeiten und Distanzen unter dem Text auf, neben **Diesen Schritten folgen**. Der Schalter ist für eine neue Zeile aus. Ist er an, führt eine Aufzeichnung, die aus der Zeile gestartet wurde, diese Schritte aus wie bei einem Kalendertraining. Eine Zeile, deren Worte sich nicht als Schritte lesen lassen, ein gespeichertes Krafttraining und eine Sportart ohne Auswertung bleiben Text und zeigen weder die Liste noch den Schalter. Änderst du die Worte so, dass sie sich anders lesen, geht der Schalter wieder aus.

Ein Ziel in den Worten wird zum Ziel des Schritts. So folgt `4x8min @ 95-100%, 2min easy` bei einem Radtraining vier Schritten von 8 Minuten bei 95 bis 100 % der FTP, und die Aufzeichnung zeigt die Schrittleiste. <!-- figure: an example target typed in a line's words, not a constant --> Veloq liest `% FTP`, Watt, eine Leistungszone, `% LTHR`, `% max. HF`, bpm, eine Herzfrequenzzone und eine Pace wie `4:30/km`. Ein Prozentwert oder eine Zone ohne genanntes Maß ist Leistung, und nur bei einem Radtraining. Ein Prozentwert wird mit der für die Sportart gespeicherten Schwelle in Watt oder bpm umgerechnet. Ist keine gespeichert, steht der Prozentwert allein. Worte mit zwei Zielen, oder mit einem, das Veloq nicht zuordnen kann, bleiben Worte.

## Wie die Schritte laufen

- Ein Schritt mit Zeit zählt auf der Bewegungsuhr herunter, eine Pause frisst also nichts davon.
- Ein Schritt mit Distanz endet, wenn du sie zurückgelegt hast.
- Ein Schritt mit keinem von beiden wartet, bis du auf **{{label recording.workoutNext}}** tippst. Die Anleitung sagt **{{label recording.workoutPressNext}}** neben dem Schritt und zeigt keinen Countdown.
- Eine Rampe zeigt das Ziel, das du erreicht hast, in der Mitte einer Rampe von 100 auf 200 W liest die Anleitung also 150 W.
- Ein Ziel wird so angezeigt, wie der Plan es geschrieben hat, und bei Leistung und Herzfrequenz steht der echte Wert aus deiner Schwelle daneben, etwa `75% FTP (180 W)`. Ein Pace-Ziel bleibt, wie es geschrieben ist.

Beim Speichern behält Veloq mit der Aktivität, wann jeder Schritt begann und endete, und ihr Diagramm-Tab zeigt sie unter **{{label activityDetail.planSteps.title}}**. Siehe [in einer Aktivität](../../activities-and-the-map/inside-an-activity/). Ein Kürzen in der Prüfung verschiebt die Schritte mit, wie es die Runden verschiebt, und ein ganz weggekürzter Schritt ist weg. Ein Schritt, den du nie erreicht hast, bleibt in der Liste als **{{label activityDetail.planSteps.notReached}}**. Ein sehr langer Plan behält seine Schritte ohne ihre Worte, und einer, der selbst dann zu lang ist, behält keine. Die Aktivität wird in beiden Fällen gespeichert.

Ein Schrittwechsel wird auf dem Aufzeichnungsbildschirm angezeigt. Der Sperrbildschirm zeigt den aktuellen Schritt, sein Ziel und die verbleibende Zeit oder Distanz, etwa `Schritt 3 von 8 · 250–270 W · noch 2:40`: unter Android in der Benachrichtigung, auf einem iPhone in der Live Activity. Ein Schritt ohne Zeit und Distanz sagt, dass er auf dich wartet. Ein Schrittwechsel wird nicht angesagt. Jeder Schritt, der endet, schließt eine Runde an seiner eigenen Grenze, die Runden passen also zum Plan. Dein Telefon vibriert bei jedem Wechsel nur einmal, wenn du auf der Seite Trainingsplan Bei jedem Schritt vibrieren einschaltest, was aus ist, bis du es tust.

## Die Schritte als Trainingsdatei teilen

Öffne eine gespeicherte Zeile deines Wochenplans, die sich als Schritte lesen lässt, und **{{label weekPlan.shareFit}}** sendet sie als FIT-Trainingsdatei, die eine App oder ein Gerät öffnen kann, das Trainingsdateien liest. Prozentwerte einer Schwelle werden aus deinen gespeicherten Schwellen in Watt oder Schläge pro Minute umgerechnet. Ein Ziel, das die Datei nicht halten kann, bleibt weg, und das Blatt sagt über der Schaltfläche, welcher Schritt was verloren hat: Eine Rampe bleibt als ihr Bereich, ein Zonenbereich als seine erste Zone, ein Prozentwert ohne gespeicherte Schwelle fällt weg, und Notizen über das Feld hinaus werden abgeschnitten. Bearbeite die Zeile und speichere sie vor dem Teilen, denn die Datei entsteht aus der gespeicherten Zeile.

## Einer Aktivität nachträglich einen Eintrag geben

Öffne den Tag des Eintrags im Plan-Bildschirm. Eine Einheit oder ein Rennen von heute oder einem früheren Tag ohne Aktivität zeigt **{{label weekPlan.chooseActivity}}**. Tippe darauf und wähle aus der Liste. Zuerst kommen die Aktivitäten des eigenen Tages des Eintrags, dann die nächsten Tage, und die Pfeile blättern die Liste um eine Woche. Nichts wird für dich gewählt. Ein Tipp auf eine Zeile gibt die Aktivität dem Eintrag und schließt die Liste.

Eine Aktivität, die schon auf einem anderen Eintrag liegt, sagt das in ihrer Zeile, und sie zu nehmen verschiebt sie: Der Hinweis nennt den Eintrag, von dem sie kam. Hat ein Eintrag eine Aktivität, bietet sein Menü **{{label weekPlan.changeActivity}}**, **{{label weekPlan.addAnotherActivity}}** und **{{label weekPlan.removeActivity}}**, jedes eine Änderung mit einem Rückgängig. Entfernst du eine Aktivität, die intervals.icu zugeordnet hat, bleibt sie in keinem Plan, der nächste Sync bringt sie also nicht zurück. Eine Zuordnung durch intervals.icu sagt **{{label weekPlan.pairedOnSource}}**. Es funktioniert gleich bei deinen eigenen Einträgen und bei Trainings und Rennen, die du aus dem Kalender erhalten hast, und nichts wird an intervals.icu gesendet. Eine Aktivität an einem anderen Tag bleibt an ihrem eigenen Tag. Nur der Eintrag zeigt sie als erledigt.

## Den Eintrag von der Aktivität aus wählen

Eine Aktivität, die einen Planeintrag beantwortet, zeigt unter ihren Labels eine Zeile **{{label weekPlan.planRow}}** mit dem Namen und dem Tag des Eintrags. Tippe darauf, um den Tag zu öffnen. Ohne Eintrag zeichnet die Seite nichts und schlägt nichts vor.

Das Menü der Aktivität hat **{{label weekPlan.addToPlan}}**, oder **{{label weekPlan.changePlanEntry}}**, wenn sie einen Eintrag hat. Die Liste zeigt die Einträge der Woche mit dem eigenen Tag der Aktivität zuerst, und die Pfeile blättern die Woche. Ein Eintrag, der schon eine Aktivität hat, sagt das, und diese wird daneben hinzugefügt. Am Ende nimmt **{{label weekPlan.newFromActivity}}** Tag, Sportart und Namen der Aktivität und lässt die geplante Zeit und Distanz leer. **{{label weekPlan.notInPlan}}** erscheint nur, wenn die Aktivität einen Eintrag hat. Jede Wahl ist eine Änderung mit einem Rückgängig.

## Eine geplante Krafteinheit

Eine geplante Krafteinheit wird Zeile für Zeile gelesen. Eine Zeile wie `Squat 3x10 40 kg rest 90s` wird zu einer Übung mit drei Sätzen zu je zehn Wiederholungen, vierzig Kilogramm und neunzig Sekunden Pause. Ein Bereich wie `3x8-12` plant die niedrigere Zahl. Eine Zeile, die Veloq nicht lesen kann, wird als Notiz behalten, damit nichts verloren geht. [Krafteinheiten](../strength-workouts/) beschreibt, wie die Einheit aufgezeichnet wird.

Die Prüfung einer Krafteinheit hat unter ihrem Namen dieselbe Zeile **{{label recording.plan.row}}**. Die Wahl wird mit der Einheit behalten, eine Einheit, die sich selbst speichert, nach einem Neustart oder nach langem Warten, beantwortet also den Eintrag, den du dort gewählt hast.

## Einer gespeicherten Route folgen

Tippe auf dem Aufzeichnungsbildschirm auf eine Routenlinie auf der Karte oder wähle **{{label recording.routeOverlay.title}}**. Veloq bietet dir deine eigenen gespeicherten Routen für diese Sportart an, die in deiner Nähe beginnen, danach **{{label recording.routeOverlay.allRoutes}}**. Es wird nichts verfolgt, bis du eine auswählst, und einem Abschnitt kann man nicht folgen.

Während du folgst, zeigt der Bildschirm die verbleibende Distanz. Die nächste Abbiegung wird rechtzeitig angezeigt, und ein Abweichen von der Route wird sofort angezeigt, unter Android mit einer Vibration. Die Abbiegehinweise bleiben auf dem Bildschirm. [Einer Route folgen](../../routes-and-sections/following-a-route/) enthält die Regeln für an, aus und zurück.
