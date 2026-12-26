---
title: Krafttraining
description: Eine Krafteinheit Satz für Satz aufzeichnen, zwischen den Sätzen pausieren, Stangen und Hantelscheiben einrichten und Trainings hinein- und herausbekommen.
sidebar:
  order: 5
translatedFrom: 26e09099d3ade8e689e444a455d9cb5bea5493c7
claims:
  - says: Weight Training opens the strength recorder, which starts empty, from a plan, from a previous session or from a saved workout.
    proof: src/features/recording/components/StrengthStart.tsx
  - says: A workout can be saved and started again, and the phone cannot rename or delete a saved workout.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/saved.rs
  - says: Lifts grouped as a superset or circuit alternate set by set, and rest waits for the end of the round.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: An exercise that is added brings the sets from the last session that had it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: Rest is off until it is set, and has presets to choose from.
    proof: src/features/recording/lib/strengthRest.ts
  - says: A live workout is kept in the database as it changes, so it survives a restart, and only one is live at a time.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs
  - says: Warm-up sets are left out of the saved file and the summary.
    proof: modules/veloqrs/rust/veloqrs/src/strength/summary.rs
  - says: The equipment screen lists bars, plates and fixed weights, and the focus view draws the plates for each side.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs
  - says: Plates are chosen by the fewest plates, then the heaviest first, and when a weight cannot be made the nearest two are named.
    proof: modules/veloqrs/rust/veloqrs/src/strength/loading.rs
  - says: On Android a Garmin watch running Veloq's data field follows the live workout, its presses move the workout on the phone, and the last one can be undone.
    proof: src/features/recording/lib/strengthWatch.ts
  - says: A lift the watch pauses shows how far in it paused and your sets, can be finished at the pause or resumed on the phone, and offers to finish once the watch has gone quiet.
    proof: src/features/recording/components/StrengthWatchPaused.tsx
  - says: The watch sheet names the watch, says when it was last heard and whether the plan is on it, and offers the fix, such as sending the plan again, when something is wrong.
    proof: src/features/recording/components/StrengthWatchSheet.tsx
  - says: A strength entry of today's plan, or one on any day of this week, that holds sets and is not yet answered heads the watch's start list, and a lift begun from it uses the entry's own sets and answers the entry when finished.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/watch_link.rs
  - says: A stopped workout left on its review is saved when the watch starts the next one, and one with no set ticked is put aside instead.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/live.rs#start_live_strength_session_with
  - says: A stopped workout saves itself a while after its stop, or once the watch's copy is stored, and one left running is stopped at the last thing done and saved later, never while its review is on screen.
    proof: modules/veloqrs/rust/veloqrs/src/strength/recording.rs#settle_due_lift
  - says: A stopped workout's review offers Start another workout, which saves the stopped one, and a lift that ended with no set ticked waits on the start screen for a day to be logged by hand or discarded.
    proof: modules/veloqrs/rust/veloqrs/src/objects/strength_live.rs#start_data
  - says: A watch press lands on the set it was made for after sets are added or removed on the phone, and of one set changed on both, the later change to its reps or weight stands.
    proof: modules/veloqrs/rust/veloqrs/src/strength/watch_link/apply.rs#take_press
  - says: A workout is finished with a name, and one line per exercise can be written into the activity's description.
    proof: modules/veloqrs/rust/veloqrs/src/strength/summary.rs
  - says: On a lift this phone recorded, the page lists the recordings of that day from elsewhere to pair with.
    proof: src/features/activity/components/LiftPairingControl.tsx#LiftPairingControl
  - says: A paired lift's Where it is list says its sources are linked as one activity and unpairs it, or says why it cannot be unpaired.
    proof: src/features/activity/components/ActivityPlaces.tsx#ActivityPlacesList
  - says: Pairing puts the phone's session, sets and sources onto the watch's recording, keeps the phone's file beside the watch's, and the phone's own row goes.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#pair_lift
  - says: The watch's sets are set aside when the phone's sets replace them, so parting gives them back.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#set_aside_partner_sets
  - says: Unpairing stores the phone's side again from its own file, and the row keeps the rest.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#part_lift
  - says: A pair made or parted by hand is kept through later syncs, and a recording parted from its pair is not paired again by Veloq.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#holds_parted
  - says: When intervals.icu already holds the watch's copy, the phone's lift upload is closed as landed and nothing is sent; otherwise it is owed under the paired workout.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#settle_on_join
  - says: When the watch's file holds finished sets after every set the phone has, the lift's page asks once whether to keep the phone's sets or add the watch's with blank reps, and the answer is kept.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/lift_pairing.rs#watch_question_of
---

Eine Krafteinheit wird Satz für Satz aufgezeichnet, nicht als Uhr und Karte. Veloq hält Gewicht, Wiederholungen und Pause für jeden Satz fest, dazu eine Herzfrequenz, wenn ein Sensor gekoppelt ist.

## Starten

Öffne **{{label recording.startActivity}}**, wähle Krafttraining und starte es. Der Startbildschirm bietet:

- **{{label strength.recorder.startEmpty}}**.
- **{{label strength.build.title}}**, das ein Training speichert, ohne eines zu starten. Siehe unten.
- **{{label recording.startWithPlan}}**, wenn dein Kalender für heute ein Krafttraining enthält.
- **{{label strength.recorder.logPast}}**, ein Formular für eine Einheit, die du nicht live aufgezeichnet hast.
- **{{label strength.recorder.import}}**, für eine Trainingsdatei.
- Eine Liste deiner letzten Trainings, um sie noch einmal zu starten. Zwei Einheiten mit denselben Übungen zählen als ein Eintrag.
- **{{label strength.recorder.savedWorkouts}}** und **{{label strength.recorder.removedWorkouts}}**, die du wiederherstellen kannst. Ein gespeichertes Training kann vom Telefon aus gestartet und geteilt werden. Umbenennen oder Löschen geht im verknüpften Browser, nicht auf dem Telefon.

{{gallery strength-start history}}

## Ein Training bauen

**{{label strength.build.title}}** listet deine Übungen der Reihe nach auf. Jede Übung hat ihre Sätze, und ein Tipp auf einen Satz öffnet seine Wiederholungen oder Zeit, sein Gewicht und seinen Aufwärmsatz auf einem Zahlenfeld. **{{label strength.recorder.addExercise}}** öffnet die Übungsauswahl. Zwei Tasten schieben eine Übung nach oben oder unten, und **{{label strength.recorder.groupWithNext}}** macht sie mit der nächsten zu einer Gruppe. Die Pause nach einer Übung oder nach ihrer Gruppe hat ihren eigenen Stepper. Nichts braucht Ziehen.

Jeder Satz, den du baust, ist ein geplanter Satz. Erledigt ist nichts, bis du es tust. Ein gespeichertes Training braucht einen Namen, und es erscheint unter **{{label strength.recorder.savedWorkouts}}**.

Dieselbe Seite öffnet sich von einem Planeintrag an einem Krafttrainingstag: **{{label weekPlan.buildWorkout}}** baut die eigene Kopie des Eintrags, und **{{label strength.build.saveForReuse}}** behält es zusätzlich als gespeichertes Training. Ein gespeichertes Training später zu ändern, ändert nie einen Eintrag, der daraus gebaut wurde. Die Zeit des Eintrags bleibt leer, es sei denn, du tippst sie ein, denn Veloq rechnet sie nicht aus den Sätzen aus.

## Während des Trainings

Jede Übung hat für jeden Satz eine Zeile: das Gewicht, die Wiederholungen und ein Häkchen. Tippe auf eine Zahl, um sie einzugeben, tippe auf das Häkchen, wenn der Satz fertig ist. Eine Änderung an einem Satz wird auf die Sätze darunter übertragen, die denselben Wert hatten. Das Menü an einem Satz markiert ihn als Aufwärmsatz, als linke oder rechte Seite oder macht ihn zum nächsten Satz. Das Menü an einer Übung legt ihre Pause fest, entfernt sie oder gruppiert sie mit der darüber oder darunter.

Zwei gruppierte Übungen sind ein **{{label strength.recorder.superset}}**, drei oder mehr ein **{{label strength.recorder.circuit}}**. Sie wechseln sich Satz für Satz ab, und die Pause wartet bis zum Ende der Runde.

Eine Übung, die du hinzufügst, bringt die Sätze aus der letzten Einheit mit, die sie hatte, markiert mit der Angabe, wie lange das her ist, sodass du von dem ausgehst, was du zuletzt gemacht hast. Eine Übung, die neu für dich ist, beginnt mit einem leeren Satz.

{{gallery strength-live-workout mid-set}}

Die Leiste unten nennt den aktuellen Satz. Während einer Pause zählt sie herunter, mit einer Taste, um sie zu verlängern oder zu verkürzen, und einer, um den nächsten Satz zu starten.

Wenn du einen Satz beendest, zeigt sein Blatt die Zahl, die du geschafft hast, und zählt in seiner Bestätigungstaste von {{fact recording.setConfirmSeconds}} herunter. Tust du nichts, wird die Zahl bestätigt, wenn der Countdown null erreicht. Ein Tippen auf das Blatt hält den Countdown an, und der Satz wartet darauf, dass du ihn bestätigst.

{{gallery strength-live-workout resting}}

**{{label strength.focus.open}}** zeigt jeweils einen Satz in großer Schrift, mit dem Pausen-Countdown und den trainierten Muskeln. Seine Zuklapp-Taste in der unteren Ecke oder Zurück bringt dich mit demselben aktuellen Satz zurück zum vollständigen Training.

{{gallery strength-focus set}}

{{gallery strength-focus rest}}

Auf Android folgt eine Garmin-Uhr, auf der das Datenfeld von Veloq läuft, dem Training mit dir. Sie bekommt den Plan, wenn das Training startet, und nach jeder Änderung, die du auf dem Telefon machst, und ein Druck auf die Rundentaste der Uhr hakt den Satz auch hier ab. Ein kleines Uhrsymbol in der Kopfzeile sagt, ob die Uhr verbunden ist, noch auf den Plan wartet oder nicht mehr antwortet. **{{label strength.watch.undo}}** nimmt den letzten Druck von der Uhr zurück und bewegt die Uhr mit zurück. Ohne Uhr ändert sich nichts. Ein Satz, den die Uhr verspätet schickt, zählt trotzdem: Er landet im Training, auch nachdem du es auf dem Telefon gestoppt oder beendet hast, und ein hier verworfenes Training bleibt {{fact recording.watchKeepDays}} Tage unsichtbar aufbewahrt, falls die Uhr noch Sätze schickt. Jeder Druck findet den Satz, für den er gemacht wurde, auch wenn du hier inzwischen Sätze hinzugefügt oder entfernt hast. Änderst du Wiederholungen oder Gewicht desselben Satzes auf beiden, gewinnt die spätere Änderung.

Die Kopfzeile zeigt die Uhr und die erledigten Sätze. Kommt eine Herzfrequenz herein, zeigt sie außerdem den letzten Wert neben einer Kurve der letzten Minuten.

{{gallery strength-live-header heart-rate}}

Tippe auf das Uhrsymbol, um **{{label strength.watch.sheet.title}}** zu öffnen. Es nennt die Uhr, sagt, wie lange es her ist, dass Veloq zuletzt von ihr gehört hat, und ob der Plan auf der Uhr ist oder noch unterwegs. Stimmt etwas nicht, bietet eine Schaltfläche die Lösung an, etwa den Plan erneut zu senden. Eine Zeile unten öffnet die Seite der Garmin-Uhr.

{{gallery strength-watch-sheet plan-on-watch}}

{{gallery strength-watch-sheet plan-on-its-way}}

Pausiere das Training auf der Uhr, und das Telefon folgt. Der Bildschirm macht **{{label strength.recorder.pausedOnWatch}}** Platz, mit dem Stand, bei dem das Training pausierte, und deinen Sätzen, wie sie standen. **{{label strength.recorder.resumePaused}}** gibt das Training an das Telefon zurück. **{{label strength.recorder.finishPaused}}** geht weiter zur Übersicht, die das Training bei der Pause beendet. Wird die Uhr danach still, bietet Veloq an, das Training zu dem Zeitpunkt zu beenden, an dem es pausierte.

{{gallery strength-watch-paused paused}}

{{gallery strength-watch-paused offer}}

Hast du für heute oder für einen beliebigen Tag dieser Woche eine Krafteinheit geplant? Läuft kein Training, steht sie gleich nach dem leeren Training oben auf der Startliste der Uhr, markiert als Heute oder Beliebiger Tag. Starte sie dort, und das Training läuft mit den eigenen Sätzen des Eintrags und beantwortet den Eintrag, wenn du es beendest. Verwirfst du das Training, bleibt der Eintrag offen. Ein Eintrag, der nur aus Worten besteht, hat keine Sätze und wird nicht aufgelistet. Einer, den du seit dem Versand der Liste beantwortet oder gelöscht hast, startet nichts, und die Uhr bekommt die Liste erneut.

Das nächste Training schon auf der Uhr gestartet, während das letzte noch auf seinem Abschlussbildschirm stand? Kein Problem. Veloq speichert das gestoppte Training unter seinem üblichen Namen, mit jedem abgehakten Satz, und das neue läuft weiter. Ein gestopptes Training ohne abgehakten Satz wird beiseitegelegt statt gespeichert.

Alles zur Verbindung steht auf einer Seite: **{{label remoteLink.title}}**, dann **{{label garminWatch.title}}** unter **{{label remoteLink.groupWatches}}**. Die obere Karte nennt die Uhr, sagt, wie es um die Verbindung steht (verbunden, Plan unterwegs, Plan auf der Uhr, außer Reichweite) und bietet den nächsten Schritt an, wenn einer nötig ist, etwa **{{label garminWatch.action.sendPlanAgain}}**. **{{label garminWatch.sections.title}}** listet auf, was die Uhr hält und was gesendet, aber noch nicht bestätigt wurde. **{{label garminWatch.syncNow}}** sendet die Abschnitte, die der Uhr fehlen, und fragt sie, was sie hält. **{{label garminWatch.helpTitle}}** klappt die Einrichtungsschritte, den Installationsstand des Lift-Bildschirms, eine Testtaste und die letzte Aktivität der Verbindung weg.

Der Veloq-Bildschirm wird auf der Uhr hinzugefügt, einmal für jede Sportart. Die Schritte stehen auf [Die Garmin-Uhr](../garmin-watch/).

Um die Uhr auch bei gesperrtem Telefon weiter zu hören, braucht Android für Veloq die Berechtigung für Geräte in der Nähe. Sagst du Nein, folgt die Uhr trotzdem, solange Veloq auf dem Bildschirm ist.

Die Pause ist aus, bis du sie einschaltest. Wähle einen Standard unter **{{label recording.settings}}** oder lege sie für eine einzelne Übung fest. Wenn eine Pause endet, bekommst du eine Benachrichtigung mit dem nächsten Satz, auf Android und iPhone, sodass du den Bildschirm verlassen kannst. Auf Android kann eine Benachrichtigung verspätet eintreffen, weil Veloq keine exakten Alarme anfordert.

Speichern vergessen? Veloq kümmert sich darum. Ein gestopptes Training speichert sich {{fact recording.forgottenHours}} Stunden später selbst, oder sobald die eigene Kopie deiner Uhr ankommt. Eines, das weiterläuft und {{fact recording.forgottenHours}} Stunden lang nichts abgehakt bekommt, wird bei deiner letzten Aktion gestoppt und speichert sich {{fact recording.assumedSaveHours}} Stunden danach. Solange die Übersicht auf dem Bildschirm ist, speichert sich nichts selbst, ein dort eingegebener Name wird übernommen, und ist die App geschlossen, passiert alles beim nächsten Öffnen. Jede Änderung wird gespeichert, während du sie machst, das Schließen der App verliert also nichts.

## Stangen und Hantelscheiben

Unter **{{label recording.settings}}** ist der Bildschirm **{{label strength.equipment.title}}** der Ort, an dem du die Stangen, Hantelscheiben und festen Kurzhanteln und Kettlebells einträgst, die du hast.

{{walk recording-equipment}}

Sind sie eingetragen, zeigt die Fokusansicht, welche Scheiben auf jede Seite kommen. Sie nimmt die wenigsten Scheiben, dann die schwersten zuerst. Ein Gewicht, das sie nicht bilden kann, wird mit dem nächsten darunter und darüber gemeldet. Bei einer Langhantelübung wird zuerst die Langhantel vor einer EZ-Stange angeboten. **{{label strength.equipment.share}}** und **{{label strength.equipment.import}}** bringen die Einrichtung zwischen Telefonen hin und her.

## Mit einer Uhr aufzeichnen

Ein Krafttraining kann gleichzeitig auf diesem Telefon und auf einer Uhr aufgezeichnet werden. Die Aufzeichnung des Telefons ist die Einheit, die du hier gemacht hast, mit ihren Sätzen, Wiederholungen und Pausen. Die Aufzeichnung der Uhr ist die eigene Datei der Uhr, mit den Messwerten, die die Uhr aufgenommen hat, und sie erreicht Veloq über die verbundene Quelle, über die sie gekommen ist.

Wenn die beiden mindestens zur Hälfte der kürzeren gleichzeitig laufen, macht Veloq daraus ein Training, wie [welcher Wert gewinnt](../../sources/advanced/which-figure-wins/) beschreibt. Tun sie das nicht, koppelst du sie selbst. Öffne das Krafttraining auf diesem Telefon, wähle **{{label strength.pairWithWatch}}** und such die Aufzeichnung dieses Tages aus. Die Sätze des Telefons ersetzen dann die Sätze der Uhr im gemeinsamen Training, und die Datei des Telefons wird neben der der Uhr aufbewahrt.

**{{label strength.unpair}}** in der Liste **{{label activity.places.title}}** des Krafttrainings gibt beide so zurück, wie sie waren: Das Krafttraining des Telefons wird wieder aus seiner eigenen Datei gespeichert, und die Sätze der Uhr kommen zurück.

Eine Kopplung von Hand bleibt über spätere Synchronisierungen gekoppelt, und eine Trennung bleibt getrennt. Veloq koppelt eine getrennte Aufzeichnung nicht von selbst wieder.

Ein Krafttraining, dem deine Uhr gefolgt ist, wartet, bis die Kopie der Uhr über intervals.icu ankommt, bevor die Datei des Telefons gesendet wird. Kommt die Kopie, wird für das Krafttraining des Telefons nichts weiter gesendet. Vergeht ein Tag ohne sie, sieht Veloq einmal auf intervals.icu nach diesem Tag. Ein Krafttraining derselben Einheit dort bleibt erhalten und nichts wird gesendet. Sonst wird das Krafttraining des Telefons unter dem gekoppelten Training gesendet, ebenso jedes spätere, bis wieder eine Kopie der Uhr ankommt. Solange es wartet, steht in der Liste **{{label activity.places.title}}** des Krafttrainings „Wartet auf die Kopie deiner Uhr“. **Jetzt hochladen** überspringt das Warten. Ein Krafttraining, dem keine Uhr gefolgt ist, wird sofort gesendet.

Eine Uhr kann einen Satz halten, den dein Telefon nie gehört hat, etwa einen nach dem letzten Druck. Hat ihre Datei beendete Sätze nach jedem Satz, den das Telefon hat, fragt die Seite des Krafttrainings einmal: **{{label strength.watchQuestion.keep}}** oder **{{label strength.watchQuestion.add}}**. Hinzufügen setzt jeden Satz mit seiner Zeit ein und lässt die Wiederholungen leer, zum Ausfüllen. Deine Antwort wird für diese Datei behalten, Veloq fragt also nicht noch einmal, auch nach einem Trennen und Koppeln nicht.

## Abschließen

Beim Abschließen siehst du die Dauer, die Sätze, das Gesamtvolumen und die durchschnittliche Herzfrequenz, falls es eine gibt. Gib der Einheit einen Namen.

Noch nicht bereit, zum gestoppten Training zurückzugehen? **{{label strength.recorder.startAnother}}** auf der Übersicht führt dich zum Startbildschirm, und ein Start von dort speichert zuerst das gestoppte. Läuft schon ein anderes Training, wird die Rückkehr zum alten verweigert, mit einer Zeile, die sagt warum.

Ein Training, das ohne abgehakten Satz endete, wird nicht gespeichert. Einen Tag lang wartet es auf dem Startbildschirm als Zeile mit der Zeit, zu der es begann, wo **{{label strength.recorder.untickedLog}}** das Formular mit ausgefüllter Dauer öffnet und **{{label strength.recorder.untickedDiscard}}** es entfernt. Danach ist es weg. Eines mit einer Herzfrequenz oder einem abgehakten Aufwärmsatz bleibt in deinen Aufzeichnungen und wird nie ohne deine Bitte entfernt.

Aufwärmsätze bleiben aus der gespeicherten Datei und der Zusammenfassung heraus. Lässt du **Krafttraining-Zusammenfassung** in den Aufzeichnungseinstellungen eingeschaltet, wird eine Zeile pro Übung in die Beschreibung der Aktivität auf intervals.icu geschrieben, danach deine eigenen Notizen.

Einheiten werden nach denselben Regeln wie jede Aufzeichnung hochgeladen. Siehe [deine erste Aktivität](../your-first-activity/). Für den Rest, Scheiben- und Grenzzahlen, siehe [Pausen und Hantelscheiben](../advanced/rest-and-plates/).
