---
title: Background jobs
description: What the background jobs screen lists, what a job's page shows, and what a run's detail says about how it ended.
sidebar:
  order: 1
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

You rarely need to do anything. Veloq does some work without being asked: it fetches new activities, downloads the readings they are missing, finds your sections, and writes backups. The background jobs screen says whether any of it needs you, then what runs and what waits.

## Opening the screen

The background jobs mark sits in the title bar of Home, Fitness, Insights, Map and Settings. Press it and the bar that grows out of it opens the screen.

## The headline

The screen opens with one line. **{{label backgroundJobs.headlineNothing}}** means no job is waiting on you. Otherwise it reads, for example, "1 job needs you". Under it, a second line counts what runs and what waits, such as "2 running, 3 waiting".

{{walk background-jobs}}

## What each block asks of you

- **{{label backgroundJobs.needsYou}}**: a job that stopped early, one held for a Garmin key that was refused, or the automatic Garmin swap after it switched itself off. Open it and use the control it offers. Nothing else on the screen asks you to act.
- **{{label backgroundJobs.runningNow}}**: jobs working now, with a bar and a count. They need nothing from you.
- **{{label backgroundJobs.waitingBlock}}**: jobs with work owed that start again by themselves, when the day's request share resets, when you are back online or when another job finishes. Each row says what it waits for.
- **{{label backgroundJobs.recent}}**: the last three runs that added, changed or removed something. Pressing one opens that run.

A job appears in one block only. A job you paused reads **{{label backgroundJobs.row.paused}}** and sits under All jobs until you resume it.

## All jobs

**{{label backgroundJobs.allJobs}}** starts folded. Open it for every other job, in the groups **{{label backgroundJobs.group.syncAndDownloads}}**, **{{label backgroundJobs.group.sectionsAndRoutes}}**, **{{label backgroundJobs.group.libraryUpkeep}}**, **{{label backgroundJobs.group.maps}}** and **{{label backgroundJobs.group.backupsAndExports}}**. Each row says when the job last ran, or "{{label backgroundJobs.notNeededYet}}" when it has had nothing to do. Many jobs stay at rest for good. A job for a feature you do not use never runs.

## After an update or a restore

Two jobs in **{{label backgroundJobs.group.libraryUpkeep}}** only have work when an update or a restore leaves some behind. The rest of the time they rest.

| Job | What it does |
| --- | --- |
| **{{label backgroundJobs.jobTitle.activityFigures}}** | Works out the best efforts, zone times, curve figures and map line of activities stored before Veloq kept them, from what is already on your phone. Its bar counts activities. **{{label backgroundJobs.controls.runNow}}** starts it straight away. |
| **{{label backgroundJobs.jobTitle.libraryCopy}}** | Brings the rest of your library across after a rebuild. The sync, section finding and the downloads wait for it, and their rows name it. It can't be stopped, or they would fetch again what it is bringing. |

## A job's page

Pressing a row opens that job's page. It says what the job is for, then shows:

- **{{label backgroundJobs.page.source.intervalsIcu}}**: the Source section names the service the job gets its data from: intervals.icu, Garmin, the map tile server or the places you chose for backups. A job that asks no service reads "{{label backgroundJobs.page.source.thisDevice}}". The sync, the readings and elevation downloads and the refetch also read "{{label backgroundJobs.page.source.weather}}". The weather arrives inside the activity data intervals.icu already sends. No job looks it up.
- **{{label backgroundJobs.page.progress}}**: how many activities are done of the total, and, while it runs, the rate and the time left.
- **{{label backgroundJobs.page.limits}}**: the share of the day's requests to intervals.icu the job has used and when it resets, a hold when the server or the request limit has stopped it, and the job it waits behind.
- **{{label backgroundJobs.errors.title}}**: what went wrong, grouped by reason with a count. Pressing a reason opens the activities that failed for it.
- **{{label backgroundJobs.page.runs}}**: the most recent runs, each with when it ran, what it did, how it ended and how long it took. **{{label backgroundJobs.page.olderRuns}}** brings in the ones before them.

A wait is said once, under the title, such as "Today's downloads are used up by other activity data, resumes 11:18". **{{label backgroundJobs.page.limits}}** keeps the share used and when it resets, and a control that cannot be taken gives its own reason.

**{{label backgroundJobs.jobTitle.originalFiles}}** says why it exists: from version 0.5, Veloq keeps the original file of every activity on your phone, so your library is yours to back up. The files arrive a few at a time in the background, and nothing else waits for them.

### Leaving a failed activity alone

Some activities will never download: the server refuses them every time, or the file cannot be read. On the track, readings, elevation and original file downloads, each activity in an error list has **{{label backgroundJobs.errors.leaveAlone}}**. The job then stops asking for it and stops counting it as an error, and **{{label backgroundJobs.controls.retryFailed}}** leaves it out. Nothing is deleted.

The activities left alone are counted at the foot of the errors. Pressing that line lists them, each with **{{label backgroundJobs.errors.askAgain}}**, which puts it back among the errors. A new version of the activity on intervals.icu puts it back by itself.

The Garmin pull offers Pause and Cancel run while it runs. A pause lasts until you resume, and Resume carries on from the month the pull reached. Cancel run ends the pass and holds nothing. When Garmin refuses the key, the page offers a link to the Garmin page, where the key is replaced.

**{{label backgroundJobs.jobTitle.garminSwap}}** has a row under **{{label backgroundJobs.group.syncAndDownloads}}** only while the Garmin update is chosen in the experimental features. **{{label backgroundJobs.controls.pause}}** and **{{label backgroundJobs.controls.resume}}** turn the automatic swap off and on, the same switch as on the Garmin page, and **{{label backgroundJobs.controls.runNow}}** looks over the last 48 hours of Garmin imports at once. When Garmin or intervals.icu refuses a swap, the switch goes off by itself, the row moves to **{{label backgroundJobs.needsYou}}** and its page says why. Resume turns it on again.

What each control does:

- **{{label backgroundJobs.controls.pause}}** stops the job asking for more until you resume it.
- **{{label backgroundJobs.controls.resume}}** carries on from where it stopped.
- **{{label backgroundJobs.controls.runNow}}** starts the job now rather than waiting for its turn. It is offered after a cancel too, on the rebuild, the offline map and the recording uploads.
- **{{label backgroundJobs.controls.cancelRun}}** ends the run at its next safe point. What a cancel loses depends on the job. A cancelled section search discards its work so far, a cancelled backup discards the file being written, a cancelled rebuild waits until you press **{{label backgroundJobs.controls.runNow}}** or the next launch, and a cancelled import keeps what is already stored.
- **{{label backgroundJobs.controls.slowerPace}}** returns an upgrade's catch-up to the slower pace that stays within the daily allowance.
- **{{label backgroundJobs.controls.retryFailed}}** asks again for the activities the job gave up on.
- **{{label backgroundJobs.controls.downloadMoreToday}}** lets the original files job draw on what is left of today's requests, past its usual daily amount, and starts a pass at once. The line under it says how many more it uses. When today has no room it is greyed out with the time the day resets. It is on the original files page and under Catching up in Backup & restore.

A control that cannot be taken says why: the job waits behind another, route matching is off, there is nothing to do, you are offline or signed out, or a hold lasts until a time it names.

{{walk background-job-page}}

## The backup

The backup job runs while Veloq writes the backup file on your phone and while it sends a copy to each destination. Writing the file is not the end of it. A destination that has not taken its copy keeps the job from reading done:

- While a copy is still owed, the job waits, and the next sync, launch or reconnect sends it again. Offline, it waits for the connection.
- A destination that refuses the sign-in, is full, or cannot be reached at its folder or path needs you at once. The job moves to the needs you block and names that destination.
- A destination that did not answer needs you only once it has failed for three days, so a night offline is never red. The Backup & restore screen gives the same answer.

On the backup's own page, **{{label backgroundJobs.page.destinations}}** lists each destination. One that took its copy reads sent, with the time. One that is owed a copy reads owed since a date, with **{{label backgroundJobs.page.sendAgain}}**, which retries the copies owed. **{{label backgroundJobs.page.backupSettings}}** opens the backup settings, where you choose destinations.

Cancel run also stops sending, once the destination in hand is done. The destinations it did not reach still owe their copy.

## A run's detail

Pressing a run opens its detail:

- **{{label backgroundJobs.run.why}}**: the reason the run ended, and what it left for a later run, or that it left nothing.
- **{{label backgroundJobs.run.when}}**: when it started and finished, and how long it took.
- **{{label backgroundJobs.run.counts}}**: what it took on, added, changed, retired and failed, each in the unit the job counts, such as activities, sections, tiles or files. A count the job does not measure is not shown. A rebuild whose counts wait on elevation shows **{{label backgroundJobs.run.countsOwed}}** in place of them, until the download is done.

- **{{label backgroundJobs.run.size}}**: for a job that runs in parts, the **{{label backgroundJobs.run.partLabel}}** it took (the record, activities or wellness of a backup, the ground or terrain of an offline map) and the **{{label backgroundJobs.run.bytes}}**, in decimal units. The run's row on the job's page shows the same two on one line. A run from before Veloq kept them shows neither.
- **{{label backgroundJobs.run.phases}}**: for a run that timed its steps, each step in the order it ran with the time it took. A step under a second says so.

A sync names the activities it added and changed, counts the ones that left intervals.icu as retired, and leaves a run even when it only removed. The removed activities are named in the activity's own history.

Under the counts, the run names what it touched, one group for each kind of thing and what it did to it. **{{label backgroundJobs.run.groups.trigger}}** names the activities that woke it up. The sections and routes it formed, re-cut, merged or dissolved come from their own histories, so a section you re-cut by hand in the same second stays yours and is not listed as the run's. Each group gives its full count and its first 50, and **{{label backgroundJobs.run.showMore}}** brings in the rest.

Pressing a section opens that very change in the section's history, which works for a section that is gone too. A route, an activity and a recording open their own pages. An activity removed since is listed by name and opens nothing.

An import's errors name the file's own reason: not an activity, a route, changed since the scan, left out, did not decode, encrypted, too large or an unsupported format. A run that touched an import opens that import's entries.

What failed is the run's own list: each item with the reason it failed, still there after a later run gets it through. A run from before Veloq kept what each run touched says "{{label backgroundJobs.run.notListed}}", and shows **{{label backgroundJobs.errors.title}}** still standing from its time instead.

**{{label backgroundJobs.run.openJob}}** takes you to the job's page, where its controls are.

{{walk background-job-run}}

A run ends in one of these ways:

- {{label backgroundJobs.run.end.finished}}.
- {{label backgroundJobs.run.end.dayShareSpent}}.
- {{label backgroundJobs.run.end.serverWait}}.
- {{label backgroundJobs.run.end.offline}}.
- {{label backgroundJobs.run.end.stopped}}.
- {{label backgroundJobs.run.end.appClosed}}.
- {{label backgroundJobs.run.end.outOfReach}}.
- {{label backgroundJobs.run.end.storageFull}}, for an offline map.
- It failed, with the reason named.

A run recorded before Veloq kept the end of each run says "{{label backgroundJobs.run.end.unknown}}".

## What the library check found

The library check's page opens with a sentence on the last check: when it ran and whether it found nothing wrong, rebuilt an index, found rows that break the library's rules, found damage, or could not run and will try again. The indexes it rebuilt and the lines SQLite reported sit behind **Technical details**.

A library rebuild that could not keep some activities has a row on that page. Press it to list what was lost, each by day, sport and source.

## The full log

**{{label backgroundJobs.log.open}}**, the last row on the screen, opens everything Veloq has been up to, newest first and grouped by day. A run and the sections, routes and activities it changed make one entry. A change no run made stands on its own: a section you renamed, an activity your source took away. The alerts for new activities, the Garmin checks, a rebuilt library file, an app update, a restored backup and a clear of derived data each get a line too.

The chips across the top narrow it down to **{{label backgroundJobs.log.filter.sections}}**, **{{label backgroundJobs.log.filter.routes}}**, **{{label backgroundJobs.log.filter.activities}}**, **{{label backgroundJobs.log.filter.downloads}}**, **{{label backgroundJobs.log.filter.backups}}** or **{{label backgroundJobs.log.filter.problems}}**. Runs that changed nothing and the small stuff stay out of the way until you turn on **{{label backgroundJobs.log.showQuiet}}**. **{{label backgroundJobs.log.showOlder}}** brings in the entries before the ones shown.

Pressing an entry opens what it is about: a run opens its detail, and a section, route or activity opens its own page. One the library no longer holds is plain text and opens nothing.

A job's page ends with **{{label backgroundJobs.log.openJob}}**, which opens the log on that job's runs alone.

The foot says when the log begins. The log belongs to the library on this phone and no backup carries it, so a restored backup starts it again. Signing out empties it.
