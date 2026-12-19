---
title: How insights are chosen
description: What makes a card appear on Insights, how the cards are ranked against each other, and why some are left out.
sidebar:
  order: 5
claims:
  - says: Insights are chosen by rules in the app from your own library, with no model and no server.
    proof: src/features/insights/lib/rules.ts
  - says: A card's triggering event must be recent enough, and the age limit differs by card.
    proof: src/features/insights/lib/rules.ts#passesRecency
  - says: Some cards need a minimum number of efforts before they speak.
    proof: src/features/insights/lib/rules.ts#passesRepetition
  - says: A heart rate trend needs a number of efforts before it gives a direction, and a change over a share of mean heart rate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/derivations.rs#MIN_EFFICIENCY_DIRECTION_EFFORTS
  - says: A card's score is the sum of its priority, confidence, card kind, specificity, self comparison, signal and section terms.
    proof: src/features/insights/lib/rules.ts#scoreInsight
  - says: Specificity gives credit for a number, a place and a date other than now.
    proof: src/features/insights/lib/rules.ts#specificityScore
  - says: Signal gives credit for a move between half and two standard deviations, and less above that.
    proof: src/features/insights/lib/rules.ts#signalScore
  - says: Confidence is the observations behind a card over the number at which that kind of card is as sure as it gets, up to one.
    proof: src/features/insights/lib/config.ts#confidenceFrom
  - says: A card that compares you with yourself earns a bonus.
    proof: src/features/insights/lib/rules.ts#temporalSelfScore
  - says: A section's relevance is a weighted blend of recency, improvement, unusualness and engagement.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/ranking.rs#compose
  - says: Recency falls off with the days since the section was last ridden.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/ranking.rs#recency_score
  - says: The total and the number per kind of card are capped, and an improvement waiting outside a kind's slots takes the place of a decline inside them.
    proof: src/features/insights/lib/rules.ts#applyMixAndCap
  - says: A card for a fitness milestone appears when estimated FTP rises or falls by enough over thirty days.
    proof: src/features/insights/lib/config.ts#INSIGHTS_CONFIG
  - says: A week against last week appears when the change reaches a share.
    proof: src/features/insights/lib/config.ts#isMaterialVolumeChange
  - says: A heart rate variability card is always given, including when the week shows no clear change.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness.rs#HRV_WORTHWHILE_SPREADS
  - says: The strength cards need a month with a number of weighted sets.
    proof: src/features/insights/generators/strength.ts
  - says: The sheet for a section card shows its ranking terms.
    proof: src/features/insights/lib/aboutCopy.ts
---

Insights is a short list. Veloq looks at your library for things worth saying, throws out the ones that are stale or thinly supported, ranks what is left, and shows the best few. All of it is rules in the app, run on your own data. No model is involved and nothing leaves the phone.

{{diagram insight-is-chosen}}

## Gates

A card has to pass two checks before it is scored.

**Recent enough.** The event behind a card must have happened lately. A card's window is {{fact insights.asked.activeWindowDays}} days unless it has its own:

| Card                     | Window                                                                            |
| ------------------------ | --------------------------------------------------------------------------------- |
| A recent section record  | The last {{fact insights.asked.recentPrWindowDays}} days                          |
| A section that changed   | The last {{fact insights.asked.sectionChangeWindowDays}} days                     |
| A week against last week | This week                                                                         |
| A record you could beat  | At least {{fact insights.asked.staleThresholdDays}} days old, with no upper limit |

A record you could beat runs the other way on purpose: the longer you have left it, the more it is worth suggesting.

**Repeated enough.** A trend needs enough efforts behind it to be a trend. A heart rate trend at a matched pace needs {{fact insights.efficiencyDirectionEfforts}} efforts before it gives a direction, a record you could beat at least {{fact insights.asked.staleMinTraversals}} past passes, and a recent section record at least {{fact insights.asked.recentPrMinOutings}} outings on the section.

## The score

Each card that passes is scored. The terms add up, and the biggest is a card's own priority:

| Term              | What it gives                                                                                                        |
| ----------------- | -------------------------------------------------------------------------------------------------------------------- |
| Priority          | {{fact insights.priorityStep}} for each step the card's priority sits below six, so the highest priority scores most |
| Confidence        | Up to {{fact insights.confidenceWeight}}, in proportion to the efforts behind the card                               |
| Kind of card      | A base for the kind, higher for a section record and a heart rate trend, lower for a week against last week          |
| Specificity       | More when the card names a number, a place and a date other than now                                                 |
| Against yourself  | {{fact insights.temporalSelfBonus}} for a card that compares you with your own past                                  |
| Signal            | Most when the move is between half and two standard deviations of your own spread, less above that, nothing below    |
| Section relevance | Up to {{fact insights.rankingWeight}}, for a card about a section the engine rates highly                            |

Confidence is the number of efforts divided by the number at which that kind of card is as sure as it gets, held at one. That number differs by kind of card, so a trend over two efforts ranks under the same trend over ten. A card that has no efforts to count, such as a section that was re-cut, takes no confidence at all and ranks on its priority and kind.

### Section relevance

A section's relevance blends four things. Recency counts most: it falls away with the days since the section was last ridden, with a time constant of about six months. Improvement comes next, the median of your last three efforts against the three before. Unusualness is how far your latest effort sits from your usual, and engagement is how often you ride the section against your most ridden one. The sheet for a section card lists them under **{{label insights.ranking.title}}**: {{label insights.ranking.recency.label}}, {{label insights.ranking.improvement.label}}, {{label insights.ranking.anomaly.label}} and {{label insights.ranking.engagement.label}}.

## What is kept

The list keeps at most {{fact insights.maxTotal}} cards. No more than {{fact insights.maxPerCategory}} of one kind are kept, with room for a third section record. At most {{fact insights.sectionStories}} section stories appear in all. If a kind has a decline in its slots and an improvement waiting outside them, the improvement takes the decline's place.

## When a card appears

Some of the triggers are plain thresholds:

- Fitness milestone: your estimated FTP rises by {{fact insights.ftpRiseWatts}} watts or falls by {{fact insights.ftpFallWatts}} over thirty days. For running and swimming, any gain past the pace deadband counts, or a loss of {{fact insights.paceFallPercent}} per cent.
- Week against last week: the change reaches {{fact insights.volumeChangePercent}} per cent.
- Heart rate trend: needs a change of at least {{fact insights.efficiencyChangePercent}} per cent of your mean heart rate, and at least {{fact insights.asked.efficiencyMinHrChangeBpm}} bpm once rounded.
- Heart rate variability: read over the last {{fact insights.asked.hrvWindowDays}} days, and it always says something, including that there is no clear change.
- Strength: a month with at least {{fact insights.strengthMinSets}} weighted sets. [Strength figures](../strength-figures/) says how a balance or a progression is read.

The sheet for any card has **{{label insights.howCalculated}}**, which gives the method behind that card.

{{walk insight-sheet}}
