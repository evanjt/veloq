---
title: Hintergrundaufgaben
description: Was der Bildschirm für Hintergrundaufgaben auflistet, was die Seite einer Aufgabe zeigt und was die Details eines Laufs über sein Ende sagen.
sidebar:
  order: 1
translatedFrom: 74995a1e2a97578cd9dec44f3a4785edb55cb44f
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
    proof: modules/veloqrs/rust/veloqrs/src/persistence/job_runs.rs#run_failures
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
  - says: The original files job says why it downloads and says a wait once, under the title, with the share it spent shown under Limits.
    proof: src/features/settings/components/BackgroundJobPage.tsx#pageWaitLine
---

Veloq erledigt einiges, ohne dass du es verlangst: Es holt neue Aktivitäten, lädt die Messwerte nach, die ihnen fehlen, findet deine Abschnitte und schreibt Backups. Der Bildschirm für Hintergrundaufgaben listet diese Arbeit auf und sagt, was jede Aufgabe gerade tut.

## Die Liste

Die Marke für Hintergrundaufgaben sitzt in der Titelleiste von Start, Fitness, Insights, Karte und Einstellungen. Tippst du darauf, öffnet die Leiste, die daraus herauswächst, den Bildschirm.

Er beginnt mit einer Zeile. **{{label backgroundJobs.headlineNothing}}** heisst: Keine Aufgabe wartet auf dich. Sonst steht dort zum Beispiel «1 Aufgabe braucht dich». Darunter zählt eine zweite Zeile, was läuft und was wartet, etwa «2 laufen, 3 warten».

{{walk background-jobs}}

Danach kommen Blöcke, und eine Aufgabe steht immer nur in einem:

- **{{label backgroundJobs.needsYou}}**: eine Aufgabe, die früh gestoppt hat, oder eine, die auf einen abgelehnten Garmin-Schlüssel wartet. Öffne sie und nutze das angebotene Bedienelement. Nichts anderes auf dem Bildschirm verlangt etwas von dir.
- **{{label backgroundJobs.runningNow}}**: Aufgaben, die gerade arbeiten, mit Balken und Zähler. Sie brauchen nichts von dir.
- **{{label backgroundJobs.waitingBlock}}**: Aufgaben mit offener Arbeit, die von selbst weiterlaufen, sobald der Tagesanteil der Anfragen zurückgesetzt ist, du wieder online bist oder eine andere Aufgabe fertig wird. Jede Zeile sagt, worauf sie wartet.
- **{{label backgroundJobs.recent}}**: die letzten drei Läufe, die etwas hinzugefügt, geändert oder entfernt haben. Ein Tipp öffnet den Lauf.

Eine Aufgabe, die du pausiert hast, steht als **{{label backgroundJobs.row.paused}}** unter «{{label backgroundJobs.allJobs}}», bis du sie fortsetzt.

**{{label backgroundJobs.allJobs}}** ist zu Beginn eingeklappt. Aufgeklappt zeigt es alle übrigen Aufgaben in den Gruppen **{{label backgroundJobs.group.syncAndDownloads}}**, **{{label backgroundJobs.group.sectionsAndRoutes}}**, **{{label backgroundJobs.group.libraryUpkeep}}**, **{{label backgroundJobs.group.maps}}** und **{{label backgroundJobs.group.backupsAndExports}}**. Jede Zeile sagt, wann die Aufgabe zuletzt lief, oder «{{label backgroundJobs.notNeededYet}}», wenn sie nichts zu tun hatte. Viele Aufgaben bleiben dauerhaft in Ruhe. Eine Aufgabe für eine Funktion, die du nicht nutzt, läuft nie.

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

Der Garmin-Abruf bietet während des Laufs Pause und Lauf abbrechen an. Eine Pause dauert, bis du fortsetzt, und Fortsetzen macht in dem Monat weiter, den der Abruf erreicht hat. Auf der eigenen Seite des Backups listet **{{label backgroundJobs.page.destinations}}** jedes Ziel auf. Eines, das seine Kopie bekommen hat, steht als gesendet, mit der Uhrzeit. Eines, dem noch eine Kopie zusteht, steht als offen seit einem Datum, mit **{{label backgroundJobs.page.sendAgain}}**, das die offenen Kopien erneut sendet. **{{label backgroundJobs.page.backupSettings}}** öffnet die Backup-Einstellungen, in denen du Ziele wählst.

Lauf abbrechen beendet den Durchgang und hält nichts zurück. Lehnt Garmin den Schlüssel ab, bietet die Seite einen Link zur Garmin-Seite an, wo der Schlüssel ersetzt wird.

Was jedes Bedienelement tut:

- **{{label backgroundJobs.controls.pause}}** hält die Aufgabe davon ab, mehr anzufragen, bis du sie fortsetzt.
- **{{label backgroundJobs.controls.resume}}** macht dort weiter, wo sie gestoppt hat.
- **{{label backgroundJobs.controls.runNow}}** startet die Aufgabe sofort, statt auf ihre Reihe zu warten.
- **{{label backgroundJobs.controls.cancelRun}}** beendet den Lauf am nächsten sicheren Punkt. Was ein Abbruch verliert, hängt von der Aufgabe ab. Eine abgebrochene Abschnittssuche verwirft ihre bisherige Arbeit, ein abgebrochenes Backup verwirft die Datei, die gerade geschrieben wird, ein abgebrochener Neuaufbau läuft beim nächsten Start erneut, und ein abgebrochener Import behält, was schon gespeichert ist.
- **{{label backgroundJobs.controls.retryFailed}}** fragt erneut nach den Aktivitäten, die die Aufgabe aufgegeben hat.

Ein Bedienelement, das sich nicht nutzen lässt, sagt warum: Die Aufgabe wartet hinter einer anderen, die Routenerkennung ist aus, es gibt nichts zu tun, du bist offline oder abgemeldet, oder eine Sperre dauert bis zu einer genannten Zeit.

{{walk background-job-page}}

## Das Backup

Die Backup-Aufgabe läuft, während Veloq die Backup-Datei auf deinem Telefon schreibt und während es jedem Ziel eine Kopie schickt. Mit der geschriebenen Datei ist sie nicht fertig. Ein Ziel, das seine Kopie nicht bekommen hat, hält die Aufgabe davon ab, als erledigt zu gelten:

- Solange eine Kopie noch aussteht, wartet die Aufgabe, und der nächste Abgleich, Start oder die nächste Verbindung schickt sie erneut. Offline wartet sie auf die Verbindung.
- Ein Ziel, das die Anmeldung ablehnt, voll ist oder unter seinem Ordner oder Pfad nicht erreichbar ist, braucht dich sofort. Die Aufgabe rückt in den Block „Braucht dich“ und nennt dieses Ziel.
- Ein Ziel, das nicht geantwortet hat, braucht dich erst, wenn es seit drei Tagen scheitert, so wird eine Nacht offline nie rot. Der Bildschirm „Backup & Wiederherstellung“ gibt dieselbe Antwort.

Lauf abbrechen beendet auch das Senden, sobald das Ziel in Arbeit fertig ist. Die Ziele, die es nicht erreicht hat, bekommen ihre Kopie weiterhin.

## Die Details eines Laufs

Tippst du auf einen Lauf, öffnen sich seine Details:

- **{{label backgroundJobs.run.why}}**: der Grund, warum der Lauf endete, und was er für einen späteren Lauf übrig gelassen hat, oder dass er nichts übrig gelassen hat.
- **{{label backgroundJobs.run.when}}**: wann er begann und endete und wie lange er dauerte.
- **{{label backgroundJobs.run.counts}}**: was er aufgenommen, hinzugefügt, geändert, ausgemustert hat und wo er scheiterte, jeweils in der Einheit, die die Aufgabe zählt, etwa Aktivitäten, Abschnitte, Kacheln oder Dateien. Eine Zahl, die die Aufgabe nicht misst, wird nicht gezeigt. Ein Umbau, dessen Zählungen auf die Höhendaten warten, zeigt an deren Stelle **{{label backgroundJobs.run.countsOwed}}**, bis der Download fertig ist.

Ein Sync nennt die Aktivitäten, die er hinzugefügt und geändert hat, zählt die, die intervals.icu verlassen haben, als ausgemustert und hinterlässt einen Lauf, auch wenn er nur entfernt hat. Die entfernten Aktivitäten stehen im eigenen Verlauf der Aktivität.

Unter den Zahlen nennt der Lauf, was er angefasst hat, eine Gruppe für jede Art von Ding und was er damit gemacht hat. **{{label backgroundJobs.run.groups.trigger}}** nennt die Aktivitäten, die ihn geweckt haben. Die Abschnitte und Routen, die er gebildet, neu geschnitten, zusammengeführt oder aufgelöst hat, stammen aus ihrem eigenen Verlauf. Ein Abschnitt, den du in derselben Sekunde von Hand neu schneidest, bleibt also deiner und steht nicht beim Lauf. Jede Gruppe zeigt ihre volle Zahl und ihre ersten 50, und **{{label backgroundJobs.run.showMore}}** holt den Rest.

Tippst du auf einen Abschnitt, öffnet sich genau diese Änderung im Verlauf des Abschnitts, auch bei einem Abschnitt, den es nicht mehr gibt. Eine Route, eine Aktivität und eine Aufzeichnung öffnen ihre eigene Seite. Eine inzwischen entfernte Aktivität steht mit ihrem Namen da und öffnet nichts.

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
- Er ist fehlgeschlagen, mit genanntem Grund.

Ein Lauf, der aufgezeichnet wurde, bevor Veloq das Ende jedes Laufs festhielt, sagt „{{label backgroundJobs.run.end.unknown}}“.
