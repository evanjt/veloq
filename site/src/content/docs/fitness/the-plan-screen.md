---
title: The Plan screen
description: One week of your plan beside what you did, how to open it, and how to add to the week or copy another.
sidebar:
  order: 10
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

The plan for a week sits on the Fitness tab as the **{{label weekPlan.title}}** card. The **{{label plan.title}}** screen is the same week at full size, with what you planned beside what you did.

## Getting there

Two ways in:

- **{{label plan.open}}**, at the foot of the **{{label weekPlan.title}}** card. It opens the week the card is showing, so step the card to another week first and the screen follows.
- **{{label plan.title}}** in the menu at the top of the Fitness tab. It opens this week.

{{walk fitness-plan}}

## The three figures

At the top of the screen, under the dates of the week:

- **{{label plan.planned}}** is the planned time added up, with how many entries had a time to add (a caption under the figure reads, for instance, "3 of 4 timed"). An entry with no time still counts as an entry, it just adds nothing.
- **{{label plan.done}}** is the time of every activity in the week, **{{label plan.allActivities}}**, planned or not.
- **{{label plan.target}}** is the week's target. One time target for every sport shows as a time. Any other set of targets shows how many there are, and a week with none shows a dash.

A dash anywhere on the screen means no source gave that figure. Veloq does not fill it in with a guess.

## The week note

**{{label plan.weekNote}}** shows the first note on the week from your plan, or a dash when there is none.

## The days

Each day of the week has a row, and a day with several entries has several. An entry shows its sport, its name and two columns, **{{label plan.columnPlanned}}** and **{{label plan.columnDone}}**. Tap one to open its day.

On the day sheet, an entry whose recording followed its steps also has one row a step, planned beside done, in the step's own words. A step the recording never got to reads **{{label activityDetail.planSteps.notReached}}**. Nothing is scored, ticked or coloured.

A day with nothing planned shows a plus. Tap it to add an entry to that day. Entries with no day sit under **{{label weekPlan.anyDay}}**, at the end.

When an entry's day has gone and no activity was paired with it, its done column shows a dash, which reads out as **{{label plan.noActivityPaired}}**. An entry still ahead shows nothing there yet.

Open a day and each entry gets a small table, **{{label weekPlan.planned}}** on the left and **{{label weekPlan.done}}** on the right, with no difference, percentage or colour between them. The rows are **{{label plan.measureTime}}**, **{{label plan.measureDistance}}** and **{{label metrics.trainingLoad}}**, then one row per exercise for a strength session, with the sets you planned beside the sets you logged. A figure no source gave is a dash, never a guess. An entry with nothing planned drops the planned column.

**{{label plan.otherActivities}}** counts what you did that no entry claimed. Tap it to open them.

An open session of this week, next to **{{label weekPlan.start}}**, has **{{label weekPlan.placesRow}}**. It opens your own routes and sections that start within 25 km <!-- figure: FIT_RADIUS_METRES in persistence/nearby_routes.rs -->, best fit for that session first, at most ten. Each row is one line: name, length, how far away, and why it fits, with the planned figure beside the place's. **{{label weekPlan.placesAll}}**, **{{label weekPlan.placesFlat}}** and **{{label weekPlan.placesClimbs}}** narrow it to sections of that kind. Opening the sheet never asks for your location. It uses a position the phone already holds, else it looks around where you usually start, and says which. **{{label weekPlan.placesNearMe}}** shows when no position was used, and its tap is the one that may ask. **{{label weekPlan.startHere}}** on a route row opens Record for that session with the route already followed, and Record's route list then opens with **{{label recording.routeOverlay.fitsPlan}}**. A section row has no such button, since a section is not followed on the phone.

Made up your mind on Tuesday about Saturday's hill reps? **{{label weekPlan.placeChoose}}** on a row keeps that route or section on the session, and the day sheet then shows its name where **{{label weekPlan.placesRow}}** was. **{{label weekPlan.start}}** on a session with a chosen route opens Record with that route already followed. The chosen row reads **{{label weekPlan.placeClear}}**, which takes the choice off. Either change has an Undo. The choice is part of your plan, so it goes in every backup and comes back with a restore. A section that is later retired, or a route that is regrouped away, simply stops showing, and turns up again if detection brings it back.

## Races

A race carries its letter in words: **{{label weekPlan.raceNoLetter}}**, then A, B or C, on the week, on its day and in Weeks. A race with no letter just says **{{label weekPlan.raceNoLetter}}**.

Tap a race to open its own sheet rather than its day. It counts down to the start line from your own today: a number of days ahead, **{{label plan.race.today}}** on the day, and **{{label plan.race.past}}** once it has gone. Under that sit **{{label plan.race.date}}**, **{{label plan.race.startTime}}**, **{{label plan.race.distance}}**, **{{label plan.race.priority}}**, **{{label plan.race.goal}}** and **{{label plan.race.finish}}**, each holding its place with a dash until there is something to show, and your note when you wrote one.

**{{label plan.race.finish}}** is the clock time of the activities paired with the race, stops included. A race done in parts, say a swim, a bike leg and a run, adds its legs up and lists each one under **{{label plan.race.legs}}**. If any leg holds no clock time, the finish time stays blank rather than guessed.

From the sheet:

- **{{label weekPlan.start}}** begins recording it, on a race of this week with nothing paired yet.
- **{{label weekPlan.chooseActivity}}** pairs an activity you already did with it.
- **{{label weekPlan.edit}}** opens a race of your own in the editor. A race from a source changes only there.
- **{{label plan.race.weeksBefore}}** opens Weeks with the race's week at the foot, so the build-up sits above it.

The next race also heads the Weeks list. Tap it to open the same sheet.

## Moving and copying an entry

Hold an entry of your own to open its menu: **{{label weekPlan.tomorrow}}**, **{{label weekPlan.nextWeek}}**, **{{label weekPlan.pickDay}}**, **{{label weekPlan.copyTitle}}** and **{{label weekPlan.remove}}**. A screen reader lists the same choices as actions on the row. An entry that came from a source has no menu. A workout from intervals.icu can still be changed in Veloq alone from its day, as the next section says.

**{{label weekPlan.pickDay}}** and **{{label weekPlan.copyTitle}}** open a sheet with a week to step through and the days of it. The sheet says what will land on the day, and how many copies are new and how many already match an entry there, before you confirm. A move or copy that would overfill a week is refused whole.
## Workouts from intervals.icu

A workout your coach or a training plan put on intervals.icu belongs to intervals.icu, so Veloq does not change it there. Open its day and you can still bend it to the week you are actually having, in Veloq alone:

- **{{label weekPlan.standInMove}}** puts it on another day. Thursday's intervals can become Saturday's.
- **{{label weekPlan.standInChange}}** changes its name, time, start time or description.
- **{{label weekPlan.standInHide}}** takes it off the week.

Under the workout a line says what happened, such as "Changed in Veloq. intervals.icu still has Tuesday." **{{label weekPlan.standInOriginal}}** takes your change away and shows the workout as intervals.icu has it. Each of these has its own Undo, and a hidden workout comes back with it.

A changed workout is counted once in the week's figures, on the day you put it. A hidden one is in none of them. Your change is kept in Veloq and in its backup. While your plan is not kept in step with intervals.icu, it is never sent there. The description you see is the coach's own with your edit laid over it, never a cut-down copy.

### When your plan is kept in step

With **{{label planExchange.switch}}** on, on the Training plan page, the buttons read **{{label weekPlan.exchangeMove}}** and **{{label weekPlan.exchangeChange}}**, and the change goes to intervals.icu as well as showing here straight away. Hiding stays in Veloq.

With the switch on, a received workout's day also offers **{{label planExchange.deleteAction}}**. It asks first, under **{{label planExchange.deleteTitle}}**, because intervals.icu cannot put a deleted workout back, and someone else may be looking at it there. **{{label planExchange.deleteConfirm}}** hides the workout here at once and shows an Undo for a few seconds. Undo inside that time and nothing is sent. Once the time is up, Veloq deletes the workout on intervals.icu, and it stays hidden here for good. **{{label common.cancel}}** writes nothing.

If intervals.icu refuses, the workout stays on your calendar, draws again here, and the notification panel says so. A workout that was already gone there is simply gone.

A deletion still owed is not kept in a backup.

Veloq reads the event again just before it sends, and sends only the fields you changed. A move sends the new start and end together, by the same number of days. A rename sends the name. Tags, colour, attachments and the rest of the coach's description are left as they are. Once intervals.icu answers with your change, the workout shows as intervals.icu has it.

If someone changed the same field on intervals.icu since you made yours, nothing is sent. The line under the workout says it changed on both, and you pick **{{label planExchange.useTheirs}}** or **{{label planExchange.keepMine}}**. A workout someone else made asks before its name or description change there, since they see it too.

Some things stay in Veloq, and the line says so:

- A workout its source locks. The buttons keep their Veloq only names.
- An edit of the description when the description changed on intervals.icu since. Your other changes still go.
- Steps you replaced, since on intervals.icu the steps live inside the description.
- A change intervals.icu refuses. It is not tried again until you ask.

A change you made while keeping in step was off, or one that came back with a restore, is not sent by itself. Its day offers **{{label planExchange.sendChange}}**.

If intervals.icu changes the workout afterwards, the line under it says so. A recording started from a changed workout is not linked to the intervals.icu event, since what you did is no longer what it planned.

Illness and injury marks are shown as received and cannot be changed or hidden.

## When your entry and a received one are the same session

You planned a workout yourself and your coach put the same workout on intervals.icu. Open the day of your own entry and **{{label weekPlan.sameAsPick}}** lists the week's received sessions. Pick one and the two draw as one: your entry, with the line "Same as the session's name on intervals.icu" under it, taking the activity that answered either. Nothing is sent to intervals.icu and no text moves.

**{{label weekPlan.notTheSame}}** takes the word back, and both entries draw again. Each has its own Undo. The word is kept in Veloq and in its backup. Illness and injury marks are never offered.

## Repeating a session

Under **{{label weekPlan.more}}** in the entry sheet, **{{label weekPlan.repeats}}** turns a session into a series. Choose **{{label weekPlan.repeatEveryWeek}}** or **{{label weekPlan.repeatEverySecond}}**, tick any extra weekdays, and step the number of weeks. The sheet names how many entries it will add and the date of the last, and a repeat that would overfill a week is refused whole.

Each entry in a series is its own, with its own workout, so changing one never changes the rest unless you ask. On a series entry, **{{label weekPlan.scopeOne}}** is the default for an edit, a move and a remove. **{{label weekPlan.scopeLater}}** reaches the entry and every later one, and says how many will change first. Earlier entries stay as they were.

## Copying a week

**{{label weekPlan.copy}}** takes the lines of an earlier week, what you actually did in it, or the sessions and dated notes intervals.icu planned for it, and adds them to the week on screen. Step the week at the top of the sheet to add them to another week instead, which copies the sessions and dated notes of the whole source week. A planned session copies as you see it here, changed or hidden in Veloq included, with its sport, name, time, distance and day. Its steps are not copied. Without an intervals.icu account the choice is not offered.

## Moving a week

**{{label weekPlan.moveWeekTitle}}**, in the menu at the top, moves everything you wrote in the week on screen to the week you step to, but not the entries an activity already answered.

## Keeping the plan in step with intervals.icu

With an intervals.icu account, the **{{label planReminder.pageTitle}}** page in Settings has an **{{label planExchange.group}}** group with one switch, **{{label planExchange.switch}}**. It is off until you turn it on, and your own entries stay in Veloq while it is off.

{{walk settings-plan-exchange}}

Turning it on opens a list before anything is sent, headed **{{label planExchange.listTitle}}**. It counts the entries that will go, and **{{label planExchange.all}}** ticks or clears the coming ones. Each entry has its own box. Two kinds sit folded under a row each, and **{{label planExchange.show}}** opens them and **{{label planExchange.fold}}** closes them again:

- Past entries, which start unticked.
- Entries that changed while the switch was off, which start unticked.

If you have paired activities before today, one more row says how many, and its box decides whether those pairings go too. **{{label planExchange.continue}}** turns the switch on with what is ticked, and **{{label planExchange.notNow}}** leaves it off.

What is sent is the day, sport, words, time, distance, steps and note of each entry. Anyone who can see that calendar on intervals.icu sees them. Targets, time away and entries with no day are never sent. A session already on intervals.icu is not sent twice.

It needs two permissions on intervals.icu, asked for together on one page: calendar writing and activity writing. Without calendar writing the switch stays off and the page says so, and nothing is sent. Without activity writing your entries still go, but pairings stay in Veloq, and **{{label planExchange.allow}}** asks for the permission again. A personal API key holds both already.

Under the switch, one line says where it stands: when it last sent, how many entries wait, or how many are already on intervals.icu while it is off. Turning the switch off stops sending and leaves everything already on intervals.icu as it is.

### Each entry on the day sheet

Open a day and each of your own entries has a line saying where it stands:

- **{{label planExchange.line.onIntervals}}**: sent and the same on both sides.
- **{{label planExchange.line.waiting}}**: not sent yet.
- **{{label planExchange.line.changedHere}}**: changed in Veloq since it was sent. **{{label planExchange.sendChange}}** sends it.
- **{{label planExchange.line.changedOnBothBare}}**: changed on both sides, with the other side's version shown. **{{label planExchange.useTheirs}}** takes intervals.icu's version, and **{{label planExchange.keepMine}}** keeps yours and sends it.
- **{{label planExchange.line.removedThere}}**: taken off intervals.icu. The entry stays in Veloq, and **{{label planExchange.sendAgain}}** puts it back there.
- **{{label planExchange.line.refusedBare}}**: intervals.icu turned it down, with its reason when it gave one. **{{label planExchange.sendChange}}** tries again.
- **{{label planExchange.line.stays}}**: not sent, because it was not ticked, with the reason when there is one: a past entry, an entry on no day, a target, time away still going, or one that is only in Veloq.

Nothing here is sent by guesswork. An entry goes only after you turned the switch on and ticked it, or made it afterwards.

## Arranging the week

**{{label plan.arrange.menu}}**, in the menu at the top, turns each of your own entries into a row you can shuffle. Drag its handle to another day, holding it near the top or bottom of the screen to scroll there, or tap the up and down arrows to move it a day at a time. Past large text sizes the handle goes and the arrows stay. Entries from a source's calendar do not move here.

**{{label plan.arrange.title}}** takes the place of the bar. Nothing is written until **{{label common.done}}**, which sends the whole week as one change with one Undo. **{{label common.cancel}}** and Back leave the mode, and ask first when you have moved something. If an entry changed or went while you arranged, nothing moves and the message names it.

## Assigning past weeks

**{{label weekPlan.assignTitle}}** in the menu at the top of the screen opens every past session and race that no activity answers, four weeks at a time. **{{label weekPlan.assignLoadMore}}** goes further back.

Where exactly one activity of the same sport was done that day and no other open entry of that sport is on it, the row names it. Every box starts empty, and nothing is assigned until you tick it and press **{{label weekPlan.assignButton}}**. **{{label weekPlan.assignSelectAll}}** ticks the suggestions and leaves the rest. A row with several activities to pick from says **{{label weekPlan.assignChoose}}** and opens the list. An entry with nothing near it is left out.

The whole batch is one change with one Undo. If any entry or activity was answered while the page was open, nothing is assigned and the page says which.

## The bar

At the foot of the screen, which stays put as the week changes:

- **{{label weekPlan.previousWeek}}** and **{{label weekPlan.nextWeek}}** step a week at a time.
- **{{label weekPlan.thisWeek}}** jumps back to the current week. It is dimmed when you are already there.
- **{{label weekPlan.add}}** starts a new entry.

After a change, the menu at the top offers an Undo for it, which puts it back.

## Saved workouts and plans

**{{label planLibrary.title}}**, in the menu at the top, keeps what you plan to use again. It has two lists.

**{{label planLibrary.workouts}}** holds every saved workout, endurance and strength together, the one you used last at the top. Tap one to open its builder. Hold it to rename, duplicate or delete it. Changing a saved workout never rewrites a week: each entry has its own copy. When coming entries still hold the old one, Veloq offers to update them, and leaves past and answered entries alone.

**{{label planLibrary.addFromFile}}**, under the workouts, reads one FIT, ZWO, MRC or ERG workout file and shows it before anything is written: the step bar, the number of steps, the sport and anything the file said that a workout of steps cannot hold, such as on-screen messages. A file that names no sport asks you to pick a run, ride or swim. Targets in a ZWO or MRC file stay a percentage of your FTP, and in an ERG file or a FIT file in watts they stay watts. **{{label planLibrary.addToDay}}** puts it on the day you pick, and **{{label weekPlan.saveForReuse}}** keeps it in your saved workouts with no day. Each is one change with its own Undo. A recorded activity is sent to **{{label planLibrary.fileOpenImport}}**, and a strength file to the strength import. A file over 512 KB or with more steps than a workout holds is refused with the reason.

**{{label planLibrary.plans}}** holds your saved plans. To make one, tap **{{label plan.weeks.select}}** in Weeks, tick the weeks, and tap **{{label planLibrary.saveAsPlan}}**. A plan takes what copying a week takes: sessions and notes on a day. Races, time off, targets, the week's note, paired activities, links and repeats are left out. Each workout goes in whole, so a plan stays as you saved it whatever happens to the workout later.

A saved plan opens as its weeks, "Week 2 of 8", with no dates. Edit an entry with the same sheet as any other entry. That changes the plan alone, never your calendar.

**{{label planLibrary.beginPlan}}** asks one thing: start on a Monday, or end on a race already in your plan, so an eight-week build for a half marathon finishes on race week. It lists each week it fills, what it adds and what is already there. It only adds. An entry equal to one already on the week is left out, and if a week would be too full nothing is written and the week is named. The whole plan comes back off with one Undo.

Deleting a saved plan leaves the entries already added from it. Veloq ships no plans of its own.
