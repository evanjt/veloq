---
title: Der Plan-Bildschirm
description: Eine Woche deines Plans neben dem, was du getan hast, wie du ihn öffnest und wie du der Woche etwas hinzufügst oder eine andere kopierst.
sidebar:
  order: 10
translatedFrom: adf272af5d9ee40a8b8ca0bcd7ac21199e5db552
claims:
  - says: The Plan screen shows one week, with the planned time, the time done and a target, a note row and a row for each entry.
    proof: src/features/plan/screens/PlanScreen.tsx
  - says: The Week plan card opens the Plan screen on the week it shows.
    proof: src/features/fitness/components/sections/WeekPlanCard.tsx
  - says: The Fitness header menu opens the Plan screen on this week.
    proof: src/features/fitness/components/FitnessHeaderMenu.tsx
  - says: A past entry with no activity paired shows the absent mark under done.
    proof: src/features/plan/lib/planWeek.ts#entryPassed
  - says: A workout from intervals.icu can be moved, changed or hidden in Veloq only, and intervals.icu keeps its own.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_stand_ins.rs
  - says: A changed workout is counted once in the week, and a hidden one not at all.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_read.rs#build_weeks
  - says: A recording started from a changed workout carries no intervals.icu event number.
    proof: src/features/fitness/hooks/useWeekPlanActions.ts
  - says: An illness or injury mark cannot be changed or hidden.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_stand_ins.rs#refusal_of
  - says: With the plan kept in step, a change to a workout from intervals.icu sends only the fields changed, and only while each still stands there as it was received.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#send_elsewhere
  - says: A change is compared with the event read by id in the same pass, never with a stored copy.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/plan_exchange/mod.rs#read_unread
  - says: A workout its source locks keeps the change in Veloq, and no request is made.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links.rs#event_may_change
  - says: A change made while keeping in step was off, or one restored from a backup, is sent only after Send this change.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links/switch.rs#answer_event
  - says: Steps replaced in Veloq, and words whose description changed there since, stay in Veloq after the rest is sent.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/plan_exchange/mod.rs#drop_sent
  - says: A tap on a race opens its own sheet, with the days to go counted from the athlete's own today.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/race.rs
  - says: A race's finish time is the clock time of the activities that answered it, legs summed, and blank when any leg holds no clock time.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/race.rs
  - says: A race's letter reads as words, such as Race B, on the week, the day sheet and Weeks.
    proof: src/features/fitness/lib/weekPlanView.ts#raceLabel
  - says: The day sheet draws one row a step, planned beside done, for an entry whose recording kept a step log.
    proof: src/features/plan/components/BesideTable.tsx
  - says: Workouts and plans lists saved workouts, endurance and strength together, newest used first, and saved plans.
    proof: src/features/plan/screens/PlanLibraryScreen.tsx
  - says: Saving weeks as a plan keeps sessions and notes on a day, and leaves out races, time off, targets, the week's note, pairs, links and series.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_use.rs#save_weeks_as_plan
  - says: A saved plan holds its own copy of every workout in it, so changing or deleting a saved workout never changes the plan.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_templates.rs
  - says: Using a plan only adds, leaves out an entry equal to one already there, and writes nothing when a week would be too full.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_use.rs#use_plan
  - says: Deleting a saved plan leaves the entries already added from it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_templates.rs#delete
  - says: Keeping the plan in step lists what will go before it is turned on, folds past and changed entries unticked, and sends the day, sport, words, time, distance, steps and note.
    proof: src/features/settings/components/PlanExchangeOffer.tsx
  - says: Each own entry's day sheet line says where it stands with intervals.icu, and offers Use theirs, Keep mine, Send again or Send this change by state.
    proof: src/features/plan/screens/PlanDaySheet.tsx
---

Der Plan für eine Woche steht im Fitness-Tab als Karte **{{label weekPlan.title}}**. Der Bildschirm **{{label plan.title}}** ist dieselbe Woche in voller Größe, mit dem, was du geplant hast, neben dem, was du getan hast.

## So kommst du hin

Zwei Wege führen hinein:

- **{{label plan.open}}** am Fuß der Karte **{{label weekPlan.title}}**. Es öffnet die Woche, die die Karte gerade zeigt. Blättere die Karte also zuerst zu einer anderen Woche, dann folgt der Bildschirm.
- **{{label plan.title}}** im Menü oben im Fitness-Tab. Es öffnet diese Woche.

{{walk fitness-plan}}

## Die drei Zahlen

Oben auf dem Bildschirm, unter den Daten der Woche:

- **{{label plan.planned}}** ist die geplante Zeit, zusammengezählt, mit der Zahl der Einträge, die eine Zeit hatten (eine Zeile unter der Zahl lautet zum Beispiel „3 von 4 mit Zeit“). Ein Eintrag ohne Zeit zählt trotzdem als Eintrag, er trägt nur nichts bei.
- **{{label plan.done}}** ist die Zeit jeder Aktivität der Woche, **{{label plan.allActivities}}**, geplant oder nicht.
- **{{label plan.target}}** ist das Wochenziel. Ein Zeitziel für alle Sportarten wird als Zeit angezeigt. Jede andere Zielgruppe zeigt, wie viele es sind, und eine Woche ohne Ziele zeigt einen Strich.

Ein Strich irgendwo auf dem Bildschirm heißt: Keine Quelle hat diese Zahl geliefert. Veloq füllt sie nicht mit einer Schätzung auf.

## Die Wochennotiz

**{{label plan.weekNote}}** zeigt die erste Notiz deines Plans für die Woche, oder einen Strich, wenn es keine gibt.

## Die Tage

Jeder Tag der Woche hat eine Zeile, und ein Tag mit mehreren Einträgen hat mehrere. Ein Eintrag zeigt seine Sportart, seinen Namen und zwei Spalten, **{{label plan.columnPlanned}}** und **{{label plan.columnDone}}**. Tippe auf einen, um seinen Tag zu öffnen.

Im Tagesblatt hat ein Eintrag, dessen Aufzeichnung seinen Schritten gefolgt ist, außerdem eine Zeile pro Schritt, geplant neben getan, in den eigenen Worten des Schritts. Ein Schritt, den die Aufzeichnung nie erreicht hat, lautet **{{label activityDetail.planSteps.notReached}}**. Nichts wird bewertet, abgehakt oder eingefärbt.

Ein Tag ohne Plan zeigt ein Plus. Tippe darauf, um diesem Tag einen Eintrag hinzuzufügen. Einträge ohne Tag stehen am Ende unter **{{label weekPlan.anyDay}}**.

Ist der Tag eines Eintrags vorbei und wurde keine Aktivität zugeordnet, zeigt seine Spalte „getan“ einen Strich, der als **{{label plan.noActivityPaired}}** vorgelesen wird. Ein Eintrag, der noch bevorsteht, zeigt dort noch nichts.

Öffnest du einen Tag, bekommt jeder Eintrag eine kleine Tabelle, **{{label weekPlan.planned}}** links und **{{label weekPlan.done}}** rechts, ohne Unterschied, Prozentwert oder Farbe dazwischen. Die Zeilen sind **{{label plan.measureTime}}**, **{{label plan.measureDistance}}** und **{{label metrics.trainingLoad}}**, bei einer Krafteinheit danach eine Zeile pro Übung, mit den geplanten Sätzen neben den protokollierten. Eine Zahl, die keine Quelle geliefert hat, ist ein Strich, nie eine Schätzung. Bei einem Eintrag ohne Plan entfällt die Spalte „geplant“.

**{{label plan.otherActivities}}** zählt, was du getan hast und kein Eintrag beansprucht hat. Tippe darauf, um sie zu öffnen.

Eine offene Einheit dieser Woche hat neben **{{label weekPlan.start}}** den Eintrag **{{label weekPlan.placesRow}}**. Er öffnet deine eigenen Routen und Abschnitte, die höchstens 25 km entfernt <!-- figure: FIT_RADIUS_METRES in persistence/nearby_routes.rs --> starten, die am besten passenden für diese Einheit zuerst, höchstens zehn. Jede Zeile ist eine Zeile: Name, Länge, wie weit entfernt und warum sie passt, mit dem geplanten Wert neben dem des Orts. **{{label weekPlan.placesAll}}**, **{{label weekPlan.placesFlat}}** und **{{label weekPlan.placesClimbs}}** beschränken die Liste auf Abschnitte dieser Art. Das Öffnen des Blatts fragt nie nach deinem Standort. Es nutzt eine Position, die das Telefon schon hat, sonst sucht es dort, wo du meist startest, und sagt, welche. **{{label weekPlan.placesNearMe}}** erscheint, wenn keine Position genutzt wurde, und nur dieses Tippen darf fragen. **{{label weekPlan.startHere}}** in einer Routenzeile öffnet Aufzeichnen für diese Einheit mit der schon verfolgten Route, und die Routenliste von Aufzeichnen öffnet dann mit **{{label recording.routeOverlay.fitsPlan}}**. Eine Abschnittszeile hat keine solche Schaltfläche, denn einem Abschnitt folgt man auf dem Telefon nicht.

Hast du am Dienstag entschieden, wo Samstags Bergintervalle laufen? **{{label weekPlan.placeChoose}}** in einer Zeile behält diese Route oder diesen Abschnitt bei der Einheit, und das Tagesblatt zeigt dann ihren Namen dort, wo **{{label weekPlan.placesRow}}** stand. **{{label weekPlan.start}}** bei einer Einheit mit gewählter Route öffnet Aufzeichnen mit der schon verfolgten Route. Die gewählte Zeile heißt **{{label weekPlan.placeClear}}** und nimmt die Wahl zurück. Beide Änderungen haben ein Rückgängig. Die Wahl gehört zu deinem Plan, kommt also in jedes Backup und mit jeder Wiederherstellung zurück. Ein Abschnitt, der später aufgegeben wird, oder eine Route, die neu gruppiert wird, wird einfach nicht mehr gezeigt und taucht wieder auf, wenn die Erkennung ihn zurückbringt.

## Rennen

Ein Rennen trägt seinen Buchstaben in Worten: **{{label weekPlan.raceNoLetter}}**, dann A, B oder C, auf der Woche, auf seinem Tag und in den Wochen. Ein Rennen ohne Buchstaben sagt nur **{{label weekPlan.raceNoLetter}}**.

Tippe auf ein Rennen, um sein eigenes Blatt statt seines Tages zu öffnen. Es zählt ab deinem eigenen Heute bis zur Startlinie: eine Zahl von Tagen davor, **{{label plan.race.today}}** am Tag selbst und **{{label plan.race.past}}**, sobald es vorbei ist. Darunter stehen **{{label plan.race.date}}**, **{{label plan.race.startTime}}**, **{{label plan.race.distance}}**, **{{label plan.race.priority}}**, **{{label plan.race.goal}}** und **{{label plan.race.finish}}**, jedes mit einem Strich als Platzhalter, bis es etwas zu zeigen gibt, und deine Notiz, wenn du eine geschrieben hast.

**{{label plan.race.finish}}** ist die Uhrzeit der Aktivitäten, die dem Rennen zugeordnet sind, Pausen eingerechnet. Ein Rennen in Teilen, etwa Schwimmen, Radfahren und Laufen, zählt seine Abschnitte zusammen und listet jeden unter **{{label plan.race.legs}}**. Hat ein Abschnitt keine Uhrzeit, bleibt die Zielzeit leer, statt geschätzt zu werden.

Im Blatt:

- **{{label weekPlan.start}}** beginnt die Aufzeichnung, bei einem Rennen dieser Woche, dem noch nichts zugeordnet ist.
- **{{label weekPlan.chooseActivity}}** ordnet ihm eine Aktivität zu, die du schon gemacht hast.
- **{{label weekPlan.edit}}** öffnet ein eigenes Rennen im Editor. Ein Rennen aus einer Quelle ändert sich nur dort.
- **{{label plan.race.weeksBefore}}** öffnet die Wochen mit der Woche des Rennens am Fuß, sodass der Aufbau darüber steht.

Das nächste Rennen steht auch oben in der Liste der Wochen. Tippe darauf, um dasselbe Blatt zu öffnen.

## Einen Eintrag verschieben und kopieren

Halte einen eigenen Eintrag gedrückt, um sein Menü zu öffnen: **{{label weekPlan.tomorrow}}**, **{{label weekPlan.nextWeek}}**, **{{label weekPlan.pickDay}}**, **{{label weekPlan.copyTitle}}** und **{{label weekPlan.remove}}**. Ein Screenreader listet dieselben Möglichkeiten als Aktionen der Zeile. Ein Eintrag aus einer Quelle hat kein Menü. Ein Training von intervals.icu kann von seinem Tag aus trotzdem allein in Veloq geändert werden, wie der nächste Abschnitt sagt.

**{{label weekPlan.pickDay}}** und **{{label weekPlan.copyTitle}}** öffnen ein Blatt mit einer Woche zum Durchblättern und ihren Tagen. Das Blatt sagt, was auf dem Tag landet, und wie viele Kopien neu sind und wie viele schon einem Eintrag dort entsprechen, bevor du bestätigst. Ein Verschieben oder Kopieren, das eine Woche überfüllen würde, wird ganz abgelehnt.

## Trainings von intervals.icu

Ein Training, das dein Coach oder ein Trainingsplan auf intervals.icu gelegt hat, gehört intervals.icu, darum ändert Veloq es dort nicht. Öffne seinen Tag, und du kannst es trotzdem an die Woche anpassen, die du tatsächlich hast, allein in Veloq:

- **{{label weekPlan.standInMove}}** legt es auf einen anderen Tag. Aus den Intervallen vom Donnerstag können die vom Samstag werden.
- **{{label weekPlan.standInChange}}** ändert seinen Namen, seine Zeit, seine Startzeit oder seine Beschreibung.
- **{{label weekPlan.standInHide}}** nimmt es aus der Woche.

Unter dem Training sagt eine Zeile, was geschehen ist, etwa „Changed in Veloq. intervals.icu still has Tuesday.“ **{{label weekPlan.standInOriginal}}** nimmt deine Änderung zurück und zeigt das Training so, wie intervals.icu es hat. Jede dieser Aktionen hat ihr eigenes Rückgängig, und ein verborgenes Training kommt damit zurück.

Ein geändertes Training zählt in den Zahlen der Woche einmal, an dem Tag, auf den du es gelegt hast. Ein verborgenes zählt in keiner. Deine Änderung bleibt in Veloq und in seinem Backup. Solange dein Plan nicht mit intervals.icu abgeglichen wird, wird sie nie dorthin gesendet. Die Beschreibung, die du siehst, ist die des Coachs mit deiner Änderung darüber, nie eine gekürzte Kopie.

### Wenn dein Plan abgeglichen wird

Ist **{{label planExchange.switch}}** auf der Seite Trainingsplan an, lauten die Schaltflächen **{{label weekPlan.exchangeMove}}** und **{{label weekPlan.exchangeChange}}**, und die Änderung geht an intervals.icu und wird auch gleich hier gezeigt. Verbergen bleibt in Veloq.

Bei eingeschaltetem Schalter bietet der Tag eines empfangenen Trainings auch **{{label planExchange.deleteAction}}**. Es fragt vorher nach, unter **{{label planExchange.deleteTitle}}**, denn intervals.icu kann ein gelöschtes Training nicht zurückholen, und jemand anderes sieht es dort vielleicht gerade. **{{label planExchange.deleteConfirm}}** verbirgt das Training hier sofort und zeigt für einige Sekunden ein Rückgängig. Machst du es in dieser Zeit rückgängig, wird nichts gesendet. Ist die Zeit um, löscht Veloq das Training auf intervals.icu, und es bleibt hier für immer verborgen. **{{label common.cancel}}** schreibt nichts.

Lehnt intervals.icu ab, bleibt das Training in deinem Kalender, erscheint hier wieder, und das Benachrichtigungsfeld sagt es. Ein Training, das dort schon weg war, ist einfach weg.

Eine noch offene Löschung wird nicht in einem Backup gesichert.

Veloq liest das Ereignis kurz vor dem Senden noch einmal und sendet nur die Felder, die du geändert hast. Ein Verschieben sendet den neuen Start und das neue Ende zusammen, um dieselbe Zahl von Tagen. Ein Umbenennen sendet den Namen. Tags, Farbe, Anhänge und der Rest der Beschreibung des Coachs bleiben, wie sie sind. Sobald intervals.icu mit deiner Änderung antwortet, zeigt das Training sich so, wie intervals.icu es hat.

Hat jemand dasselbe Feld seither auf intervals.icu geändert, wird nichts gesendet. Die Zeile unter dem Training sagt, dass es auf beiden Seiten geändert wurde, und du wählst **{{label planExchange.useTheirs}}** oder **{{label planExchange.keepMine}}**. Bei einem Training, das jemand anderes angelegt hat, wird vor einer Änderung von Name oder Beschreibung dort nachgefragt, denn die Person sieht es auch.

Manches bleibt in Veloq, und die Zeile sagt es:

- Ein Training, das seine Quelle sperrt. Die Schaltflächen behalten ihre Namen mit „nur Veloq“.
- Eine Änderung der Beschreibung, wenn sich die Beschreibung seither auf intervals.icu geändert hat. Deine anderen Änderungen gehen trotzdem.
- Ersetzte Schritte, denn auf intervals.icu liegen die Schritte in der Beschreibung.
- Eine Änderung, die intervals.icu ablehnt. Sie wird erst wieder versucht, wenn du darum bittest.

Eine Änderung, die du bei ausgeschaltetem Abgleich gemacht hast, oder eine, die mit einer Wiederherstellung zurückkam, wird nicht von selbst gesendet. Ihr Tag bietet **{{label planExchange.sendChange}}**.

Ändert intervals.icu das Training danach, sagt die Zeile darunter es. Eine Aufzeichnung, die von einem geänderten Training gestartet wurde, ist nicht mit dem Ereignis auf intervals.icu verknüpft, denn was du getan hast, ist nicht mehr das, was es geplant hatte.

Markierungen für Krankheit und Verletzung werden gezeigt, wie sie empfangen wurden, und können nicht geändert oder verborgen werden.

## Wenn dein Eintrag und ein empfangener dieselbe Einheit sind

Du hast selbst ein Training geplant, und dein Coach hat dasselbe Training auf intervals.icu gelegt. Öffne den Tag deines eigenen Eintrags, und **{{label weekPlan.sameAsPick}}** listet die empfangenen Einheiten der Woche. Wähle eine, und beide werden als eine gezeichnet: dein Eintrag, mit der Zeile „Gleich wie die Einheit und ihr Name auf intervals.icu“ darunter, der die Aktivität nimmt, die einen von beiden beantwortet hat. Nichts wird an intervals.icu gesendet, und kein Text wandert.

**{{label weekPlan.notTheSame}}** nimmt das Wort zurück, und beide Einträge werden wieder einzeln gezeichnet. Jeder hat sein eigenes Rückgängig. Das Wort bleibt in Veloq und in seinem Backup. Markierungen für Krankheit und Verletzung werden nie angeboten.

## Eine Einheit wiederholen

Unter **{{label weekPlan.more}}** im Eintragsblatt macht **{{label weekPlan.repeats}}** aus einer Einheit eine Serie. Wähle **{{label weekPlan.repeatEveryWeek}}** oder **{{label weekPlan.repeatEverySecond}}**, hake weitere Wochentage an und stelle die Zahl der Wochen ein. Das Blatt nennt, wie viele Einträge es hinzufügt und das Datum des letzten, und eine Wiederholung, die eine Woche überfüllen würde, wird ganz abgelehnt.

Jeder Eintrag einer Serie ist ein eigener, mit seinem eigenen Training, also ändert ein Eintrag nie die übrigen, solange du es nicht willst. Bei einem Serieneintrag ist **{{label weekPlan.scopeOne}}** die Vorgabe für ein Ändern, Verschieben und Entfernen. **{{label weekPlan.scopeLater}}** erfasst den Eintrag und jeden späteren und sagt zuerst, wie viele sich ändern. Frühere Einträge bleiben, wie sie waren.

## Eine Woche kopieren

**{{label weekPlan.copy}}** nimmt die Zeilen einer früheren Woche, was du darin tatsächlich getan hast, oder die Einheiten und datierten Notizen, die intervals.icu dafür geplant hat, und fügt sie der Woche auf dem Bildschirm hinzu. Blättere oben im Blatt zu einer anderen Woche, um sie stattdessen dieser hinzuzufügen. Das kopiert die Einheiten und datierten Notizen der ganzen Quellwoche. Eine geplante Einheit wird so kopiert, wie du sie hier siehst, auch geändert oder verborgen in Veloq, mit Sportart, Name, Zeit, Distanz und Tag. Ihre Schritte werden nicht kopiert. Ohne intervals.icu-Konto wird die Wahl nicht angeboten.

## Eine Woche verschieben

**{{label weekPlan.moveWeekTitle}}** im Menü oben verschiebt alles, was du in der Woche auf dem Bildschirm geschrieben hast, in die Woche, zu der du blätterst, aber nicht die Einträge, die eine Aktivität schon beantwortet hat.

## Den Plan mit intervals.icu abgleichen

Mit einem intervals.icu-Konto hat die Seite **{{label planReminder.pageTitle}}** in den Einstellungen eine Gruppe **{{label planExchange.group}}** mit einem Schalter, **{{label planExchange.switch}}**. Er ist aus, bis du ihn einschaltest, und deine eigenen Einträge bleiben in Veloq, solange er aus ist.

{{walk settings-plan-exchange}}

Beim Einschalten öffnet sich vor dem Senden eine Liste mit der Überschrift **{{label planExchange.listTitle}}**. Sie zählt die Einträge, die gehen werden, und **{{label planExchange.all}}** hakt die kommenden an oder ab. Jeder Eintrag hat sein eigenes Kästchen. Zwei Arten stehen unter je einer Zeile zusammengeklappt, und **{{label planExchange.show}}** öffnet sie, **{{label planExchange.fold}}** schließt sie wieder:

- Vergangene Einträge, die ohne Haken beginnen.
- Einträge, die sich bei ausgeschaltetem Schalter geändert haben, die ohne Haken beginnen.

Hast du vor heute zugeordnete Aktivitäten, sagt eine weitere Zeile, wie viele, und ihr Kästchen entscheidet, ob diese Zuordnungen mitgehen. **{{label planExchange.continue}}** schaltet mit dem Angehakten ein, und **{{label planExchange.notNow}}** lässt ihn aus.

Gesendet werden Tag, Sportart, Worte, Zeit, Distanz, Schritte und Notiz jedes Eintrags. Jeder, der diesen Kalender auf intervals.icu sehen kann, sieht sie. Ziele, Auszeiten und Einträge ohne Tag werden nie gesendet. Eine Einheit, die schon auf intervals.icu liegt, wird nicht doppelt gesendet.

Er braucht zwei Berechtigungen auf intervals.icu, auf einer Seite zusammen angefragt: Kalender schreiben und Aktivitäten schreiben. Ohne Kalender schreiben bleibt der Schalter aus, die Seite sagt es, und nichts wird gesendet. Ohne Aktivitäten schreiben gehen deine Einträge trotzdem, aber Zuordnungen bleiben in Veloq, und **{{label planExchange.allow}}** fragt die Berechtigung erneut an. Ein persönlicher API-Schlüssel hat beide schon.

Unter dem Schalter sagt eine Zeile, wo er steht: wann er zuletzt gesendet hat, wie viele Einträge warten, oder wie viele bei ausgeschaltetem Schalter schon auf intervals.icu liegen. Ausschalten hört mit dem Senden auf und lässt alles auf intervals.icu, wie es ist.

### Jeder Eintrag im Tagesblatt

Öffne einen Tag, und jeder deiner eigenen Einträge hat eine Zeile, die sagt, wo er steht:

- **{{label planExchange.line.onIntervals}}**: gesendet und auf beiden Seiten gleich.
- **{{label planExchange.line.waiting}}**: noch nicht gesendet.
- **{{label planExchange.line.changedHere}}**: seit dem Senden in Veloq geändert. **{{label planExchange.sendChange}}** sendet ihn.
- **{{label planExchange.line.changedOnBothBare}}**: auf beiden Seiten geändert, mit der Fassung der anderen Seite. **{{label planExchange.useTheirs}}** nimmt die Fassung von intervals.icu, und **{{label planExchange.keepMine}}** behält deine und sendet sie.
- **{{label planExchange.line.removedThere}}**: von intervals.icu genommen. Der Eintrag bleibt in Veloq, und **{{label planExchange.sendAgain}}** legt ihn dort wieder hin.
- **{{label planExchange.line.refusedBare}}**: intervals.icu hat ihn abgelehnt, mit seinem Grund, wenn es einen nannte. **{{label planExchange.sendChange}}** versucht es erneut.
- **{{label planExchange.line.stays}}**: nicht gesendet, weil er nicht angehakt war, mit dem Grund, wenn es einen gibt: ein vergangener Eintrag, ein Eintrag ohne Tag, ein Ziel, eine Auszeit, die noch läuft, oder einer, der nur in Veloq liegt.

Nichts wird auf Verdacht gesendet. Ein Eintrag geht erst, nachdem du den Schalter eingeschaltet und ihn angehakt hast, oder wenn du ihn danach angelegt hast.

## Die Woche umordnen

**{{label plan.arrange.menu}}** im Menü oben macht aus jedem deiner eigenen Einträge eine Zeile, die du verschieben kannst. Ziehe seinen Griff auf einen anderen Tag und halte ihn dabei nah am oberen oder unteren Rand des Bildschirms, um dorthin zu scrollen, oder tippe auf die Pfeile nach oben und unten, um ihn einen Tag weit zu bewegen. Bei sehr großer Schrift entfällt der Griff, und die Pfeile bleiben. Einträge aus dem Kalender einer Quelle bewegen sich hier nicht.

**{{label plan.arrange.title}}** tritt an die Stelle der Leiste. Nichts wird geschrieben bis **{{label common.done}}**, das die ganze Woche als eine Änderung mit einem Rückgängig sendet. **{{label common.cancel}}** und Zurück verlassen den Modus und fragen vorher nach, wenn du etwas verschoben hast. Hat sich ein Eintrag geändert oder ist weg, während du umgeordnet hast, bewegt sich nichts, und die Meldung nennt ihn.

## Vergangene Wochen zuordnen

**{{label weekPlan.assignTitle}}** im Menü oben auf dem Bildschirm öffnet jede vergangene Einheit und jedes Rennen, das keine Aktivität beantwortet, vier Wochen auf einmal. **{{label weekPlan.assignLoadMore}}** geht weiter zurück.

Wurde an dem Tag genau eine Aktivität derselben Sportart gemacht und liegt kein anderer offener Eintrag dieser Sportart darauf, nennt die Zeile sie. Jedes Kästchen beginnt leer, und nichts wird zugeordnet, bis du es anhakst und **{{label weekPlan.assignButton}}** drückst. **{{label weekPlan.assignSelectAll}}** hakt die Vorschläge an und lässt den Rest. Eine Zeile mit mehreren Aktivitäten zur Wahl sagt **{{label weekPlan.assignChoose}}** und öffnet die Liste. Ein Eintrag ohne etwas in der Nähe bleibt draußen.

Der ganze Stapel ist eine Änderung mit einem Rückgängig. Wurde ein Eintrag oder eine Aktivität beantwortet, während die Seite offen war, wird nichts zugeordnet, und die Seite sagt, welcher.

## Die Leiste

Am Fuß des Bildschirms, die beim Wechsel der Woche stehen bleibt:

- **{{label weekPlan.previousWeek}}** und **{{label weekPlan.nextWeek}}** gehen eine Woche weiter.
- **{{label weekPlan.thisWeek}}** springt zur aktuellen Woche zurück. Sie ist abgeblendet, wenn du schon dort bist.
- **{{label weekPlan.add}}** beginnt einen neuen Eintrag.

Nach einer Änderung bietet das Menü oben ein Rückgängig dafür, das sie zurücknimmt.

## Gespeicherte Trainings und Pläne

**{{label planLibrary.title}}** im Menü oben bewahrt auf, was du wieder verwenden willst. Es hat zwei Listen.

**{{label planLibrary.workouts}}** enthält jedes gespeicherte Training, Ausdauer und Kraft zusammen, das zuletzt benutzte oben. Tippe auf eins, um seinen Baukasten zu öffnen. Halte es gedrückt, um es umzubenennen, zu duplizieren oder zu löschen. Ein gespeichertes Training zu ändern schreibt nie eine Woche um: Jeder Eintrag hat seine eigene Kopie. Halten kommende Einträge noch das alte, bietet Veloq an, sie zu aktualisieren, und lässt vergangene und beantwortete Einträge in Ruhe.

**{{label planLibrary.addFromFile}}** unter den Trainings liest eine FIT-, ZWO-, MRC- oder ERG-Trainingsdatei und zeigt sie, bevor etwas geschrieben wird: die Schrittleiste, die Zahl der Schritte, die Sportart und alles, was die Datei sagte und ein Training aus Schritten nicht halten kann, etwa Meldungen auf dem Bildschirm. Eine Datei ohne Sportart bittet dich, Laufen, Radfahren oder Schwimmen zu wählen. Ziele in einer ZWO- oder MRC-Datei bleiben ein Prozentwert deiner FTP, und in einer ERG-Datei oder einer FIT-Datei in Watt bleiben sie Watt. **{{label planLibrary.addToDay}}** legt es auf den Tag, den du wählst, und **{{label weekPlan.saveForReuse}}** bewahrt es ohne Tag in deinen gespeicherten Trainings auf. Jedes ist eine Änderung mit eigenem Rückgängig. Eine aufgezeichnete Aktivität wird an **{{label planLibrary.fileOpenImport}}** verwiesen und eine Krafteinheit an den Krafttraining-Import. Eine Datei über 512 KB oder mit mehr Schritten, als ein Training hält, wird mit dem Grund abgelehnt.

**{{label planLibrary.plans}}** enthält deine gespeicherten Pläne. Um einen zu machen, tippe in den Wochen auf **{{label plan.weeks.select}}**, hake die Wochen an und tippe auf **{{label planLibrary.saveAsPlan}}**. Ein Plan nimmt, was das Kopieren einer Woche nimmt: Einheiten und Notizen auf einem Tag. Rennen, Auszeiten, Ziele, die Notiz der Woche, zugeordnete Aktivitäten, Verknüpfungen und Wiederholungen bleiben draußen. Jedes Training kommt ganz hinein, ein Plan bleibt also so, wie du ihn gespeichert hast, was später auch mit dem Training geschieht.

Ein gespeicherter Plan öffnet sich als seine Wochen, „Woche 2 von 8“, ohne Daten. Bearbeite einen Eintrag mit demselben Blatt wie jeden anderen Eintrag. Das ändert nur den Plan, nie deinen Kalender.

**{{label planLibrary.beginPlan}}** fragt nur eins: an einem Montag beginnen oder an einem Rennen enden, das schon in deinem Plan steht, sodass ein Aufbau von acht Wochen für einen Halbmarathon in der Rennwoche endet. Es listet jede Woche, die es füllt, was es hinzufügt und was schon da ist. Es fügt nur hinzu. Ein Eintrag, der einem schon in der Woche gleicht, bleibt draußen, und würde eine Woche zu voll, wird nichts geschrieben und die Woche genannt. Der ganze Plan geht mit einem Rückgängig wieder ab.

Einen gespeicherten Plan zu löschen lässt die schon daraus hinzugefügten Einträge. Veloq liefert keine eigenen Pläne mit.
