---
title: The Insights tab
description: What the cards on Insights are, why these ones and not others, and what to do when one surprises you.
sidebar:
  order: 8
claims:
  - says: Insights are chosen by rules in the app from your own library, with no model and no server.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#rank
  - says: The Insights tab has an About insights button whose text changes with the sub-tab.
    proof: src/features/insights/lib/aboutCopy.ts
  - says: The total and the number per kind of card are capped.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#MAX_TOTAL
  - says: A card for a fitness milestone compares the latest estimated FTP with a reading 30 to 112 days earlier, is dated by the day the reading cleared its threshold, and leaves after 28 days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations/pooled/trends.rs#INSIGHT_STEP_LIFE_DAYS
  - says: A route record needs three attempts.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#MIN_ROUTE_RECORD_ATTEMPTS
  - says: Given enough readings, a heart rate variability card is always shown, including when the week shows no clear change.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#HRV_WORTHWHILE_SPREADS
  - says: Heart rate at a matched pace compares your most recent activities on a section with the ones before them, and needs a number of activities before it gives a direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations.rs#EFFICIENCY_COMPARISON_MIN
  - says: The sheet for a section card shows its ranking terms.
    proof: src/features/insights/lib/aboutCopy.ts
---

**{{label insights.title}}** is a short list of things worth knowing about your training this week. It is not a feed. There are few cards, and each one says what it saw and shows its working.

{{walk tab-insights}}

Everything on it is worked out by fixed rules on your own phone. There is no model guessing at you and no server watching. A rule either fires or it does not.

## At the top

The head of the list shows your planned workout for today, or for tomorrow when today has none, and your own plan lines for the day. Under the workout it also counts the section records you set this week. Your form and its zone are on the Fitness page and the Feed. A small **{{label insights.beta}}** badge in the corner is still on the tab, because the cards are still being tuned.

## The cards

You will see some of these, depending on what you have done:

- **A section record:** a new best on a section you have ridden or run at least three times. The row says how many efforts it is the fastest of, and names the month and year of the best it beat when that was set over a year ago. A route record also needs three attempts.
- **Heart rate at a matched pace:** on a section you do often, whether your heart rate for the same effort has moved, from your last few activities there against the ones before them. The card says which activities it compared. It needs a good run of activities before it says which way, and says nothing when the change is small.
- **Fitness has risen since your record:** a record you set a while ago, on a day you were less fit than today.
- **A fitness milestone:** your estimated FTP, or your critical speed, has moved enough to mention, against a reading from 30 to 112 days earlier. The card is dated by the day the reading crossed its threshold and leaves after 28 days.
- **HRV:** how this week sits against last. Once there are enough readings in the week, this card always gives an answer, and "no clear change" is a fair one.
- **This week against last:** when the difference is big enough to matter.
- **A section trend or a route card:** you are getting faster or slower on a stretch you keep returning to.
- **A section changed:** the detector re-cut, split, merged, dissolved or replaced one of your sections in the last two weeks, or a route merged away or dissolved. The card says what moved and, when it knows, why, and opens that entry in the history. Tiny re-cuts and first detections stay out.
- **Strength balance and strength progression:** see [Strength and the muscle map](../strength-and-the-muscle-map/).

## Why these ones

Not every card that fires is shown. Each is scored on how recent it is, how many efforts stand behind it, whether it names a number, a place and a date, and whether it compares you with yourself. The best few win, and no one kind fills the list. A day with nothing to say shows few cards. That is on purpose.

Tap a card for the figure, its history and its supporting data. **{{label insights.howCalculated}}** shows the method, and a section card also shows its ranking terms, such as **{{label insights.ranking.recency.label}}** and **{{label insights.ranking.improvement.label}}**. **{{label insights.aboutTitle}}** in the header explains the tab you are on.

## Four sub-tabs

**{{label insights.title}}** shares the tab with **{{label insights.strength}}** (once your library holds strength work), **{{label trainingScreen.routes}}** and **{{label trainingScreen.sections}}** (while route matching is on).

[How insights are chosen](../advanced/how-insights-are-chosen/) gives the scoring.
