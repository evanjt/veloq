---
title: How insights are chosen
description: What makes a card appear on Insights, how the cards are ranked against each other, and why some are left out.
sidebar:
  order: 5
claims:
  - says: Insights are chosen by rules in the app's engine from your own library, with no model and no server.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#rank
  - says: The section trend card counts the sections that got faster and slower, and lists the faster ones first by their gain, then the unchanged ones, then the slower ones by their loss.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/section_trend.rs#by_relative_change
  - says: One route with a recent record or a trend gets a card of its own, and two or more share one card that counts them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/route.rs#candidate
  - says: A section that changed is named once, by its newest change, and only so many changed sections are named at a time.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/section_changed.rs#LIMIT
  - says: A card's triggering event must be recent enough, and the age limit differs by card.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#window_days
  - says: Some cards need a minimum number of efforts before they speak.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/efficiency.rs#MIN_EFFORTS
  - says: A heart rate trend compares a section's most recent activities with the ones before them, needs a number of activities before it gives a direction, and a change past its margin and over a share of mean heart rate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations.rs#efficiency_claim
  - says: A card's score is the sum of its priority, confidence, card kind, specificity, self comparison, signal and section terms.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#score
  - says: Specificity gives credit for a number, a place and a date other than now, read from what the card says rather than its words, so a card ranks the same in every language.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#specificity
  - says: Signal gives credit for a move between half and two standard deviations, and less above that.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#signal
  - says: Confidence is the observations behind a card over the number at which that kind of card is as sure as it gets, up to one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/mod.rs#confidence_from
  - says: A card that compares you with yourself earns a bonus.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#temporal_self
  - says: A section's relevance is a weighted blend of recency, improvement, unusualness and engagement.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/ranking/pooled.rs#compose
  - says: Recency falls off with the days since the section was last ridden.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/ranking.rs#recency_score
  - says: The total and the number per kind of card are capped, and an improvement waiting outside a kind's slots takes the place of a decline inside them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#MAX_TOTAL
  - says: A section story about a section a recent record or a stronger story already covers is left out.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#COVERED_BY_STORY
  - says: A card for a fitness milestone compares the latest estimated FTP with a reading 30 to 112 days earlier, is dated by the day the reading cleared its threshold, and leaves after 28 days.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations/pooled/trends.rs#INSIGHT_STEP_LIFE_DAYS
  - says: A route record needs three attempts.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/records.rs#MIN_ROUTE_RECORD_ATTEMPTS
  - says: A week against last week appears when the change reaches a share.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/period_comparison.rs#is_material
  - says: A heart rate variability card is always given, including when the week shows no clear change.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#HRV_WORTHWHILE_SPREADS
  - says: The strength cards need a month with a number of weighted sets.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/strength.rs#MIN_SETS
  - says: The sheet for a section card shows its ranking terms.
    proof: src/features/insights/lib/aboutCopy.ts
---

Insights is a short list. Veloq looks at your library for things worth saying, throws out the ones that are stale or thinly supported, ranks what is left, and shows the best few. All of it is rules in the app's engine, run on your own data. No model is involved and nothing leaves the phone.

{{diagram insight-is-chosen}}

## Gates

A card has to pass two checks before it is scored.

**Recent enough.** The event behind a card must have happened lately. A card's window is {{fact insights.asked.activeWindowDays}} days unless it has its own:

| Card                     | Window                                                                                  |
| ------------------------ | --------------------------------------------------------------------------------------- |
| A recent section record  | The last {{fact insights.recentPrWindowDays}} days                                      |
| A section that changed   | The last {{fact insights.sectionChangeWindowDays}} days                                 |
| A week against last week | This week                                                                               |
| A record you could beat  | Fitness crossed the gain within the last {{fact insights.staleCrossingWindowDays}} days |

A record you could beat is offered when your fitness has just risen {{fact insights.staleMinGainPercent}} % above its level on the day you set the record, and was not that far above it {{fact insights.staleCrossingWindowDays}} days ago. The record is at most {{fact insights.staleRecordMaxAgeDays}} days old, the section was last done at least {{fact insights.staleThresholdDays}} days ago, and the latest eFTP or critical speed reading is within {{fact insights.staleCrossingWindowDays}} days. Fitness that settled above an old record long ago is not offered.

**Repeated enough.** A trend needs enough efforts behind it to be a trend. A heart rate trend at a matched pace takes one effort from each activity on a section, and compares your last {{fact insights.efficiencyRecentBlock}} activities there with up to {{fact insights.efficiencyBaselineBlock}} before them, none more than {{fact insights.efficiencyOldestDays}} days old. It needs {{fact insights.efficiencyComparisonActivities}} activities before it gives a direction, and with fewer activities than both blocks hold, the blocks are smaller. A section page draws the range you choose instead. A record you could beat needs at least {{fact insights.staleMinTraversals}} past passes, and a recent section record at least {{fact insights.recentPrMinOutings}} outings on the section.

## The score

Each card that passes is scored. The terms add up, and the biggest is a card's own priority:

| Term              | What it gives                                                                                                        |
| ----------------- | -------------------------------------------------------------------------------------------------------------------- |
| Priority          | {{fact insights.priorityStep}} for each step the card's priority sits below six, so the highest priority scores most |
| Confidence        | Up to {{fact insights.confidenceWeight}}, in proportion to the efforts behind the card                               |
| Kind of card      | A base for the kind, higher for a section record and a heart rate trend, lower for a week against last week          |
| Specificity       | More when the card names a number, a place and a date other than now, whatever language it is read in                |
| Against yourself  | {{fact insights.temporalSelfBonus}} for a card that compares you with your own past                                  |
| Signal            | Most when the move is between half and two standard deviations of your own spread, less above that, nothing below    |
| Section relevance | Up to {{fact insights.rankingWeight}}, for a card about a section the engine rates highly                            |

Confidence is the number of efforts divided by the number at which that kind of card is as sure as it gets, held at one. That number differs by kind of card, so a trend over two efforts ranks under the same trend over ten. A card that has no efforts to count, such as a section that was re-cut, takes no confidence at all and ranks on its priority and kind.

### Section relevance

A section's relevance blends four things. Recency counts most: it falls away with the days since the section was last ridden, with a time constant of about six months. Improvement comes next, the median of your last three efforts against the three before, counting none more than {{fact routes.trendReachDays}} days older than the latest, and the sheet names the month the comparison goes back to. Unusualness is how far your latest effort sits from your usual, and engagement is how often you ride the section against your most ridden one. The sheet for a section card lists them under **{{label insights.ranking.title}}**: {{label insights.ranking.recency.label}}, {{label insights.ranking.improvement.label}}, {{label insights.ranking.anomaly.label}} and {{label insights.ranking.engagement.label}}.

## What is kept

The list keeps at most {{fact insights.maxTotal}} cards. No more than {{fact insights.maxPerCategory}} of one kind are kept, with room for a third section record. At most {{fact insights.sectionStories}} section stories appear in all, and a story about a section a recent record or a stronger story already covers is left out. If a kind has a decline in its slots and an improvement waiting outside them, the improvement takes the decline's place.

## Seeing what was left out

After each sync, Veloq stores which cards the list showed and which it left out, and the rule that left each one out. A card left out appears in the **{{label backgroundJobs.log.title}}** with the rule beside it. Cards that were shown are listed once you turn on the quiet entries. A backup carries these rows and signing out clears them.

## When a card appears

Some of the triggers are plain thresholds:

- Fitness milestone: your estimated FTP rises by {{fact insights.ftpRiseWatts}} watts or falls by {{fact insights.ftpFallWatts}} against a reading 30 to 112 days earlier. The card is dated by the day the reading crossed its threshold and leaves after 28 days. For running and swimming, any gain past the pace deadband counts, or a loss of {{fact insights.paceFallPercent}} per cent.
- Section record: a new best on a section. The row says how many efforts it is the fastest of, and names the month and year of the best it beat when that was set over a year ago. A route record needs three attempts.
- Week against last week: the change reaches {{fact insights.volumeChangePercent}} per cent.
- Heart rate trend: needs a change of more than {{fact insights.efficiencyMargins}} times its 95 per cent interval, more than {{fact insights.efficiencyChangePercent}} per cent of your mean heart rate, and at least {{fact insights.efficiencyMinHrChangeBpm}} bpm once rounded. It counts as new only when an activity landed on the section in the last {{fact insights.efficiencyNewClaimDays}} days and the same change was not already there {{fact insights.efficiencyNewClaimDays}} days earlier. Heart rate trends are ordered by the strength of their evidence, whichever way they point.
- Heart rate variability: read over the last {{fact insights.hrvWindowDays}} days, and it always says something, including that there is no clear change.
- Strength: a month with at least {{fact insights.strengthMinSets}} weighted sets. [Strength figures](../strength-figures/) says how a balance or a progression is read.

The sheet for any card has **{{label insights.howCalculated}}**, which gives the method behind that card.

{{walk insight-sheet}}
