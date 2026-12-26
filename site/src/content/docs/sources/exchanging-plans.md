---
title: Exchanging plans with intervals.icu
description: What Veloq receives from your intervals.icu calendar, what you can change there, what is sent, what stays in Veloq and what is lost.
sidebar:
  order: 3
claims:
  - says: The calendar is read whole, every kind of event, and an event that has gone from intervals.icu stops being drawn ahead and keeps its body.
    proof: modules/veloqrs/rust/veloqrs/src/net/sync/calendar.rs#CALENDAR_DAYS_ON
  - says: Each event kind has one place in Veloq, and the kinds with no editing stay as received.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/calendar.rs
  - says: A received event can be moved, changed or hidden in Veloq only, and the original is kept.
    proof: src/features/plan/lib/standIn.ts#standInChangeCommand
  - says: Nothing is sent to intervals.icu until Keep my plan in step is turned on, and a personal API key holds the permissions already.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: A send writes the category, the days and start time, the sport, the name, the description with its steps, the time and the distance, and the week flag for a week's note.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/connector.rs#CARRIED
  - says: A send names each of the athlete's own entries by an id of its own, so one entry is never made twice.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links.rs#external_id_of
  - says: An edit made with the switch on sends only the fields that changed, and the rest of the event is left alone.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/connector.rs
  - says: Sign-in asks for read permission on activities, wellness, the calendar and settings, and calendar writing and activity writing are asked together, on the switch's own tap.
    proof: src/features/auth/constants.ts
  - says: With the calendar refused the switch stays off, and with activity writing refused entries still go while pairings stay in Veloq.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: A pairing is sent only when its entry is on intervals.icu and its activity is there.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: Both sides can change an entry, different fields are merged, and when both changed the same field the other side's words are held until you answer.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: A change made only in Veloq, or an entry that is past, paired or locked there, is never overwritten by a pass.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: Deleting a received event on intervals.icu asks first, says it cannot be put back there, and waits out the Undo before it is sent.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#UNDO_SECONDS
  - says: More than the brake of events found gone from intervals.icu in one pass are not applied, and one item in the notification panel asks.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#BRAKE
  - says: A day takes at most the day limit of entries, and entries past it are refused with the reason.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs#DAY_LIMIT
  - says: An event gone from intervals.icu that Veloq holds shows No longer on intervals.icu, and its entry stays.
    proof: src/i18n/locales/en-GB.json#goneUndated
  - says: Turning the switch off leaves what was sent there, or removes the events Veloq made, by id alone, and keeps every entry in Veloq.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links/switch.rs#turn_off_and_remove
  - says: The switch names the account it sends to, so a restore, a new library or another account starts with it off and nothing sent.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/setting_class.rs
  - says: A link a backup carries comes back unconfirmed and unasked, so the first pass after a restore changes no event on intervals.icu.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/plan_links.rs#place
  - says: A pairing you remove in Veloq stays removed in Veloq and is not undone on intervals.icu until the value that unpairs is measured.
    proof: modules/veloqrs/rust/veloqrs/src/net/exchange.rs
  - says: A recording started from a received workout carries that workout's number with its upload whatever the switch says.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/endpoints.rs
---

An intervals.icu account has a calendar. Veloq reads all of it, keeps it on the phone, and shows it beside your own plan. Sending your own entries to that calendar is a separate step, it is off, and nothing leaves the phone for the calendar until you turn it on.

## What is received

Every event on the calendar is received, of every kind, and the whole of it is kept. A routine sync reads {{fact sync.calendarDaysBack}} days back and {{fact sync.calendarDaysOn}} days ahead in full. Once a day it also reads an index of the whole calendar, so an event in any year is held. An event that is gone from intervals.icu stops being drawn ahead, and Veloq keeps its body. On a past day with an activity it is still drawn, marked **{{label activity.places.status.goneUndated}}**.

Receiving is the same with the switch on or off, and it writes nothing to intervals.icu.

## What each kind becomes

| On intervals.icu | In Veloq | Changed here | Sent from Veloq |
|---|---|---|---|
| Workout | Session | Yes | Yes |
| Race A, B or C | Race, with its letter | Yes, the letter too | Yes |
| Note | Note on its days, or the week's note | Words and days | Yes |
| Holiday | Time away across its days | Words and days | Yes |
| Sick, injured | Marked ill or injured, locked | No | Never |
| Target | Beside planned and done | No | Never |
| Season start, plan | Marker, and the plan's name on its weeks | No | Never |
| Fitness and threshold settings | One line on the day | No | Never |
| Any other kind | Its name and days | No | Never |

A kind marked "Never" is kept as received and is not altered by a send. Anything Veloq does not know is kept and not shown.

## What you can change on a received event

On a received event, **{{label weekPlan.standInMove}}**, **{{label weekPlan.standInChange}}** and **{{label weekPlan.standInHide}}** change Veloq alone. The original is kept, and **{{label weekPlan.standInOriginal}}** puts it back. These choices are stored on the phone and are in your backups.

With the switch on, a change to a received event can also go to intervals.icu. Only the fields you changed are sent, and only where intervals.icu lets you change them:

| Event | Move | Name | Words, steps, time | Delete |
|---|---|---|---|---|
| Made by Veloq | Yes | Yes | Yes | Yes |
| Your own, made on intervals.icu | Yes | Yes | Yes | Asked first |
| Made by someone else, not locked | Yes | Asked first | Asked first | Asked first |
| Locked there | No | No | No | No |
| Targets, season, plan, settings, ill or injured | No | No | No | No |

Where a send is not allowed, the change stays in Veloq and the day sheet says why, for example **{{label planExchange.line.locked}}**.

Deleting a received event on intervals.icu asks first and says it cannot be put back there. The deletion is sent {{fact plan.exchangeUndoSeconds}} seconds after the tap, so Undo is open until then. If Undo is used after it was sent, the entry returns to Veloq and goes to intervals.icu again as a new event.

## What stays in Veloq

- An entry you mark only in Veloq.
- A target, and time away that has no end yet.
- An entry on no day.
- A past entry that was not ticked when the switch was turned on.
- Anything you changed in Veloq while the switch was off, until you tick it or send it from its day sheet.
- A change to a received event, or a pairing, that intervals.icu does not take.

## Turning it on

The switch is **{{label planExchange.switch}}** in the **{{label planExchange.group}}** group of **{{label planReminder.pageTitle}}**, and it appears only with an intervals.icu account.

{{walk settings-plan-exchange}}

Turning it on opens a list headed **{{label planExchange.listTitle}}**. It holds every entry with no event on intervals.icu yet, each with a box. Past entries, entries changed while the switch was off and pairings made before today are folded under a row each, unticked. An entry already on intervals.icu, as after a restore, is joined to its event and compared, and is counted in one line.

What is sent for each entry is the day, sport, words, time, distance, steps and note. Anyone who can see that calendar on intervals.icu sees them. At most {{fact plan.exchangeDayLimit}} entries go to one day. The ones past that are refused, with the reason on the entry.

### The two permissions

**{{label planExchange.continue}}** opens one page on intervals.icu that asks for two permissions together.

| Permission | What it is for | If refused |
|---|---|---|
| Calendar writing | Sending your entries and changes | The switch stays off, with one line saying why. Nothing is sent |
| Activity writing | Sending pairings, which activity answered which entry | Entries still go. Pairings stay in Veloq, and **{{label planExchange.allow}}** asks again |

Signing in asks for read access only. A personal API key holds both permissions already and shows no page. A sign-in never asks for less than the phone already holds.

## Pairings

A pairing is your own statement that an activity answered an entry. It is sent only when the entry is on intervals.icu and the activity is there too. A pairing made before the switch, or restored, is sent only when you ticked it in the list. One that intervals.icu already has set differently is never replaced. A pairing you remove in Veloq is not removed on intervals.icu, and stays removed in Veloq.

## When both sides change

- Different fields are merged. A change on intervals.icu to a field you did not touch is pulled in, and your changed fields are sent.
- A past, paired or locked entry is never changed by a pass. Its day sheet says it changed on intervals.icu and offers **{{label planExchange.useTheirs}}**.
- When both sides changed the same field, Veloq sends yours and holds theirs. The day sheet shows both, and **{{label planExchange.useTheirs}}** or **{{label planExchange.keepMine}}** answers.
- Words that cannot be split into a note and steps again byte for byte are never rebuilt. They are held whole.
- Where intervals.icu works a field out itself, such as a time from timed steps, Veloq does not send the field and does not pull it back.

## When an event is gone from intervals.icu

An entry whose event was deleted there keeps its place in Veloq and reads **{{label planExchange.line.removedThere}}**. It is not sent again unless you choose **{{label planExchange.sendAgain}}**. More than {{fact plan.exchangeBrake}} events found gone in one pass stop the pass for them. Nothing is applied, and one item in the notification panel asks. A deletion you made yourself is counted apart and is never stopped.

## Turning it off

Turning the switch off stops every send. Veloq asks what to do with what it sent:

- **Leave them there.** The events stay on intervals.icu. Every link idles, so turning the switch on again joins and compares them and sends nothing twice.
- **Remove the ones Veloq added.** Veloq deletes those events by id and nothing else, then switches off. Events made elsewhere are never touched. The status line counts down what is left to remove. Every entry stays in Veloq either way.

## After a restore

The switch is off after a restore, on a new library and under another account. It names the account it sends to, and a backup is not an account. The links come back unconfirmed and unasked, so the first pass after a restore sends nothing and changes no event. Turn the switch on again to choose what goes.

## What is lost

| Entry | On intervals.icu |
|---|---|
| Steps with a heart rate target in beats per minute | A percentage of threshold heart rate where one is stored, else the step goes without its target |
| A target in units intervals.icu does not read | The step goes without it |
| A step that waits for a press | Words |
| A strength workout | Its sets as words. They stay sets in Veloq |
| A race's goal time | A line in the description |
| A time typed beside timed steps, or a distance beside timed steps | Not sent. intervals.icu works it out from the steps |
| A note line that reads as a step | Sent with a bullet, so it stays words |

Nothing is lost in Veloq. The entry keeps every field, and its day sheet names what did not cross.

## The one thing sent with the switch off

A recording started from a received workout sends that workout's number with its upload, so intervals.icu can pair the two. It is the only write, it needs no new permission, and it was the same in 0.4.1.

The [privacy policy](/privacy/) says the same about what leaves the phone. For the entries themselves, see [the plan screen](../../fitness/the-plan-screen/).
