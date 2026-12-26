---
title: Wie Insights ausgewählt werden
description: Was eine Karte in Insights erscheinen lässt, wie die Karten gegeneinander gewertet werden und warum manche fehlen.
sidebar:
  order: 5
translatedFrom: 38a0e1f0e61a1960e74d8ecee1d5c799e91a855b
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

Insights ist eine kurze Liste. Veloq sucht in deiner Bibliothek nach Dingen, die es wert sind, gesagt zu werden, wirft die veralteten oder dünn belegten weg, wertet den Rest und zeigt die besten wenigen. Alles davon sind Regeln in der Engine der App, angewendet auf deine eigenen Daten. Es ist kein Modell beteiligt, und nichts verlässt das Telefon.

{{diagram insight-is-chosen}}

## Hürden

Eine Karte muss zwei Prüfungen bestehen, bevor sie gewertet wird.

**Aktuell genug.** Das Ereignis hinter einer Karte muss kürzlich passiert sein. Das Zeitfenster einer Karte beträgt {{fact insights.asked.activeWindowDays}} Tage, sofern sie kein eigenes hat:

| Karte                                | Zeitfenster                                                                                                    |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| Ein jüngster Abschnittsrekord        | Die letzten {{fact insights.recentPrWindowDays}} Tage                                                          |
| Ein Abschnitt, der sich änderte      | Die letzten {{fact insights.sectionChangeWindowDays}} Tage                                                     |
| Diese Woche gegen letzte             | Diese Woche                                                                                                    |
| Ein Rekord, den du schlagen könntest | Die Fitness hat den Zuwachs innerhalb der letzten {{fact insights.staleCrossingWindowDays}} Tage überschritten |

Ein Rekord, den du schlagen könntest, wird angeboten, wenn deine Fitness gerade um {{fact insights.staleMinGainPercent}} % über ihr Niveau an dem Tag gestiegen ist, an dem du den Rekord aufgestellt hast, und vor {{fact insights.staleCrossingWindowDays}} Tagen noch nicht so weit darüber lag. Der Rekord ist höchstens {{fact insights.staleRecordMaxAgeDays}} Tage alt, der Abschnitt wurde zuletzt vor mindestens {{fact insights.staleThresholdDays}} Tagen gemacht, und der neueste Wert für eFTP oder kritische Geschwindigkeit liegt innerhalb von {{fact insights.staleCrossingWindowDays}} Tagen. Eine Fitness, die sich vor langer Zeit über einem alten Rekord eingependelt hat, wird nicht angeboten.

**Oft genug wiederholt.** Ein Trend braucht genug Leistungen hinter sich, um ein Trend zu sein. Ein Herzfrequenztrend bei gleichem Tempo nimmt von jeder Aktivität auf einem Abschnitt eine Leistung und vergleicht deine letzten {{fact insights.efficiencyRecentBlock}} Aktivitäten dort mit bis zu {{fact insights.efficiencyBaselineBlock}} davor, keine davon älter als {{fact insights.efficiencyOldestDays}} Tage. Er braucht {{fact insights.efficiencyComparisonActivities}} Aktivitäten, bevor er eine Richtung nennt, und wenn es weniger Aktivitäten gibt, als beide Blöcke fassen, sind die Blöcke kleiner. Die Seite eines Abschnitts zeichnet stattdessen den Bereich, den du wählst. Ein Rekord, den du schlagen könntest, braucht mindestens {{fact insights.staleMinTraversals}} frühere Durchläufe, ein jüngster Abschnittsrekord mindestens {{fact insights.recentPrMinOutings}} Ausfahrten auf dem Abschnitt.

## Die Wertung

Jede Karte, die besteht, wird gewertet. Die Terme addieren sich, und der größte ist die eigene Priorität einer Karte:

| Term                    | Was er gibt                                                                                                                                          |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Priorität               | {{fact insights.priorityStep}} für jede Stufe, die die Priorität der Karte unter sechs liegt, sodass die höchste Priorität am meisten wertet         |
| Konfidenz               | Bis zu {{fact insights.confidenceWeight}}, im Verhältnis zu den Leistungen hinter der Karte                                                          |
| Art der Karte           | Eine Grundlage für die Art, höher für einen Abschnittsrekord und einen Herzfrequenztrend, niedriger für Diese Woche gegen letzte                     |
| Konkretheit             | Mehr, wenn die Karte eine Zahl, einen Ort und ein anderes Datum als jetzt nennt, in welcher Sprache sie auch gelesen wird                            |
| Gegen dich selbst       | {{fact insights.temporalSelfBonus}} für eine Karte, die dich mit deiner eigenen Vergangenheit vergleicht                                             |
| Signal                  | Am meisten, wenn die Veränderung zwischen einer halben und zwei Standardabweichungen deiner eigenen Streuung liegt, weniger darüber, nichts darunter |
| Relevanz des Abschnitts | Bis zu {{fact insights.rankingWeight}}, für eine Karte über einen Abschnitt, den die Engine hoch bewertet                                            |

Die Konfidenz ist die Zahl der Leistungen geteilt durch die Zahl, bei der diese Art von Karte so sicher ist, wie sie nur sein kann, gedeckelt bei eins. Diese Zahl ist je nach Art der Karte verschieden, deshalb rangiert ein Trend über zwei Leistungen unter demselben Trend über zehn. Eine Karte, die keine Leistungen zu zählen hat, etwa ein neu geschnittener Abschnitt, bekommt gar keine Konfidenz und rangiert nach Priorität und Art.

### Relevanz des Abschnitts

Die Relevanz eines Abschnitts mischt vier Dinge. Die Aktualität zählt am meisten: Sie fällt mit den Tagen seit der letzten Fahrt auf dem Abschnitt ab, mit einer Zeitkonstante von etwa sechs Monaten. Die Verbesserung kommt als Nächstes, der Median deiner letzten drei Leistungen gegen die drei davor, wobei keine mehr als {{fact routes.trendReachDays}} Tage älter als die neueste zählt, und das Blatt nennt den Monat, bis zu dem der Vergleich zurückreicht. Die Ungewöhnlichkeit ist, wie weit deine letzte Leistung von deiner üblichen entfernt liegt, und das Engagement ist, wie oft du den Abschnitt fährst im Vergleich zu deinem meistgefahrenen. Das Blatt einer Abschnittskarte listet sie unter **{{label insights.ranking.title}}** auf: {{label insights.ranking.recency.label}}, {{label insights.ranking.improvement.label}}, {{label insights.ranking.anomaly.label}} und {{label insights.ranking.engagement.label}}.

## Was bleibt

Die Liste behält höchstens {{fact insights.maxTotal}} Karten. Von einer Art bleiben nicht mehr als {{fact insights.maxPerCategory}}, mit Platz für einen dritten Abschnittsrekord. Insgesamt erscheinen höchstens {{fact insights.sectionStories}} Abschnittsgeschichten, und eine Geschichte über einen Abschnitt, den schon ein neuer Rekord oder eine stärkere Geschichte abdeckt, fällt weg. Hat eine Art einen Rückgang in ihren Plätzen und wartet außerhalb davon eine Verbesserung, nimmt die Verbesserung den Platz des Rückgangs ein.

## Sehen, was ausgelassen wurde

Nach jedem Sync speichert Veloq, welche Karten die Liste gezeigt und welche sie ausgelassen hat, und die Regel, die jede ausgelassen hat. Eine ausgelassene Karte erscheint im **{{label backgroundJobs.log.title}}** mit der Regel daneben. Karten, die gezeigt wurden, werden aufgelistet, sobald du die stillen Einträge einschaltest. Ein Backup trägt diese Zeilen, und das Abmelden leert sie.

## Wann eine Karte erscheint

Manche der Auslöser sind schlichte Schwellen:

- Fitness-Meilenstein: Deine geschätzte FTP steigt um {{fact insights.ftpRiseWatts}} Watt oder fällt um {{fact insights.ftpFallWatts}} gegenüber einem Wert von vor 30 bis 112 Tagen. Die Karte trägt das Datum des Tages, an dem der Wert seine Schwelle überschritt, und verschwindet nach 28 Tagen. Beim Laufen und Schwimmen zählt jeder Zuwachs über die Tempo-Toleranz hinaus oder ein Verlust von {{fact insights.paceFallPercent}} Prozent.
- Abschnittsrekord: eine neue Bestzeit auf einem Abschnitt. Die Zeile sagt, von wie vielen Leistungen sie die schnellste ist, und nennt Monat und Jahr der geschlagenen Bestzeit, wenn die vor mehr als einem Jahr aufgestellt wurde. Ein Routenrekord braucht drei Versuche.
- Diese Woche gegen letzte: Die Veränderung erreicht {{fact insights.volumeChangePercent}} Prozent.
- Herzfrequenztrend: braucht eine Veränderung von mehr als dem {{fact insights.efficiencyMargins}}-Fachen ihres 95-Prozent-Intervalls, mehr als {{fact insights.efficiencyChangePercent}} Prozent deiner mittleren Herzfrequenz und gerundet mindestens {{fact insights.efficiencyMinHrChangeBpm}} bpm. Er zählt nur dann als neu, wenn in den letzten {{fact insights.efficiencyNewClaimDays}} Tagen eine Aktivität auf dem Abschnitt gelandet ist und dieselbe Veränderung {{fact insights.efficiencyNewClaimDays}} Tage zuvor noch nicht da war. Herzfrequenztrends werden nach der Stärke ihrer Belege geordnet, in welche Richtung sie auch zeigen.
- Herzfrequenzvariabilität: über die letzten {{fact insights.hrvWindowDays}} Tage gelesen, und sie sagt immer etwas, auch dass es keine klare Veränderung gibt.
- Kraft: ein Monat mit mindestens {{fact insights.strengthMinSets}} gewichteten Sätzen. [Kraftwerte](../strength-figures/) sagt, wie eine Ausgewogenheit oder eine Progression gelesen wird.

Das Blatt jeder Karte hat **{{label insights.howCalculated}}**, das die Methode hinter dieser Karte nennt.

{{walk insight-sheet}}
