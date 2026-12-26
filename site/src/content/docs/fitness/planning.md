---
title: Planning your training
description: Plan this week or any other, look back, assign what you did to what you planned, and get a reminder each morning. No intervals.icu account needed.
sidebar:
  order: 9
claims:
  - says: The plan is kept on the phone, held in every backup and needs no intervals.icu account.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_read.rs#build_weeks
  - says: Weeks lists the weeks of the plan, earlier and later, and a week opens from it.
    proof: src/features/plan/screens/PlanWeeksView.tsx
  - says: A race has its own sheet, and Weeks can show the weeks before it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/race.rs
  - says: Assigning past weeks lists past sessions and races that no activity answers, and assigns only what the athlete ticks.
    proof: src/features/plan/screens/PlanAssignScreen.tsx
  - says: An activity's page can add the activity to an entry, change its entry, or start a new entry from it.
    proof: src/features/fitness/lib/activityPlan.ts
  - says: Saving weeks as a plan and using a plan only add, and never change a week already written.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/week_plan/plan_use.rs#use_plan
  - says: The Share the plan sheet writes a calendar file or a spreadsheet for the days chosen.
    proof: src/features/plan/screens/PlanShareSheet.tsx
  - says: A workout file is read and shown before anything is added to the plan.
    proof: src/features/plan/lib/workoutFile.ts
  - says: The daily reminder holds one notification a day for each of the next 14 days, none for a day with nothing planned.
    proof: src/features/settings/lib/planReminder/planReminder.ts
  - says: The Plan widget keeps the coming week on the phone and picks today by the phone's date.
    proof: modules/veloqrs/rust/veloqrs/src/widget_snapshot/plan.rs#shown
---

A plan in Veloq is yours. Write it on the phone, change it when the week goes sideways, and put what you did beside what you meant to do. It all works with no intervals.icu account. If you have one, it can also be kept in step, which is a choice you make later and is covered at the end.

## Your first week

Open the Fitness tab and go to the Calendar page. The **{{label weekPlan.title}}** card is the week. Tap **{{label weekPlan.add}}** on a day, say Tuesday, and type what you plan, such as "Easy run, 45 minutes". That is enough. Sport, time and the rest sit under **{{label weekPlan.more}}** for when you want them.

{{walk fitness-plan}}

The **{{label plan.title}}** screen is the same week at full size. The two ways into it, the three figures at its top and what each row means are on [the Plan screen](../the-plan-screen/).

## A normal week

Most weeks are the last one with changes. **{{label weekPlan.copy}}** brings in the lines of an earlier week, or what you actually did in it. Hold an entry to move it to tomorrow, next week or any day. Under **{{label weekPlan.more}}**, **{{label weekPlan.repeats}}** turns a run or a swim into a series that repeats every week or every second week.

Time away has its own kind of entry, with a first day and a last day, or no last day while it is still going. A week can also hold a note and targets for time, distance or load. A target is a figure you wrote. Veloq works nothing out for it and fills nothing in.

## Going back, and looking ahead

Any week opens, past or ahead, with no limit in years. Step with **{{label weekPlan.previousWeek}}** and **{{label weekPlan.nextWeek}}**, or open **{{label plan.weeks.switchWeeks}}** to see the weeks as a list. A week from last month or years ago costs no more to open than this one.

In Weeks, **{{label plan.weeks.select}}** ticks weeks to **{{label plan.weeks.copy}}**, **{{label plan.weeks.move}}** or keep as a plan.

## A race and the weeks to it

**{{label weekPlan.addRace}}** puts a race on a day, with a letter for how much it matters. Tap it for its own sheet, which counts the days to go. **{{label plan.race.weeksBefore}}** opens Weeks with the race at the foot, so the build-up is above it.

## Saved workouts and plans

**{{label planLibrary.title}}**, in the menu at the top of the Plan screen, holds workouts you use again, such as a swim set or a leg day, and plans. A plan is a run of weeks with no dates. **{{label planLibrary.beginPlan}}** starts one on a Monday, or ends it on a race already in your plan, so an eight-week build finishes on race week. Using a plan only adds. It never changes a week you already wrote.

**{{label planLibrary.addFromFile}}** reads a FIT, ZWO, MRC or ERG workout file and shows it before anything is written.

## Sending the plan out

**{{label plan.share.title}}**, in the menu at the top, writes the days you choose as a calendar file or a spreadsheet. Entries on no day sit in the spreadsheet only.

## Assigning what you did

Veloq never chooses the activity for an entry. An entry is answered by an activity only when you say so, or when you started the recording from that entry. Nothing is matched by day or sport on its own.

You can say so in four places:

- From an entry: open its day and choose **{{label weekPlan.chooseActivity}}**.
- From an activity: its menu has **{{label weekPlan.planRow}}**, where you add it to an entry, change its entry or start a new entry from it.
- After a recording: the review has a **{{label recording.plan.row}}** row.
- Many at once: **{{label weekPlan.assignTitle}}**, in the menu at the top of the Plan screen, lists the past sessions and races nothing answers. Where one activity of the same sport was done that day the row names it, but every box starts empty. Tick what is right and press **{{label weekPlan.assignButton}}**. The batch is one change with one Undo.

A past entry nothing answers shows a dash under done. It is never called missed.

## The morning reminder

On the **{{label planReminder.pageTitle}}** page in Settings, **{{label planReminder.switch}}** is off until you turn it on. Once on, it names the sessions and races planned for the day. A day with nothing planned gets no reminder.

The phone holds the next 14 days of reminders. If you do not open Veloq for 14 days, they stop until you open it again. The page says so under the switch. Reminders are one channel, **{{label planReminder.channelName}}**, so its sound and lock screen setting are yours to change in the phone's own settings.

{{walk settings-plan-exchange}}

## On the Home Screen

The Plan widget shows today, and on a medium widget the next two days. Tap a row and Plan opens on that day. Setting it up is on [widgets and shortcuts](../../recording/widgets-and-shortcuts/).

## With intervals.icu

With an intervals.icu account, workouts from your calendar draw in the same week as your own. You can move or change one in Veloq alone. Keeping your own entries in step with intervals.icu is a switch on the **{{label planReminder.pageTitle}}** page, **{{label planExchange.switch}}**, off until you turn it on. Both are on [the Plan screen](../the-plan-screen/) and [exchanging plans](../../sources/exchanging-plans/).

Without an account the plan is exactly the same, except that there are no received workouts to draw.
