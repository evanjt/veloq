---
title: Hintergrundaufgaben
description: Was der Bildschirm für Hintergrundaufgaben auflistet, was die Seite einer Aufgabe zeigt und was die Details eines Laufs über sein Ende sagen.
sidebar:
  order: 1
translatedFrom: a7bef79518c3790b2963f73bb5602565fea956f7
claims:
  - says: The screen lists every background job in rows of one shape, grouped, each with its state, a progress bar and what it waits for.
    proof: src/features/settings/components/BackgroundJobsActivityBar.tsx
  - says: A job's page shows its progress, what limits it, its errors grouped by reason and its last runs, and opens from the job's row.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobPage
  - says: The limits section shows the share of the day's requests used, a hold, and the job it waits behind.
    proof: src/features/settings/components/BackgroundJobPage.tsx#Limits
  - says: Each error reason on a job's page opens the activities that failed for it.
    proof: src/features/settings/components/BackgroundJobPage.tsx#BackgroundJobErrors
  - says: Each run in the last runs opens a detail page for that run.
    proof: src/features/settings/components/BackgroundJobPage.tsx#RunRow
  - says: A run's detail shows why it ended, when it started and finished, how long it took, the counts of what it did, and its errors.
    proof: src/features/settings/components/JobRunDetail.tsx
  - says: A run ends because it finished, the day's share was used up, the server asked it to wait, the connection was lost, it was stopped, the app closed, some items were out of reach, or it failed with a reason.
    proof: src/features/settings/lib/runEnd.ts#backgroundJobs.run.end
  - says: A run's detail says how many items it left for a later run, or that it left none.
    proof: src/features/settings/lib/runEnd.ts#runLeftLine
  - says: A run recorded before the end was kept says the end was not recorded.
    proof: src/features/settings/lib/runEnd.ts#runEndLine
---

Veloq erledigt einiges, ohne dass du es verlangst: Es holt neue Aktivitäten, lädt die Messwerte nach, die ihnen fehlen, findet deine Abschnitte und schreibt Backups. Der Bildschirm für Hintergrundaufgaben listet diese Arbeit auf und sagt, was jede Aufgabe gerade tut.

## Die Liste

Der Bildschirm öffnet sich über die Leiste, die aus dem Symbol für Hintergrundaufgaben oben in den Einstellungen herauswächst. Er hat für jede Aufgabe eine Zeile in derselben Form: den Namen der Aufgabe, ihren Zustand, einen Fortschrittsbalken, solange sie läuft, und worauf sie wartet, wenn sie nicht läuft. Die Aufgaben stehen in Gruppen: **{{label backgroundJobs.group.syncAndDownloads}}**, **{{label backgroundJobs.group.sectionsAndRoutes}}**, **{{label backgroundJobs.group.libraryUpkeep}}**, **{{label backgroundJobs.group.maps}}** und **{{label backgroundJobs.group.backupsAndExports}}**.

## Die Seite einer Aufgabe

Tippst du auf eine Zeile, öffnet sich die Seite dieser Aufgabe. Sie sagt, wofür die Aufgabe da ist, und zeigt dann:

- **{{label backgroundJobs.page.progress}}**: wie viele Aktivitäten von der Gesamtzahl erledigt sind und, solange sie läuft, die Rate und die verbleibende Zeit.
- **{{label backgroundJobs.page.limits}}**: welchen Anteil der Tagesanfragen an intervals.icu die Aufgabe verbraucht hat und wann er zurückgesetzt wird, eine Sperre, wenn der Server oder das Anfragelimit sie gestoppt hat, und die Aufgabe, hinter der sie wartet.
- **{{label backgroundJobs.errors.title}}**: was schiefgegangen ist, nach Grund gruppiert und mit einer Anzahl. Tippst du auf einen Grund, öffnen sich die Aktivitäten, bei denen er aufgetreten ist.
- **{{label backgroundJobs.page.runs}}**: die letzten Läufe, jeweils mit dem Zeitpunkt, was er getan hat, wie er endete und wie lange er dauerte.

{{walk background-job-page}}

## Die Details eines Laufs

Tippst du auf einen Lauf, öffnen sich seine Details:

- **{{label backgroundJobs.run.why}}**: der Grund, warum der Lauf endete, und was er für einen späteren Lauf übrig gelassen hat, oder dass er nichts übrig gelassen hat.
- **{{label backgroundJobs.run.when}}**: wann er begann und endete und wie lange er dauerte.
- **{{label backgroundJobs.run.counts}}**: wie viele Aktivitäten er aufgenommen, hinzugefügt, geändert und ausgemustert hat und bei wie vielen er scheiterte.
- **{{label backgroundJobs.errors.title}}**: die Fehler, die er hinterlassen hat, wie auf der Seite der Aufgabe.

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
