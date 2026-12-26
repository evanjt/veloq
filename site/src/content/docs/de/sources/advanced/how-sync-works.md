---
title: Wie die Synchronisierung funktioniert
description: Was jede Quelle abholt, wie weit zurück, wie oft sie wieder fragt und was sie stoppt.
sidebar:
  order: 2
translatedFrom: cb6dcabe7bee9e606a2781807bbced5aa6d26ea7
claims:
  - says: The calendar step reads a window around today in full on every sync and an index of the whole calendar once a day.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/calendar.rs#CALENDAR_DAYS_ON
  - says: The intervals.icu sync pulls a window of activities that starts at the default range, and an ask for an older window widens it.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/steps.rs#ACTIVITY_DAYS
  - says: Wellness is asked in requests of one length, back to the oldest stored activity.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/steps.rs#WELLNESS_DAYS
  - says: The five newest activities are made ready first, with their detail, tracks and intervals, so they open with no network.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/windows.rs#ready_newest_activities
  - says: Each sync step is independent, so one failing endpoint does not cost the others their data, and a 401 ends the whole run.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/steps.rs#perform_sync_from
  - says: An offline device sends nothing, and a refusal's cooldown defers the sync until it lifts.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/manager.rs#sync_hold
  - says: A pull to refresh may start a sync that is otherwise waiting out its own spent allowance, but not one waiting out a refusal's cooldown.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/manager.rs#sync_hold
  - says: A body the server answers 404 or 410 for is not asked for again until the app next starts.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/windows.rs#KNOWN_ABSENT_BODIES
  - says: Garmin is asked for the activities since a stored day, looking back over an overlap, and downloads only the originals the device does not already hold.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#OVERLAP_DAYS
  - says: A Garmin backfill walks back a month at a time to the oldest activity and keeps the month it has finished, so a stop resumes at the next one.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#CURSOR
  - says: Every pass asks Garmin for wellness from the trailing week, or from the newest day a pass stored a figure for when that is further back, reaching no more than a year back. A gap left by time away is asked for on the next pass.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#WELLNESS_WATERMARK
  - says: Garmin wellness is also walked a year further back each pass until two years in a row answer empty or the oldest activity's day is reached.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#WELLNESS_EMPTY_YEARS_TO_STOP
  - says: A background check lists only Garmin's last local days, downloads and announces the activities the library lacks, and moves no watermark, cursor or failure count.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#LIGHT_CHECK_DAYS
  - says: An activity typed in on Garmin has no file, so it is stored from its list entry without a download, and a held Garmin activity takes the name and sport Garmin lists for it unless you edited them in Veloq. A deletion on Garmin is not followed.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/ingest.rs#follow_listed_into
  - says: A Garmin pass stops after five downloads in a row fail.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#FAILURES_TO_STOP
  - says: Garmin's own pace and refusals are kept by one lane, and a refusal makes the pass wait the hold out and go on.
    proof: modules/veloqrs/rust/veloqrs/src/net/garmin/pull.rs#WAIT_STEP
  - says: A recording is queued for upload to intervals.icu, retried automatically with a doubling wait that has a cap, then parked as failed and kept.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#MAX_AUTO_RETRIES
  - says: Removing a source disables it and stamps it, and the activities and figures it brought stay.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
---

Jede Quelle bringt ihre Daten auf eigene Weise. Keine braucht einen eigenen Server von Veloq: Das Telefon fragt die Quelle und behält die Antwort.

## intervals.icu

Eine Synchronisierung läuft auf dem Telefon und meldet sich über einen Status, den die App liest. Sie hat Schritte, und jeder ist unabhängig: Schlägt eine Anfrage fehl, speichern die anderen trotzdem, was sie bekommen haben. Wird deine Anmeldung abgelehnt, endet der Durchlauf, denn kein späterer Schritt könnte gelingen.

Der Aktivitätsschritt holt standardmäßig die letzten {{fact sync.activityDays}} Tage, und wer einen älteren Zeitraum anfragt, weitet das Fenster. Wellness kommt in Anfragen über {{fact sync.wellnessDays}} Tage und reicht so weit zurück wie deine älteste gespeicherte Aktivität.

Der Kalenderschritt liest bei jedem Sync {{fact sync.calendarDaysBack}} Tage zurück und {{fact sync.calendarDaysOn}} Tage voraus vollständig, damit eine Zuordnung oder Änderung auf intervals.icu das Telefon erreicht. Einmal am Tag, oder wenn du den Kalender aktualisierst, findet ein leichterer Index des ganzen Kalenders Ereignisse außerhalb dieses Fensters. Ein Ereignis, das weg ist, bleibt gespeichert und wird nicht mehr nach vorn gezeichnet. Ist **{{label planExchange.switch}}** an, sendet ein Durchlauf danach, was aussteht, und liest zurück, was sich geändert hat. Siehe [Pläne austauschen](../../exchanging-plans/).

Die fünf neuesten Aktivitäten werden zuerst bereitgemacht, mit Details, Spur und Intervallen, damit du jede davon ohne Netz öffnen kannst, sobald der erste Bildschirm erscheint.

### Wann eine Synchronisierung wartet

- Ohne Netz wird nichts gesendet. Dass die Verbindung zurückkehrt, löst die nächste Anfrage aus.
- Nach einer Ablehnung durch den Dienst wartet die Synchronisierung seine Abkühlzeit ab.
- Hat eine Synchronisierung ihr eigenes Kontingent an Anfragen aufgebraucht, startet ein Neustart sie nicht früher, denn sie würde an derselben Stelle stoppen. Ein Herunterziehen zum Aktualisieren startet sie schon.
- Ein Inhalt, von dem der Dienst sagt, er existiere nicht, mit 404 oder 410, wird bei jedem Start der App einmal angefragt, nicht bei jeder Synchronisierung.

## Garmin

Ein Garmin-Schlüssel holt Aktivitäten in Durchläufen aufs Telefon. Ein Durchlauf fragt nach den Aktivitäten seit dem Tag, bis zu dem er zuletzt gelistet hat, und schaut {{fact garmin.overlapDays}} Tage weiter zurück, denn eine Aktivität kann Tage nach ihrer Aufzeichnung hochgeladen werden. Eine Aktivität, die das Telefon schon hat, wird nicht erneut heruntergeladen.

Der erste Durchlauf listet {{fact garmin.firstWindowDays}} Tage. Dahinter geht ein Nachholen jeweils einen Monat weiter zurück bis zu deiner ältesten Aktivität. Es merkt sich den Monat, den es abgeschlossen hat. Wird die App gestoppt, beginnt der nächste Durchlauf also beim nächsten Monat, und ein Monat, der halb fertig war, wird erneut gelistet, wobei seine gespeicherten Aktivitäten übersprungen werden.

Eine Aktivität, die in Garmins App von Hand eingetragen wurde, hat keine Datei zum Herunterladen. Sie wird aus dem Eintrag gespeichert, den Garmin für sie listet: Name, Sportart, Start, Dauer und Entfernung. Jeder Durchlauf liest außerdem Name und Sportart, die Garmin für die Aktivitäten listet, die er von Garmin hält, und folgt einer dort vorgenommenen Umbenennung oder einem Wechsel der Sportart, außer bei einem Namen oder einer Sportart, die du in Veloq bearbeitet hast. Eine bei Garmin gelöschte Aktivität bleibt in der Bibliothek, denn ein Durchlauf entfernt nie eine, nur weil sie in einer Liste fehlt, und eine Änderung an einer Aktivität, die älter ist als die Tage, die ein Durchlauf listet, wird nicht übernommen.

Ein Durchlauf stoppt, wenn fünf Downloads hintereinander fehlschlagen, denn dann antwortet Garmin mit Fehlern. Eine Aktivität, deren Original nie heruntergeladen oder nie entschlüsselt wird, wird in späteren Durchläufen erneut versucht und nach {{fact garmin.skipsToGiveUp}} aufgegeben. Lehnt Garmin eine Anfrage ab, wartet der Durchlauf die Sperre ab und macht weiter.

Bei eingeschalteter **{{label experimental.garminBackgroundCheck.title}}**, eingeschalteten Benachrichtigungen und einem vorhandenen Garmin-Schlüssel führt ein Aufwachen im Hintergrund statt eines Durchlaufs eine leichtere Prüfung aus. Sie listet nur Garmins letzte lokale Tage, lädt das Original jeder Aktivität herunter, die der Bibliothek fehlt und noch eine Neuigkeit ist, speichert sie und meldet sie an. Sie führt kein Nachholen aus, fragt keine Wellness-Daten an und verschiebt weder die Wasserlinie, den Zeiger des Nachholens noch die Zahl der fehlgeschlagenen Durchläufe einer Aktivität, sodass der nächste vollständige Durchlauf dieselben Aktivitäten als vorhanden findet und dort weitermacht, wo er war. Stößt eine Prüfung auf Garmins Sperre, sendet sie nichts.

Wellness kommt von Garmin, egal welche andere Quelle die Bibliothek bedient. Jeder Durchlauf fragt die letzten {{fact garmin.wellnessTrailingDays}} Tage erneut an, weil Garmin HRV und Schlaf einer Nacht erst am Morgen danach füllt. Jeder Durchlauf geht außerdem ein Jahr weiter zurück, bis zwei Jahre hintereinander leer antworten oder der Tag deiner ältesten Aktivität erreicht ist. Welche Quelle ein Tag zeigt, wird getrennt entschieden, unter [Welcher Wert gewinnt](../which-figure-wins/).

## Importierte Dateien

Eine Datei hat keine Gegenseite, es gibt also nichts zu synchronisieren: Eine Datei wird gespeichert, wenn du sie importierst.

## Aufzeichnungen, die hinausgehen

Eine Aktivität, die du aufzeichnest, kann an intervals.icu gesendet werden. Sie wird eingereiht, und ein fehlgeschlagener Upload wird von selbst erneut versucht. Die Wartezeit verdoppelt sich nach jedem Versuch, ausgehend von {{fact uploads.firstRetrySeconds}} Sekunden, und ist bei {{fact uploads.longestWaitMinutes}} Minuten gedeckelt. Nach {{fact uploads.automaticRetries}} automatischen Versuchen wird er als fehlgeschlagen geparkt und wartet auf dich. Ein fehlgeschlagener Upload verliert nie die Aufzeichnung.

## Eine Quelle entfernen

Eine Quelle zu entfernen hindert sie daran, etwas hinzuzufügen. Es löscht nicht, was sie gebracht hat: Die Aktivitäten und Werte bleiben in der Bibliothek, und fügst du die Quelle wieder hinzu, wird dieselbe Zeile genutzt. Auch ihre letzten Schwellenwerte, ihr Gewicht und ihre Profildaten bleiben gespeichert und antworten nur, wenn weder eine verbundene Quelle noch ein Wellness-Tag den Wert liefert. Fügst du die Quelle wieder hinzu, rücken sie wieder an die erste Stelle.
