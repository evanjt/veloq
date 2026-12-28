---
title: Hintergrundaufgaben
description: Was der Bildschirm für Hintergrundaufgaben auflistet, was die Seite einer Aufgabe zeigt und was die Details eines Laufs über sein Ende sagen.
sidebar:
  order: 1
translatedFrom: 93e30a2f78e88a8b4adebefce3ec1ff0c6138069
claims:
  - says: The screen opens with a headline saying whether anything needs you and how many jobs run and wait, then lists what needs you, what runs, what waits and the recent runs that changed something.
    proof: src/features/settings/components/BackgroundJobsActivityBar.tsx#BackgroundJobsList
  - says: All jobs starts folded and lists every other job in groups, each with its last run or that it is not needed yet.
    proof: src/features/settings/components/BackgroundJobsActivityBar.tsx#BackgroundJobsList
  - says: A job's page shows its progress, what limits it, its errors grouped by reason and its last runs, and opens from the job's row.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobPage
  - says: A job's page has a Source section that names the service the job gets its data from, or says it works on the phone and asks no service, and says when the weather intervals.icu holds comes with the job's data.
    proof: src/features/settings/components/BackgroundJobPage.tsx#Source
  - says: The limits section shows the share of the day's requests used, a hold, and the job it waits behind.
    proof: src/features/settings/components/BackgroundJobPage.tsx#Limits
  - says: Each error reason on a job's page opens the activities that failed for it.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobErrors
  - says: An activity a download failed on can be left alone from its row, and the ones left alone are counted at the foot of the errors, where each can be asked for again.
    proof: src/features/settings/components/JobErrorActivities.tsx#JobLeftAloneActivities
  - says: Each run in the last runs opens a detail page for that run.
    proof: src/features/settings/components/BackgroundJobPage.tsx#RunRow
  - says: The backup reads running while it writes or sends a copy, waits while a destination is still owed one, and needs you only for a failure the Backup & restore screen names too.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/job_registry.rs
  - says: A destination that refuses the sign-in, is full or cannot be reached needs you at once, and one that did not answer only after three days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/backup_destinations.rs
  - says: A waiting backup row says how many copies are still to send, and a failed one names each destination it could not reach.
    proof: src/features/settings/components/BackgroundJobsActivityBar.tsx#JobRowView
  - says: The backup's page lists each destination as sent with its time or owed since a date, and Send again retries the copies owed.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackupDestinations
  - says: A run's detail shows why it ended, when it started and finished, how long it took, the counts of what it did in the job's own units, what it touched by name, and a row to the job's page.
    proof: src/features/settings/components/JobRunDetail.tsx
  - says: A run lists what it touched in groups, each with its true count, the first fifty and a row for the rest, and each row opens the section change, route, activity or recording it names.
    proof: src/features/settings/components/JobRunGroups.tsx#RunRow
  - says: A run's sections and routes are the changes written under its key, so a change made outside the run in the same second is not one of them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/history/pooled.rs#run_changes
  - says: A run's failures are its own failed items, and stay after a later run gets them through.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/job_runs/items.rs#run_failures
  - says: A job's page loads its older runs a page at a time.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobPage
  - says: A run ends because it finished, the day's share was used up, the server asked it to wait, the connection was lost, it was stopped, the app closed, some items were out of reach, or it failed with a reason.
    proof: src/features/settings/lib/runEnd.ts
  - says: A run's detail says how many items it left for a later run, or that it left none.
    proof: src/features/settings/lib/runEnd.ts#runLeftLine
  - says: A rebuild whose counts wait on elevation says so in place of its counts.
    proof: src/features/settings/components/JobRunDetail.tsx
  - says: A run recorded before the end was kept says the end was not recorded.
    proof: src/features/settings/lib/runEnd.ts#runEndLine
  - says: Working out activity figures works out each activity's best efforts, zone times, curve figures and map line from what is stored, and counts the activities still missing any of them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/activity_figures.rs#owed_count
  - says: While the library copy is owed or running, the sync, section finding, the downloads and the figures wait on it by name, and the copy cannot be stopped.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/job_registry.rs#copy_holds
  - says: The library check's page says when the last check ran and what it found, with the rebuilt indexes and SQLite's report lines behind Technical details.
    proof: src/features/settings/components/BackgroundJobPage.tsx#LibraryCheckSummary
  - says: The full log opens from the last row of the screen and lists every run with the changes it made, every change no run made, the alerts for new activities, the Garmin checks, the rebuilds, the updates, the restores and the clears of derived data, newest first, by day.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/full_log.rs#library_log
  - says: The full log narrows to sections, routes, activities, downloads, backups or problems, and hides what changed nothing until its switch is on.
    proof: src/features/settings/components/LibraryLog.tsx#LibraryLog
  - says: A job's page opens the full log on that job's runs alone.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobPage
  - says: The full log says when it begins, and a restored backup starts it again.
    proof: src/features/settings/components/LibraryLog.tsx#LibraryLog
  - says: The original files job says why it downloads and says a wait once, under the title, with the share it spent shown under Limits.
    proof: src/features/settings/components/BackgroundJobPage.tsx#pageWaitLine
---

Veloq erledigt einiges, ohne dass du es verlangst: Es holt neue Aktivitäten, lädt die Messwerte nach, die ihnen fehlen, findet deine Abschnitte und schreibt Backups. Der Bildschirm für Hintergrundaufgaben sagt, ob etwas davon dich braucht, und dann, was läuft und was wartet.

## Den Bildschirm öffnen

Die Marke für Hintergrundaufgaben sitzt in der Titelleiste von Start, Fitness, Insights, Karte und Einstellungen. Tippst du darauf, öffnet die Leiste, die daraus herauswächst, den Bildschirm.

## Die Kopfzeile

Der Bildschirm beginnt mit einer Zeile. **{{label backgroundJobs.headlineNothing}}** heißt: Keine Aufgabe wartet auf dich. Sonst steht dort zum Beispiel „1 Aufgabe braucht dich“. Darunter zählt eine zweite Zeile, was läuft und was wartet, etwa „2 laufen, 3 warten“.

{{walk background-jobs}}

## Was jeder Block von dir will

- **{{label backgroundJobs.needsYou}}**: eine Aufgabe, die früh gestoppt hat, eine, die auf einen abgelehnten Garmin-Schlüssel wartet, oder der automatische Garmin-Austausch, nachdem er sich selbst ausgeschaltet hat. Öffne sie und nutze das angebotene Bedienelement. Nichts anderes auf dem Bildschirm verlangt etwas von dir.
- **{{label backgroundJobs.runningNow}}**: Aufgaben, die gerade arbeiten, mit Balken und Zähler. Sie brauchen nichts von dir.
- **{{label backgroundJobs.waitingBlock}}**: Aufgaben mit offener Arbeit, die von selbst weiterlaufen, sobald der Tagesanteil der Anfragen zurückgesetzt ist, du wieder online bist oder eine andere Aufgabe fertig wird. Jede Zeile sagt, worauf sie wartet.
- **{{label backgroundJobs.recent}}**: die letzten drei Läufe, die etwas hinzugefügt, geändert oder entfernt haben. Ein Tipp öffnet den Lauf.

Eine Aufgabe steht immer nur in einem Block. Eine Aufgabe, die du pausiert hast, steht als **{{label backgroundJobs.row.paused}}** unter **{{label backgroundJobs.allJobs}}**, bis du sie fortsetzt.

## Alle Aufgaben

**{{label backgroundJobs.allJobs}}** ist zu Beginn eingeklappt. Aufgeklappt zeigt es alle übrigen Aufgaben in den Gruppen **{{label backgroundJobs.group.syncAndDownloads}}**, **{{label backgroundJobs.group.sectionsAndRoutes}}**, **{{label backgroundJobs.group.libraryUpkeep}}**, **{{label backgroundJobs.group.maps}}** und **{{label backgroundJobs.group.backupsAndExports}}**. Jede Zeile sagt, wann die Aufgabe zuletzt lief, oder „{{label backgroundJobs.notNeededYet}}“, wenn sie nichts zu tun hatte. Viele Aufgaben bleiben dauerhaft in Ruhe. Eine Aufgabe für eine Funktion, die du nicht nutzt, läuft nie.

## Nach einem Update oder einer Wiederherstellung

Zwei Aufgaben unter **{{label backgroundJobs.group.libraryUpkeep}}** haben nur Arbeit, wenn ein Update oder eine Wiederherstellung welche hinterlässt. Sonst ruhen sie.

| Aufgabe | Was sie tut |
| --- | --- |
| **{{label backgroundJobs.jobTitle.activityFigures}}** | Berechnet Bestleistungen, Zonenzeiten, Kurvenwerte und Kartenlinie der Aktivitäten, die gespeichert wurden, bevor Veloq sie behielt, aus dem, was schon auf deinem Telefon liegt. Ihr Balken zählt Aktivitäten. **{{label backgroundJobs.controls.runNow}}** startet sie sofort. |
| **{{label backgroundJobs.jobTitle.libraryCopy}}** | Holt nach einem Neuaufbau den Rest deiner Bibliothek herüber. Synchronisierung, Abschnittssuche und Downloads warten darauf, und ihre Zeilen nennen sie. Sie lässt sich nicht anhalten, sonst würden die anderen erneut laden, was sie gerade herüberholt. |

## Die Seite einer Aufgabe

Tippst du auf eine Zeile, öffnet sich die Seite dieser Aufgabe. Sie sagt, wofür die Aufgabe da ist, und zeigt dann:

- **{{label backgroundJobs.page.source.intervalsIcu}}**: der Abschnitt Quelle nennt den Dienst, von dem die Aufgabe ihre Daten bekommt: intervals.icu, Garmin, den Kartenkachelserver oder die Orte, die du für Sicherungen gewählt hast. Eine Aufgabe, die keinen Dienst anfragt, zeigt „{{label backgroundJobs.page.source.thisDevice}}“. Die Synchronisierung, die Messwerte, die Höhendownloads und das erneute Laden zeigen außerdem „{{label backgroundJobs.page.source.weather}}“. Das Wetter kommt in den Aktivitätsdaten mit, die intervals.icu ohnehin schickt. Keine Aufgabe fragt es gesondert ab.
- **{{label backgroundJobs.page.progress}}**: wie viele Aktivitäten von der Gesamtzahl erledigt sind und, solange sie läuft, die Rate und die verbleibende Zeit.
- **{{label backgroundJobs.page.limits}}**: welchen Anteil der Tagesanfragen an intervals.icu die Aufgabe verbraucht hat und wann er zurückgesetzt wird, eine Sperre, wenn der Server oder das Anfragelimit sie gestoppt hat, und die Aufgabe, hinter der sie wartet.
- **{{label backgroundJobs.errors.title}}**: was schiefgegangen ist, nach Grund gruppiert und mit einer Anzahl. Tippst du auf einen Grund, öffnen sich die Aktivitäten, bei denen er aufgetreten ist.
- **{{label backgroundJobs.page.runs}}**: die letzten Läufe, jeweils mit dem Zeitpunkt, was er getan hat, wie er endete und wie lange er dauerte. **{{label backgroundJobs.page.olderRuns}}** holt die Läufe davor dazu.

Ein Warten wird einmal gesagt, unter dem Titel, etwa „Die heutigen Downloads sind von anderen Aktivitätsdaten aufgebraucht, weiter ab 11:18“. **{{label backgroundJobs.page.limits}}** behält den verbrauchten Anteil und wann er zurückgesetzt wird, und eine Steuerung, die nicht möglich ist, nennt ihren eigenen Grund.

**{{label backgroundJobs.jobTitle.originalFiles}}** sagt, wozu es das gibt: Ab Version 0.5 bewahrt Veloq die Originaldatei jeder Aktivität auf deinem Telefon auf, damit du deine Bibliothek selbst sichern kannst. Die Dateien treffen nach und nach im Hintergrund ein, und nichts anderes wartet darauf.

### Eine fehlgeschlagene Aktivität ruhen lassen

Manche Aktivitäten werden nie heruntergeladen: Der Server lehnt sie jedes Mal ab, oder die Datei lässt sich nicht lesen. Beim Herunterladen von Tracks, Messwerten, Höhendaten und Originaldateien hat jede Aktivität in einer Fehlerliste **{{label backgroundJobs.errors.leaveAlone}}**. Die Aufgabe fragt dann nicht mehr nach ihr und zählt sie nicht mehr als Fehler, und **{{label backgroundJobs.controls.retryFailed}}** lässt sie aus. Gelöscht wird nichts.

Die ruhen gelassenen Aktivitäten werden am Ende der Fehler gezählt. Tippst du auf diese Zeile, werden sie aufgelistet, jede mit **{{label backgroundJobs.errors.askAgain}}**, das sie wieder zu den Fehlern legt. Eine neue Version der Aktivität auf intervals.icu holt sie von selbst zurück.

Der Garmin-Abruf bietet während des Laufs Pause und Lauf abbrechen an. Eine Pause dauert, bis du fortsetzt, und Fortsetzen macht in dem Monat weiter, den der Abruf erreicht hat. Lauf abbrechen beendet den Durchgang und hält nichts zurück. Lehnt Garmin den Schlüssel ab, bietet die Seite einen Link zur Garmin-Seite an, wo der Schlüssel ersetzt wird.

**{{label backgroundJobs.jobTitle.garminSwap}}** hat nur dann eine Zeile unter **{{label backgroundJobs.group.syncAndDownloads}}**, solange in den experimentellen Funktionen das Garmin-Update gewählt ist. **{{label backgroundJobs.controls.pause}}** und **{{label backgroundJobs.controls.resume}}** schalten den automatischen Austausch aus und ein, derselbe Schalter wie auf der Garmin-Seite, und **{{label backgroundJobs.controls.runNow}}** sieht die Garmin-Importe der letzten 48 Stunden sofort durch. Lehnen Garmin oder intervals.icu einen Austausch ab, geht der Schalter von selbst aus, die Zeile rückt in **{{label backgroundJobs.needsYou}}**, und ihre Seite sagt warum. Fortsetzen schaltet ihn wieder ein.

Was jedes Bedienelement tut:

- **{{label backgroundJobs.controls.pause}}** hält die Aufgabe davon ab, mehr anzufragen, bis du sie fortsetzt.
- **{{label backgroundJobs.controls.resume}}** macht dort weiter, wo sie gestoppt hat.
- **{{label backgroundJobs.controls.runNow}}** startet die Aufgabe sofort, statt auf ihre Reihe zu warten. Es wird auch nach einem Abbruch angeboten, beim Neuaufbau, bei der Offline-Karte und bei den Aufzeichnungs-Uploads.
- **{{label backgroundJobs.controls.cancelRun}}** beendet den Lauf am nächsten sicheren Punkt. Was ein Abbruch verliert, hängt von der Aufgabe ab. Eine abgebrochene Abschnittssuche verwirft ihre bisherige Arbeit, ein abgebrochenes Backup verwirft die Datei, die gerade geschrieben wird, ein abgebrochener Neuaufbau wartet, bis du **{{label backgroundJobs.controls.runNow}}** tippst oder bis zum nächsten Start, und ein abgebrochener Import behält, was schon gespeichert ist.
- **{{label backgroundJobs.controls.slowerPace}}** setzt das Aufholen nach einem Update wieder auf das langsamere Tempo, das innerhalb des Tageskontingents bleibt.
- **{{label backgroundJobs.controls.retryFailed}}** fragt erneut nach den Aktivitäten, die die Aufgabe aufgegeben hat.
- **{{label backgroundJobs.controls.downloadMoreToday}}** lässt die Aufgabe für die Originaldateien auf das zurückgreifen, was von den heutigen Anfragen übrig ist, über ihre übliche Tagesmenge hinaus, und startet sofort einen Durchgang. Die Zeile darunter sagt, wie viele sie dann mehr nutzt. Hat der Tag keinen Spielraum, ist es ausgegraut, mit der Zeit, zu der der Tag zurückgesetzt wird. Es steht auf der Seite der Originaldateien und unter Aufholen in Backup & Wiederherstellung.

Ein Bedienelement, das sich nicht nutzen lässt, sagt warum: Die Aufgabe wartet hinter einer anderen, die Routenerkennung ist aus, es gibt nichts zu tun, du bist offline oder abgemeldet, oder eine Sperre dauert bis zu einer genannten Zeit.

{{walk background-job-page}}

## Das Backup

Die Backup-Aufgabe läuft, während Veloq die Backup-Datei auf deinem Telefon schreibt und während es jedem Ziel eine Kopie schickt. Mit der geschriebenen Datei ist sie nicht fertig. Ein Ziel, das seine Kopie nicht bekommen hat, hält die Aufgabe davon ab, als erledigt zu gelten:

- Solange eine Kopie noch aussteht, wartet die Aufgabe, und der nächste Abgleich, Start oder die nächste Verbindung schickt sie erneut. Offline wartet sie auf die Verbindung.
- Ein Ziel, das die Anmeldung ablehnt, voll ist oder unter seinem Ordner oder Pfad nicht erreichbar ist, braucht dich sofort. Die Aufgabe rückt in den Block „Braucht dich“ und nennt dieses Ziel.
- Ein Ziel, das nicht geantwortet hat, braucht dich erst, wenn es seit drei Tagen scheitert, so wird eine Nacht offline nie rot. Der Bildschirm „Backup & Wiederherstellung“ gibt dieselbe Antwort.

Auf der eigenen Seite des Backups listet **{{label backgroundJobs.page.destinations}}** jedes Ziel auf. Eines, das seine Kopie bekommen hat, steht als gesendet, mit der Uhrzeit. Eines, dem noch eine Kopie zusteht, steht als offen seit einem Datum, mit **{{label backgroundJobs.page.sendAgain}}**, das die offenen Kopien erneut sendet. **{{label backgroundJobs.page.backupSettings}}** öffnet die Backup-Einstellungen, in denen du Ziele wählst.

Lauf abbrechen beendet auch das Senden, sobald das Ziel in Arbeit fertig ist. Die Ziele, die es nicht erreicht hat, schulden ihre Kopie weiterhin.

## Die Details eines Laufs

Tippst du auf einen Lauf, öffnen sich seine Details:

- **{{label backgroundJobs.run.why}}**: der Grund, warum der Lauf endete, und was er für einen späteren Lauf übrig gelassen hat, oder dass er nichts übrig gelassen hat.
- **{{label backgroundJobs.run.when}}**: wann er begann und endete und wie lange er dauerte.
- **{{label backgroundJobs.run.counts}}**: was er aufgenommen, hinzugefügt, geändert, ausgemustert hat und wo er scheiterte, jeweils in der Einheit, die die Aufgabe zählt, etwa Aktivitäten, Abschnitte, Kacheln oder Dateien. Eine Zahl, die die Aufgabe nicht misst, wird nicht gezeigt. Ein Umbau, dessen Zählungen auf die Höhendaten warten, zeigt an deren Stelle **{{label backgroundJobs.run.countsOwed}}**, bis der Download fertig ist.
- **{{label backgroundJobs.run.size}}**: bei einer Aufgabe, die in Teilen läuft, das **{{label backgroundJobs.run.partLabel}}**, das sie übernommen hat (die Aufzeichnung, die Aktivitäten oder das Wohlbefinden eines Backups, der Boden oder das Gelände einer Offline-Karte), und die **{{label backgroundJobs.run.bytes}}** in Dezimaleinheiten. Die Zeile des Laufs auf der Seite der Aufgabe zeigt dieselben zwei in einer Zeile. Ein Lauf aus der Zeit, bevor Veloq sie festhielt, zeigt keines von beiden.
- **{{label backgroundJobs.run.phases}}**: bei einem Lauf, der seine Schritte gezeitet hat, jeder Schritt in der Reihenfolge, in der er lief, mit der Zeit, die er brauchte. Ein Schritt unter einer Sekunde sagt das.

Ein Sync nennt die Aktivitäten, die er hinzugefügt und geändert hat, zählt die, die intervals.icu verlassen haben, als ausgemustert und hinterlässt einen Lauf, auch wenn er nur entfernt hat. Die entfernten Aktivitäten stehen im eigenen Verlauf der Aktivität.

Unter den Zahlen nennt der Lauf, was er angefasst hat, eine Gruppe für jede Art von Ding und was er damit gemacht hat. **{{label backgroundJobs.run.groups.trigger}}** nennt die Aktivitäten, die ihn geweckt haben. Die Abschnitte und Routen, die er gebildet, neu geschnitten, zusammengeführt oder aufgelöst hat, stammen aus ihrem eigenen Verlauf. Ein Abschnitt, den du in derselben Sekunde von Hand neu schneidest, bleibt also deiner und steht nicht beim Lauf. Jede Gruppe zeigt ihre volle Zahl und ihre ersten 50, und **{{label backgroundJobs.run.showMore}}** holt den Rest.

Tippst du auf einen Abschnitt, öffnet sich genau diese Änderung im Verlauf des Abschnitts, auch bei einem Abschnitt, den es nicht mehr gibt. Eine Route, eine Aktivität und eine Aufzeichnung öffnen ihre eigene Seite. Eine inzwischen entfernte Aktivität steht mit ihrem Namen da und öffnet nichts.

Die Fehler eines Imports nennen den eigenen Grund der Datei: keine Aktivität, eine Route, seit dem Scan geändert, ausgelassen, nicht dekodierbar, verschlüsselt, zu groß oder ein nicht unterstütztes Format. Ein Lauf, der einen Import angefasst hat, öffnet die Einträge dieses Imports.

Was fehlgeschlagen ist, ist die eigene Liste des Laufs: jedes Element mit seinem Grund, und es bleibt stehen, auch wenn ein späterer Lauf es schafft. Ein Lauf aus der Zeit, bevor Veloq festhielt, was jeder Lauf angefasst hat, sagt „{{label backgroundJobs.run.notListed}}“ und zeigt stattdessen die **{{label backgroundJobs.errors.title}}**, die aus seiner Zeit noch bestehen.

**{{label backgroundJobs.run.openJob}}** führt zur Seite der Aufgabe, wo ihre Bedienelemente sind.

{{walk background-job-run}}

Ein Lauf endet auf eine dieser Arten:

- {{label backgroundJobs.run.end.finished}}.
- {{label backgroundJobs.run.end.dayShareSpent}}.
- {{label backgroundJobs.run.end.serverWait}}.
- {{label backgroundJobs.run.end.offline}}.
- {{label backgroundJobs.run.end.stopped}}.
- {{label backgroundJobs.run.end.appClosed}}.
- {{label backgroundJobs.run.end.outOfReach}}.
- {{label backgroundJobs.run.end.storageFull}}, bei einer Offline-Karte.
- Er ist fehlgeschlagen, mit genanntem Grund.

Ein Lauf, der aufgezeichnet wurde, bevor Veloq das Ende jedes Laufs festhielt, sagt „{{label backgroundJobs.run.end.unknown}}“.

## Was die Bibliotheksprüfung gefunden hat

Die Seite der Bibliotheksprüfung beginnt mit einem Satz zur letzten Prüfung: wann sie lief und ob sie nichts Falsches fand, einen Index neu aufgebaut hat, Zeilen fand, die gegen die Regeln der Bibliothek verstoßen, Schäden fand oder nicht laufen konnte und es erneut versucht. Die neu aufgebauten Indizes und die Zeilen, die SQLite gemeldet hat, stehen hinter **Technische Details**.

Eine Bibliotheksneuerstellung, die einige Aktivitäten nicht behalten konnte, hat auf dieser Seite eine Zeile. Tippe darauf, um aufzulisten, was verloren ging, jeweils nach Tag, Sportart und Quelle.

## Das vollständige Protokoll

**{{label backgroundJobs.log.open}}**, die letzte Zeile des Bildschirms, öffnet alles, was Veloq getrieben hat, das Neueste zuerst und nach Tagen gruppiert. Ein Lauf und die Abschnitte, Routen und Aktivitäten, die er geändert hat, bilden einen Eintrag. Eine Änderung, die kein Lauf gemacht hat, steht für sich: ein Abschnitt, den du umbenannt hast, eine Aktivität, die deine Quelle entfernt hat. Die Hinweise auf neue Aktivitäten, die Garmin-Prüfungen, eine neu aufgebaute Bibliotheksdatei, ein App-Update, ein wiederhergestelltes Backup und das Leeren abgeleiteter Daten bekommen ebenfalls je eine Zeile.

Die Chips oben grenzen auf **{{label backgroundJobs.log.filter.sections}}**, **{{label backgroundJobs.log.filter.routes}}**, **{{label backgroundJobs.log.filter.activities}}**, **{{label backgroundJobs.log.filter.downloads}}**, **{{label backgroundJobs.log.filter.backups}}** oder **{{label backgroundJobs.log.filter.problems}}** ein. Läufe, die nichts geändert haben, und das Kleinzeug bleiben aus dem Weg, bis du **{{label backgroundJobs.log.showQuiet}}** einschaltest. **{{label backgroundJobs.log.showOlder}}** holt die Einträge vor den gezeigten dazu.

Tippst du auf einen Eintrag, öffnet sich, worum es geht: Ein Lauf öffnet seine Details, ein Abschnitt, eine Route oder eine Aktivität ihre eigene Seite. Was die Bibliothek nicht mehr hält, steht als einfacher Text da und öffnet nichts.

Die Seite einer Aufgabe endet mit **{{label backgroundJobs.log.openJob}}**, das das Protokoll nur mit den Läufen dieser Aufgabe öffnet.

Am Ende steht, wann das Protokoll beginnt. Das Protokoll gehört zur Bibliothek auf diesem Telefon, und kein Backup trägt es, ein wiederhergestelltes Backup beginnt es also von vorn. Beim Abmelden wird es geleert.
