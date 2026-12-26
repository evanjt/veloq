---
title: How sync works
description: What each source pulls, how far back, how often it asks again, and what stops it.
sidebar:
  order: 2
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

Each source brings its data in its own way. None of them needs a server of Veloq's own: the phone asks the source, and keeps the answer.

## intervals.icu

A sync runs on the phone and reports through a status the app reads. It has steps, and each is independent: if one request fails, the others still store what they got. A refusal of your sign-in ends the run, since no later step could succeed.

The activity step pulls the last {{fact sync.activityDays}} days by default, and asking for an older range widens the window. Wellness comes in requests of {{fact sync.wellnessDays}} days, and goes back as far as your oldest stored activity.

The calendar step reads {{fact sync.calendarDaysBack}} days back and {{fact sync.calendarDaysOn}} days ahead in full on every sync, so a pairing or an edit made on intervals.icu reaches the phone. Once a day, or when you refresh the calendar, a lighter index of the whole calendar finds events outside that window. An event that has gone is kept, and no longer drawn ahead. With **{{label planExchange.switch}}** on, a pass then sends what is owed and reads back what changed. See [exchanging plans](../../exchanging-plans/).

The five newest activities are made ready first, with their detail, their track and their intervals, so you can open any of them with no network the moment the first screen shows.

### When a sync waits

- With no network, nothing is sent. The connection returning is what asks again.
- After a refusal from the service, the sync waits for its cooldown.
- When a sync has spent its own allowance of requests, a restart does not start it sooner, because it would stop at the same place. A pull to refresh does start it.
- A body the service says does not exist, with a 404 or 410, is asked for once each time the app starts, not on every sync.

## Garmin

A Garmin key pulls activities onto the phone in passes. A pass asks for the activities since the day it last listed through, and looks {{fact garmin.overlapDays}} days further back, because an activity can be uploaded days after it was done. An activity the phone already holds is not downloaded again.

The first pass lists {{fact garmin.firstWindowDays}} days. Behind it a backfill walks back a month at a time to your oldest activity. It keeps the month it has finished, so if the app is stopped the next pass starts at the next month, and a month that was part way is listed again with its stored activities skipped.

An activity typed in on Garmin's app has no file to download, so it is stored from the entry Garmin lists for it: its name, sport, start, duration and distance. Each pass also reads the name and sport Garmin lists for the activities it holds from Garmin and follows a rename or a change of sport made there, except for a name or sport you edited in Veloq. An activity deleted on Garmin stays in the library, since a pass never removes one for being absent from a list, and a change made to an activity older than the days a pass lists is not followed.

A pass stops when five downloads in a row fail, since Garmin is then answering errors. An activity whose original never downloads or never decodes is tried again on later passes and given up after {{fact garmin.skipsToGiveUp}}. When Garmin refuses a request, the pass waits out the hold and goes on.

With **{{label experimental.garminBackgroundCheck.title}}** on, notifications on and a Garmin key held, a background wake runs a lighter check instead of a pass. It lists only Garmin's last local days, downloads the original of each activity the library lacks that is still news, stores it and announces it. It walks no backfill, asks for no wellness, and moves neither the watermark, the backfill's cursor nor an activity's count of failed passes, so the next full pass finds the same activities held and goes on from where it was. A check that meets Garmin's hold sends nothing.

Wellness comes from Garmin whatever other source serves the library. Every pass asks for the trailing {{fact garmin.wellnessTrailingDays}} days again, because Garmin fills a night's HRV and sleep the morning after it. Each pass also goes a year further back, until two years in a row answer empty or the day of your oldest activity is reached. Which source a day shows is decided separately, in [which figure wins](../which-figure-wins/).

## Imported files

A file has no upstream, so there is nothing to sync: a file is stored when you import it.

## Recordings going out

An activity you record can be sent to intervals.icu. It is queued, and a failed upload is tried again by itself. The wait doubles after each attempt from a base of {{fact uploads.firstRetrySeconds}} seconds, and is capped at {{fact uploads.longestWaitMinutes}} minutes. After {{fact uploads.automaticRetries}} automatic attempts it is parked as failed and waits for you. A failed upload never loses the recording.

## Removing a source

Removing a source stops it adding anything. It does not delete what it brought: the activities and figures stay in the library, and adding the source back uses the same row. Its last thresholds, weight and profile details stay stored too, and answer only when no connected source and no wellness day gives the figure; adding the source back restores them to first place.
