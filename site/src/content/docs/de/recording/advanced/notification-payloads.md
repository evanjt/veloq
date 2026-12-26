---
title: Benachrichtigungen und was sie senden
description: Welche Benachrichtigungen Veloq senden kann, welche Bibliotheken sie bekommen können, wie der Satz einer Benachrichtigung gewählt wird und was das Telefon verlässt, um eine zu erzeugen.
sidebar:
  order: 4
translatedFrom: b0585f916a2ec30018ccb43de0de7a857e8ac7cd
claims:
  - says: A library that is signed in to intervals.icu with OAuth gets pushes from a server, and a Garmin library has local alerts only, when the phone itself pulls an activity.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/capabilities.rs
  - says: A library signed in by a personal API key, a files-only library and the demo have no activity notifications.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/capabilities.rs
  - says: An activity the phone pulls itself is announced only when it started recently.
    proof: modules/veloqrs/rust/veloqrs/src/push/pulled.rs#ANNOUNCE_WITHIN
  - says: Each activity alerts once, and a later finding replaces the entry only while it is still in the tray, without a sound.
    proof: modules/veloqrs/rust/veloqrs/src/push/runs.rs#posts_again
  - says: The sentence is built on the phone, and the first of the achievements that holds is used.
    proof: modules/veloqrs/rust/veloqrs/src/notifications.rs#pick_highlight
  - says: A slower or faster finding against usual compares the activity's own time with its usual on that route or section and claims nothing inside a dead band.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#gap_to_usual
  - says: The usual counts only efforts within a number of days before the activity, and with fewer than three of them there is no finding.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#TREND_REACH_DAYS
  - says: A section counts as found by an activity only when it was cut within a window after the activity arrived.
    proof: modules/veloqrs/rust/veloqrs/src/notifications/pooled.rs#NEW_SECTION_WINDOW_SECS
  - says: The body is cut to a number of characters, and a place name to a smaller number.
    proof: modules/veloqrs/rust/veloqrs/src/notifications.rs#NOTIFICATION_BODY_MAX
  - says: A strength session says which muscles it worked, whatever the two switches say.
    proof: modules/veloqrs/rust/veloqrs/src/notifications.rs
  - says: A fitness step counts only when FTP rises by at least a number of watts over a trailing window, on the first activity of the day it first holds.
    proof: modules/veloqrs/rust/veloqrs/src/notifications/pooled.rs#MIN_FTP_STEP_WATTS
  - says: A second alert for one activity is posted only when it says something new.
    proof: modules/veloqrs/rust/veloqrs/src/push/runs.rs#posts_again
  - says: The server keeps the athlete id, platform and push token for a limited time, and at most a number of devices for each athlete.
    proof: oauth-proxy/src/devices.ts#DEVICE_TOKEN_TTL_SECONDS
  - says: The push carries the event type, the athlete id and the activity id, and nothing else.
    proof: oauth-proxy/src/pushMessages.ts#pushDataFor
  - says: For a phone that registered a push key, the server seals those fields under it, and the phone opens them.
    proof: modules/veloqrs/rust/veloqrs/src/push/sealed.rs#open_sealed
  - says: Once the phone has opened a sealed push, it refuses a plain activity push until it next registers.
    proof: modules/veloqrs/rust/veloqrs/src/push/sealed.rs#read_push
  - says: The phone makes the push key and keeps it in its own secure storage.
    proof: src/shared/app/pushKey.ts#ensurePushKey
  - says: The server remembers an event it has handled, so a repeat is not pushed twice.
    proof: oauth-proxy/src/webhook.ts
  - says: Fitness, wellness, achievement and settings events sync quietly and show nothing.
    proof: oauth-proxy/src/webhook.ts
  - says: On an iPhone a notification extension rewrites the plain push into the sentence.
    proof: push/ios/VeloqPushExtension/NotificationService.swift
  - says: On an iPhone signed out of Veloq the plain line stands and a tap opens the app, not the activity.
    proof: push/ios/VeloqPushExtension/NotificationService.swift#fallback
---

Eine Veloq-Benachrichtigung wird auf dem Telefon aus deiner eigenen Bibliothek gebaut, und der Server, der sie zustellt, sieht nie, was darin steht. Diese Seite listet die Arten auf, wer sie bekommen kann, wie ein Satz gewählt wird und was übertragen wird.

## Die Arten

| Art                              | Wann                              | Braucht den Veloq-Schalter  | Server beteiligt                               |
| -------------------------------- | --------------------------------- | --------------------------- | ---------------------------------------------- |
| Neue Aktivität                   | Eine Aktivität kommt an           | Ja                          | Mit intervals.icu-OAuth ja. Mit Garmin nein    |
| Aufzeichnung läuft               | Du zeichnest auf                  | Nur die Berechtigung des Telefons | Nein                                     |
| Aufzeichnung unterbrochen        | Android hat die App mitten in der Fahrt geschlossen | Nur die Berechtigung des Telefons | Nein                       |
| Pause vorbei                     | Eine Pause in einer Krafteinheit endet | Nur die Berechtigung des Telefons | Nein                                |
| Ein verknüpfter Browser bittet um Verbindung | Ein gekoppelter Browser weckt das Telefon | Sein eigener Ablauf | Ja, mit einer undurchsichtigen ID    |

## Welche Bibliotheken Aktivitätsbenachrichtigungen bekommen können

- **intervals.icu per OAuth.** Der Server sagt dem Telefon Bescheid, das Telefon kann also informiert werden, während Veloq geschlossen ist.
- **Garmin-Verbindung.** Nur lokal: Es verlässt kein Token das Telefon. Das Telefon kündigt eine Aktivität an, wenn es die Aktivität selbst abruft, was es tut, solange die App offen ist. Bei geschlossener App fragt es nicht ab. Eine Aktivität zählt nur, wenn sie in den letzten {{fact recording.pulledRideHours}} Stunden begonnen hat, denn der erste Abruf reicht Monate zurück, und diese Aktivitäten sind Geschichte, keine Neuigkeit.
- **intervals.icu per persönlichem API-Schlüssel.** Keine. Die App sagt: „{{label notifications.settings.requiresOAuth}}“
- **Nur Dateien.** Keine. „{{label notifications.settings.requiresRideSource}}“
- **Apple Health, Health Connect.** Für sich allein keine. Neben einer Quelle, die benachrichtigen kann, wird auch ein Health-Workout der letzten {{fact recording.pulledRideHours}} Stunden angekündigt, wenn ein Start oder eine Rückkehr in die App es liest.
- **Demo.** Keine.

## Einschalten

Öffne **{{label navigation.settings}}**, dann **{{label notifications.settings.title}}** und wähle **{{label notifications.settings.enable}}**. Bei einer Quelle, die Pushes sendet, kommt zuerst der Datenschutzhinweis, den du mit **{{label notifications.privacy.accept}}** annimmst, dann fragt das Telefon nach seiner eigenen Berechtigung. Fünf weitere Schalter, **{{label notifications.settings.sectionPr}}**, **{{label notifications.settings.fasterThanUsual}}**, **{{label notifications.settings.fitnessMilestone}}**, **{{label notifications.settings.slowerThanUsual}}** und **{{label notifications.settings.strengthSession}}**, sind standardmäßig an.

## Wie der Satz gewählt wird

Veloq geht für die Aktivität diese Liste von oben nach unten durch und nimmt die erste Zeile, die zutrifft. Ein Wort in doppelten Klammern steht für einen Namen oder eine Zeit, die Veloq einsetzt.

1. Ein Rekord auf einer benannten Route: „{{label notifications.activityBody.routePr}}“, mit dem Vorsprung, wenn er bekannt ist.
2. Ein Rekord auf einem Abschnitt: „{{label notifications.activityBody.sectionPr}}“.
3. Rekorde auf mehreren Abschnitten: „{{label notifications.activityBody.sectionPrMany}}“.
4. Ein Rekord auf einer Route ohne Namen: „{{label notifications.activityBody.routePrUnnamed}}“.
5. Ein Fitness-Meilenstein.
6. Schneller als üblich auf einer benannten Route: „{{label notifications.activityBody.fasterOnRoute}}“.
7. Schneller als üblich auf einigen ihrer Abschnitte: „{{label notifications.activityBody.sectionSummarySlower}}“.
8. Langsamer als üblich auf einer benannten Route, dann auf einem benannten Abschnitt: „{{label notifications.activityBody.slowerOnRoute}}“, „{{label notifications.activityBody.slowerOnSection}}“.
9. Ein Abschnitt, den die Aktivität gefunden hat: „{{label notifications.activityBody.newSection}}“.
10. Sonst das schlichte „{{label notifications.activityRecorded.title}}“ über dem Namen der Aktivität.

Die Zeilen 1 bis 4 brauchen **{{label notifications.settings.sectionPr}}** an, Zeile 6 und die Zählung „schneller“ in Zeile 7 brauchen **{{label notifications.settings.fasterThanUsual}}** an, Zeile 8 und die Zählung „langsamer“ in Zeile 7 brauchen **{{label notifications.settings.slowerThanUsual}}** an, und Zeile 9 braucht **{{label notifications.settings.newSection}}** an. Eine Zeile, deren Schalter aus ist, wird für die nächste übersprungen. Die Muskelzeile einer Krafteinheit braucht **{{label notifications.settings.strengthSession}}** an. „Üblich“ auf einer Route oder einem Abschnitt ist der Median der drei Leistungen unmittelbar vor der Aktivität in ihrer Richtung, wobei keine gezählt wird, die mehr als {{fact routes.trendReachDays}} Tage älter ist als die Aktivität, und die eigene Zeit der Aktivität wird damit verglichen. Gibt es weniger als drei solche Leistungen, gibt es kein „üblich“ und keine Zeile dazu: Eine Abweichung innerhalb von {{fact recording.notificationUsualDeadbandPercent}} % des Üblichen oder unter einer Sekunde behauptet nichts. Zeile 7 braucht mindestens einen schnelleren Abschnitt von zwei oder mehr, damit nie „0 von 7“ geschrieben wird. Wenn Platz ist, folgt dieselbe Zählung jeder anderen Zeile, wie in „{{label notifications.activityBody.sectionPr}} · {{label notifications.activityBody.sectionSummary}}“. Ein Abschnitt zählt als von der Aktivität gefunden, wenn die Engine ihn innerhalb von {{fact recording.newSectionMinutes}} Minuten nach Ankunft der Aktivität geschnitten hat und jede andere Aktivität darüber mindestens so lange vorher angekommen war. Die Titel sind **{{label notifications.activityPr.title}}**, **{{label notifications.activityFaster.title}}** und **{{label notifications.activityRecorded.title}}**. Der Text wird auf {{fact recording.notificationBodyMax}} Zeichen gekürzt, denn das ist etwa, was ein Android-Sperrbildschirm zeigt, bevor er die Zeile zusammenklappt, und ein Routen- oder Abschnittsname darin auf {{fact recording.notificationPlaceMax}}, oder weniger, wenn der Text sonst überliefe. Ist der Routenabgleich aus, gibt es keine Routen- oder Abschnittszeilen.

Eine Krafteinheit sagt **{{label notifications.activityBody.strengthMuscles}}**, was auch immer die beiden Schalter sagen.

### Meilensteine

- **FTP** zählt, wenn sie sich innerhalb der letzten dreißig Tage um mindestens {{fact recording.notificationFtpWatts}} W erhöht hat (der Standard, der sich ändern lässt). Das wird einmal gesagt, bei der ersten Aktivität des Tages, an dem der Anstieg zum ersten Mal gilt, damit die zweite Aktivität eines Tages es nicht wiederholt.
- **Lauf- und Schwimmtempo** zählen an dem Tag, dessen Wert den Trend verbessert hat, jenseits des Totbands der Trendtabelle. Auch hier kann nur der erste Lauf oder das erste Schwimmen des Tages es tragen.

### Ein Alarm pro Aktivität

Jede Aktivität alarmiert einmal. Findet Veloq unter Android etwas Neues, etwa einen Rekord, der nach dem schlichten Eintrag gefunden wurde, ändert es den Eintrag, solange er noch in deiner Ablage ist, ohne Ton. Ein identischer Eintrag wird nie zweimal gesendet, ein weggewischter Eintrag kommt also nicht zurück. Auf dem iPhone ist noch nicht geprüft, was ein weggewischter Eintrag tut, wenn etwas Neues auftaucht, deshalb macht diese Seite dazu kein Versprechen.

## Was das Telefon verlässt

{{diagram alert-is-posted}}

Bei einer Bibliothek mit Push gibt das Telefon dem Server ein **Push-Token, seine Plattform, die Athleten-ID und einen Push-Schlüssel**, einen Zufallsschlüssel, den das Telefon einmal erzeugt und in seinem eigenen sicheren Speicher aufbewahrt. Der Server behält sie {{fact recording.deviceTokenDays}} Tage, erneuert sie, sobald die Hälfte dieser Zeit vergangen ist und die App sich öffnet, und hält für eine Athletin oder einen Athleten höchstens {{fact recording.devicesPerAthlete}} Geräte.

Wenn intervals.icu dem Server von einer Aktivität erzählt, schickt der Server dem Telefon den Ereignisnamen, die Athleten-ID und die Aktivitäts-ID, versiegelt unter dem Push-Schlüssel des Telefons zusammen mit dem Sendezeitpunkt, auf einem iPhone außerdem mit Titel und Text der schlichten Zeile. Die Nachricht geht über Expo, dann Apple oder Google, und die sehen, dass eine Nachricht gesendet wurde, ihre Zeit und ihre Größe, aber nicht, für wen sie ist oder um welche Aktivität es geht. Der Server hält den Schlüssel, die IDs sind also vor den Firmen verborgen, die die Nachricht zustellen, nicht aber vor dem Server. Ein Telefon mit einer Version, die keinen Schlüssel geschickt hat, bekommt die Felder unversiegelt. Der Server merkt sich ein Ereignis, das er bearbeitet hat, einige Minuten lang, damit eine Wiederholung nicht zweimal gepusht wird. **Der Satz liegt nie auf dem Server.**

Das Telefon öffnet die versiegelten Felder selbst. Auf eine Nachricht, die sich unter ihrem Schlüssel nicht öffnen lässt, wird nicht reagiert: Android zeigt dafür nichts an, und ein iPhone zeigt die schlichte Zeile des Servers, ohne dass etwas abgerufen wird und ohne Aktivität zum Öffnen. Sobald das Telefon einen versiegelten Push geöffnet hat, wird ein Push, der mit unversiegelten IDs ankommt, genauso behandelt, denn jeder, der das Push-Token und die Athleten-ID hat, könnte einen schicken. Das gilt, bis sich das Telefon das nächste Mal beim Server registriert, damit ein Server, der den Schlüssel verloren hat, das Telefon nicht stumm lässt.

- **iPhone.** Der Server sendet ein schlichtes „Activity Recorded“, und eine Benachrichtigungserweiterung auf dem Telefon öffnet die versiegelten Felder und schreibt es in den Satz um, was auch möglich ist, nachdem du die App beendet hast. Schlägt das Umschreiben fehl, bleibt die schlichte Zeile stehen. Ein Telefon, das neu gestartet und noch nicht entsperrt wurde, kann seinen Push-Schlüssel nicht lesen und zeigt die schlichte Zeile. Auf einem Telefon, das von Veloq abgemeldet ist, wird die schlichte Zeile ohne die Aktivität gesendet, die sie nennt, ein Tipp öffnet also die App und keine Aktivität, die die Bibliothek nicht hat.
- **Android.** Ein stiller Push weckt einen Worker, der den Text baut. Eine Registrierung einer älteren Version ohne Zugangsdaten bekommt stattdessen einen sichtbaren Push. Nach einem Beenden erzwingen liefert Android nichts aus, bis die App wieder geöffnet wird.
- **Fitness-, Wellness-, Erfolgs- und Einstellungsereignisse** synchronisieren still und zeigen nichts.
- **Benachrichtigungen ausschalten** entfernt das Token. Ist der Server nicht erreichbar, sagt die App das, und der Eintrag läuft nach {{fact recording.deviceTokenDays}} Tagen ohnehin ab.

Das Telefon fragt außerdem Expo nach einem Push-Token. Veloq hat die iPhone-Seite noch nicht von Anfang bis Ende geprüft, und ein iPhone zeigt für einen Upload möglicherweise zwei Einträge.
