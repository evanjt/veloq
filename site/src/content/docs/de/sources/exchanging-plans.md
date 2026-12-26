---
title: Pläne mit intervals.icu austauschen
description: Was Veloq aus deinem intervals.icu-Kalender empfängt, was du dort ändern kannst, was gesendet wird, was in Veloq bleibt und was verloren geht.
sidebar:
  order: 3
translatedFrom: 3e54ac73ef3ece8f09cdcee047d1671f99b2c592
claims:
  - says: The calendar is read whole, every kind of event, and an event that has gone from intervals.icu stops being drawn ahead and keeps its body.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/calendar.rs#CALENDAR_DAYS_ON
  - says: Each event kind has one place in Veloq, and the kinds with no editing stay as received.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/calendar.rs
  - says: A received event can be moved, changed or hidden in Veloq only, and the original is kept.
    proof: src/features/plan/lib/standIn.ts#standInChangeCommand
  - says: Nothing is sent to intervals.icu until Keep my plan in step is turned on, and a personal API key holds the permissions already.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: A send writes the category, the days and start time, the sport, the name, the description with its steps, the time and the distance, and the week flag for a week's note.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/connector.rs#CARRIED
  - says: A send names each of the athlete's own entries by an id of its own, so one entry is never made twice.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links.rs#external_id_of
  - says: An edit made with the switch on sends only the fields that changed, and the rest of the event is left alone.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/connector.rs
  - says: Sign-in asks for read permission on activities, wellness, the calendar and settings, and calendar writing and activity writing are asked together, on the switch's own tap.
    proof: src/features/auth/constants.ts
  - says: With the calendar refused the switch stays off, and with activity writing refused entries still go while pairings stay in Veloq.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: A pairing is sent only when its entry is on intervals.icu and its activity is there.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: Both sides can change an entry, different fields are merged, and when both changed the same field the other side's words are held until you answer.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: A change made only in Veloq, or an entry that is past, paired or locked there, is never overwritten by a pass.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: Deleting a received event on intervals.icu asks first, says it cannot be put back there, and waits out the Undo before it is sent.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#UNDO_SECONDS
  - says: More than the brake of events found gone from intervals.icu in one pass are not applied, and one item in the notification panel asks.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#BRAKE
  - says: A day takes at most the day limit of entries, and entries past it are refused with the reason.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#DAY_LIMIT
  - says: An event gone from intervals.icu that Veloq holds shows No longer on intervals.icu, and its entry stays.
    proof: src/i18n/locales/en-GB.json#goneUndated
  - says: Turning the switch off leaves what was sent there, or removes the events Veloq made, by id alone, and keeps every entry in Veloq.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links/switch.rs#turn_off_and_remove
  - says: The switch names the account it sends to, so a restore, a new library or another account starts with it off and nothing sent.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/setting_class.rs
  - says: A link a backup carries comes back unconfirmed and unasked, so the first pass after a restore changes no event on intervals.icu.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links.rs#place
  - says: A pairing you remove in Veloq stays removed in Veloq and is not undone on intervals.icu until the value that unpairs is measured.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: A recording started from a received workout carries that workout's number with its upload whatever the switch says.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/endpoints.rs
---

Ein intervals.icu-Konto hat einen Kalender. Veloq liest ihn ganz, behält ihn auf dem Telefon und zeigt ihn neben deinem eigenen Plan. Deine eigenen Einträge an diesen Kalender zu senden ist ein eigener Schritt. Er ist aus, und bis du ihn einschaltest, verlässt nichts das Telefon in Richtung Kalender.

## Was empfangen wird

Jeder Termin im Kalender wird empfangen, von jeder Art, und alles wird behalten. Eine normale Synchronisierung liest {{fact sync.calendarDaysBack}} Tage zurück und {{fact sync.calendarDaysOn}} Tage voraus vollständig. Einmal am Tag liest sie außerdem einen Index des ganzen Kalenders, sodass ein Termin in jedem Jahr erfasst ist. Ein Termin, den es auf intervals.icu nicht mehr gibt, wird nicht mehr nach vorn gezeichnet, und Veloq behält seinen Inhalt. An einem vergangenen Tag mit einer Aktivität wird er weiter gezeichnet und mit **{{label activity.places.status.goneUndated}}** markiert.

Das Empfangen ist mit eingeschaltetem und ausgeschaltetem Schalter gleich, und es schreibt nichts nach intervals.icu.

## Was aus jeder Art wird

| Auf intervals.icu | In Veloq | Hier änderbar | Aus Veloq gesendet |
|---|---|---|---|
| Training | Einheit | Ja | Ja |
| Rennen A, B oder C | Rennen, mit seinem Buchstaben | Ja, der Buchstabe auch | Ja |
| Notiz | Notiz an ihren Tagen oder die Notiz der Woche | Worte und Tage | Ja |
| Urlaub | Auszeit über ihre Tage | Worte und Tage | Ja |
| Krank, verletzt | Als krank oder verletzt markiert, gesperrt | Nein | Nie |
| Ziel | Neben geplant und erledigt | Nein | Nie |
| Saisonbeginn, Plan | Markierung und der Name des Plans an seinen Wochen | Nein | Nie |
| Fitness- und Schwelleneinstellungen | Eine Zeile am Tag | Nein | Nie |
| Jede andere Art | Ihr Name und ihre Tage | Nein | Nie |

Eine Art mit „Nie“ wird so behalten, wie sie empfangen wurde, und ein Senden verändert sie nicht. Was Veloq nicht kennt, wird behalten und nicht gezeigt.

## Was du an einem empfangenen Termin ändern kannst

An einem empfangenen Termin ändern **{{label weekPlan.standInMove}}**, **{{label weekPlan.standInChange}}** und **{{label weekPlan.standInHide}}** allein Veloq. Das Original bleibt erhalten, und **{{label weekPlan.standInOriginal}}** stellt es wieder her. Diese Entscheidungen liegen auf dem Telefon und sind in deinen Backups enthalten.

Bei eingeschaltetem Schalter kann eine Änderung an einem empfangenen Termin auch an intervals.icu gehen. Gesendet werden nur die Felder, die du geändert hast, und nur dort, wo intervals.icu die Änderung erlaubt:

| Termin | Verschieben | Name | Worte, Schritte, Zeit | Löschen |
|---|---|---|---|---|
| Von Veloq erstellt | Ja | Ja | Ja | Ja |
| Dein eigener, auf intervals.icu erstellt | Ja | Ja | Ja | Mit Rückfrage |
| Von jemand anderem erstellt, nicht gesperrt | Ja | Mit Rückfrage | Mit Rückfrage | Mit Rückfrage |
| Dort gesperrt | Nein | Nein | Nein | Nein |
| Ziele, Saison, Plan, Einstellungen, krank oder verletzt | Nein | Nein | Nein | Nein |

Wo ein Senden nicht erlaubt ist, bleibt die Änderung in Veloq, und das Tagesblatt sagt, warum, zum Beispiel **{{label planExchange.line.locked}}**.

Einen empfangenen Termin auf intervals.icu zu löschen fragt vorher nach und sagt, dass er dort nicht wiederhergestellt werden kann. Das Löschen wird {{fact plan.exchangeUndoSeconds}} Sekunden nach dem Tippen gesendet, bis dahin ist Rückgängig offen. Wird Rückgängig nach dem Senden benutzt, kehrt der Eintrag nach Veloq zurück und geht als neuer Termin erneut an intervals.icu.

## Was in Veloq bleibt

- Ein Eintrag, den du nur in Veloq markierst.
- Ein Ziel und eine Auszeit, die noch kein Ende hat.
- Ein Eintrag an keinem Tag.
- Ein vergangener Eintrag, der beim Einschalten des Schalters nicht angehakt war.
- Alles, was du in Veloq geändert hast, während der Schalter aus war, bis du es abhakst oder aus seinem Tagesblatt sendest.
- Eine Änderung an einem empfangenen Termin oder eine Zuordnung, die intervals.icu nicht annimmt.

## Einschalten

Der Schalter heißt **{{label planExchange.switch}}**, steht in der Gruppe **{{label planExchange.group}}** auf **{{label planReminder.pageTitle}}** und erscheint nur mit einem intervals.icu-Konto.

{{walk settings-plan-exchange}}

Beim Einschalten öffnet sich eine Liste mit der Überschrift **{{label planExchange.listTitle}}**. Sie enthält jeden Eintrag, zu dem es noch keinen Termin auf intervals.icu gibt, jeweils mit einem Kästchen. Vergangene Einträge, Einträge, die bei ausgeschaltetem Schalter geändert wurden, und Zuordnungen von vor heute sind unter je einer Zeile eingeklappt und nicht angehakt. Ein Eintrag, der schon auf intervals.icu ist, etwa nach einer Wiederherstellung, wird mit seinem Termin verbunden und verglichen und in einer Zeile mitgezählt.

Für jeden Eintrag werden Tag, Sportart, Worte, Zeit, Distanz, Schritte und Notiz gesendet. Jeder, der diesen Kalender auf intervals.icu sehen kann, sieht sie. An einen Tag gehen höchstens {{fact plan.exchangeDayLimit}} Einträge. Die darüber werden abgelehnt, mit dem Grund am Eintrag.

### Die zwei Berechtigungen

**{{label planExchange.continue}}** öffnet auf intervals.icu eine Seite, die zwei Berechtigungen zusammen erfragt.

| Berechtigung | Wofür sie ist | Bei Ablehnung |
|---|---|---|
| Kalender schreiben | Deine Einträge und Änderungen senden | Der Schalter bleibt aus, mit einer Zeile, die sagt, warum. Es wird nichts gesendet |
| Aktivitäten schreiben | Zuordnungen senden, also welche Aktivität welchen Eintrag beantwortet hat | Einträge gehen weiter. Zuordnungen bleiben in Veloq, und **{{label planExchange.allow}}** fragt erneut |

Die Anmeldung fragt nur nach Lesezugriff. Ein persönlicher API-Schlüssel hat beide Berechtigungen schon und zeigt keine Seite. Eine Anmeldung bittet nie um weniger, als das Telefon schon hat.

## Zuordnungen

Eine Zuordnung ist deine eigene Aussage, dass eine Aktivität einen Eintrag beantwortet hat. Sie wird nur gesendet, wenn der Eintrag auf intervals.icu ist und die Aktivität dort auch. Eine Zuordnung von vor dem Schalter oder eine wiederhergestellte wird nur gesendet, wenn du sie in der Liste angehakt hast. Eine, die intervals.icu schon anders gesetzt hat, wird nie ersetzt. Eine Zuordnung, die du in Veloq entfernst, wird auf intervals.icu nicht entfernt und bleibt in Veloq entfernt.

## Wenn beide Seiten ändern

- Verschiedene Felder werden zusammengeführt. Eine Änderung auf intervals.icu an einem Feld, das du nicht angefasst hast, wird übernommen, und deine geänderten Felder werden gesendet.
- Ein vergangener, zugeordneter oder gesperrter Eintrag wird von einem Durchlauf nie geändert. Sein Tagesblatt sagt, dass er sich auf intervals.icu geändert hat, und bietet **{{label planExchange.useTheirs}}** an.
- Haben beide Seiten dasselbe Feld geändert, sendet Veloq deins und hält ihres zurück. Das Tagesblatt zeigt beide, und **{{label planExchange.useTheirs}}** oder **{{label planExchange.keepMine}}** antwortet.
- Worte, die sich nicht Byte für Byte wieder in eine Notiz und Schritte zerlegen lassen, werden nie neu gebaut. Sie werden ganz gehalten.
- Wo intervals.icu ein Feld selbst berechnet, etwa eine Zeit aus Schritten mit Zeitvorgabe, sendet Veloq das Feld nicht und holt es nicht zurück.

## Wenn ein Termin auf intervals.icu fehlt

Ein Eintrag, dessen Termin dort gelöscht wurde, behält seinen Platz in Veloq und zeigt **{{label planExchange.line.removedThere}}**. Er wird nicht erneut gesendet, außer du wählst **{{label planExchange.sendAgain}}**. Werden in einem Durchlauf mehr als {{fact plan.exchangeBrake}} Termine als gelöscht gefunden, hält das den Durchlauf für sie an. Nichts wird angewendet, und ein Eintrag im Benachrichtigungsfeld fragt nach. Ein Löschen, das du selbst gemacht hast, wird getrennt gezählt und nie angehalten.

## Ausschalten

Das Ausschalten des Schalters stoppt jedes Senden. Veloq fragt, was mit dem Gesendeten geschehen soll:

- **Dort lassen.** Die Termine bleiben auf intervals.icu. Jede Verknüpfung ruht, sodass beim erneuten Einschalten verbunden und verglichen wird und nichts doppelt gesendet wird.
- **Die von Veloq hinzugefügten entfernen.** Veloq löscht diese Termine allein über ihre Kennung und nichts sonst und schaltet dann aus. Anderswo erstellte Termine werden nie angefasst. Die Statuszeile zählt herunter, was noch zu entfernen ist. Jeder Eintrag bleibt in beiden Fällen in Veloq.

## Nach einer Wiederherstellung

Nach einer Wiederherstellung, bei einer neuen Bibliothek und unter einem anderen Konto ist der Schalter aus. Er nennt das Konto, an das er sendet, und ein Backup ist kein Konto. Die Verknüpfungen kommen unbestätigt und ungefragt zurück, deshalb sendet der erste Durchlauf nach einer Wiederherstellung nichts und ändert keinen Termin. Schalte den Schalter wieder ein, um zu wählen, was gesendet wird.

## Was verloren geht

| Eintrag | Auf intervals.icu |
|---|---|
| Schritte mit einem Herzfrequenzziel in Schlägen pro Minute | Ein Prozentwert der Schwellenherzfrequenz, wo einer gespeichert ist, sonst geht der Schritt ohne sein Ziel |
| Ein Ziel in Einheiten, die intervals.icu nicht liest | Der Schritt geht ohne es |
| Ein Schritt, der auf einen Tastendruck wartet | Worte |
| Ein Krafttraining | Seine Sätze als Worte. In Veloq bleiben es Sätze |
| Die Zielzeit eines Rennens | Eine Zeile in der Beschreibung |
| Eine Zeit neben Schritten mit Zeitvorgabe oder eine Distanz neben Schritten mit Zeitvorgabe | Nicht gesendet. intervals.icu berechnet sie aus den Schritten |
| Eine Notizzeile, die sich als Schritt liest | Mit Aufzählungspunkt gesendet, damit sie Worte bleibt |

In Veloq geht nichts verloren. Der Eintrag behält jedes Feld, und sein Tagesblatt nennt, was nicht hinüberkam.

## Das Eine, das bei ausgeschaltetem Schalter gesendet wird

Eine Aufzeichnung, die aus einem empfangenen Training gestartet wurde, sendet die Nummer dieses Trainings mit ihrem Upload, damit intervals.icu die beiden zuordnen kann. Das ist der einzige Schreibzugriff, er braucht keine neue Berechtigung, und er war in 0.4.1 derselbe.

Die [Datenschutzerklärung](/privacy/) sagt dasselbe darüber, was das Telefon verlässt. Zu den Einträgen selbst siehe [den Planbildschirm](../../fitness/the-plan-screen/).
