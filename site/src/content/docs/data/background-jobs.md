---
title: Background jobs
description: What the background jobs screen lists, what a job's page shows, and what a run's detail says about how it ended.
sidebar:
  order: 1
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
    proof: src/features/settings/lib/runEnd.ts
  - says: A run's detail says how many items it left for a later run, or that it left none.
    proof: src/features/settings/lib/runEnd.ts#runLeftLine
  - says: A run recorded before the end was kept says the end was not recorded.
    proof: src/features/settings/lib/runEnd.ts#runEndLine
---

Veloq does some work without being asked: it fetches new activities, downloads the readings they are missing, finds your sections, and writes backups. The background jobs screen lists that work and says what each job is doing.

## The list

The screen opens from the bar that grows out of the background jobs mark at the top of Settings. It holds one row for each job, in the same shape: the job's name, its state, a progress bar while it runs, and what it is waiting for when it is not running. The jobs sit in groups: **{{label backgroundJobs.group.syncAndDownloads}}**, **{{label backgroundJobs.group.sectionsAndRoutes}}**, **{{label backgroundJobs.group.libraryUpkeep}}**, **{{label backgroundJobs.group.maps}}** and **{{label backgroundJobs.group.backupsAndExports}}**.

## A job's page

Pressing a row opens that job's page. It says what the job is for, then shows:

- **{{label backgroundJobs.page.progress}}**: how many activities are done of the total, and, while it runs, the rate and the time left.
- **{{label backgroundJobs.page.limits}}**: the share of the day's requests to intervals.icu the job has used and when it resets, a hold when the server or the request limit has stopped it, and the job it waits behind.
- **{{label backgroundJobs.errors.title}}**: what went wrong, grouped by reason with a count. Pressing a reason opens the activities that failed for it.
- **{{label backgroundJobs.page.runs}}**: the most recent runs, each with when it ran, what it did, how it ended and how long it took.

A control that cannot be taken says why: the job waits behind another, route matching is off, there is nothing to do, you are offline or signed out, or a hold lasts until a time it names.

{{walk background-job-page}}

## A run's detail

Pressing a run opens its detail:

- **{{label backgroundJobs.run.why}}**: the reason the run ended, and what it left for a later run, or that it left nothing.
- **{{label backgroundJobs.run.when}}**: when it started and finished, and how long it took.
- **{{label backgroundJobs.run.counts}}**: how many activities it took on, added, changed and retired, and how many failed.
- **{{label backgroundJobs.errors.title}}**: the errors it left, as on the job's page.

{{walk background-job-run}}

A run ends in one of these ways:

- {{label backgroundJobs.run.end.finished}}.
- {{label backgroundJobs.run.end.dayShareSpent}}.
- {{label backgroundJobs.run.end.serverWait}}.
- {{label backgroundJobs.run.end.offline}}.
- {{label backgroundJobs.run.end.stopped}}.
- {{label backgroundJobs.run.end.appClosed}}.
- {{label backgroundJobs.run.end.outOfReach}}.
- It failed, with the reason named.

A run recorded before Veloq kept the end of each run says "{{label backgroundJobs.run.end.unknown}}".
