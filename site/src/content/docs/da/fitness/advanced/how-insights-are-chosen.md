---
title: Hvordan indsigter vælges
description: Hvad der får et kort til at dukke op under Indsigter, hvordan kortene rangeres mod hinanden, og hvorfor nogle bliver udeladt.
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

Indsigter er en kort liste. Veloq kigger dit bibliotek igennem for ting, der er værd at sige, smider dem væk, der er forældede eller har tyndt grundlag, rangerer resten og viser de bedste få. Det hele er regler i appens motor, kørt på dine egne data. Ingen model er involveret, og intet forlader telefonen.

{{diagram insight-is-chosen}}

## Porte

Et kort skal igennem to kontroller, før det scores.

**Nyligt nok.** Begivenheden bag et kort skal være sket for nylig. Et korts vindue er {{fact insights.asked.activeWindowDays}} dage, medmindre det har sit eget:

| Kort                         | Vindue                                                                                    |
| ---------------------------- | ----------------------------------------------------------------------------------------- |
| En nylig strækningsrekord    | De seneste {{fact insights.recentPrWindowDays}} dage                                      |
| En strækning, der er ændret  | De seneste {{fact insights.sectionChangeWindowDays}} dage                                 |
| En uge mod ugen før          | Denne uge                                                                                 |
| En rekord, du kunne slå      | Konditionen krydsede gevinsten inden for de seneste {{fact insights.staleCrossingWindowDays}} dage |

En rekord, du kunne slå, tilbydes, når din kondition lige er steget {{fact insights.staleMinGainPercent}} % over sit niveau på den dag, du satte rekorden, og ikke var så langt over det for {{fact insights.staleCrossingWindowDays}} dage siden. Rekorden er højst {{fact insights.staleRecordMaxAgeDays}} dage gammel, strækningen blev sidst kørt for mindst {{fact insights.staleThresholdDays}} dage siden, og den seneste aflæsning af eFTP eller kritisk fart ligger inden for {{fact insights.staleCrossingWindowDays}} dage. Kondition, der for længst har sat sig over en gammel rekord, tilbydes ikke.

**Gentaget nok.** En tendens har brug for nok indsatser bag sig til at være en tendens. En pulstendens ved et tilsvarende tempo tager én indsats fra hver aktivitet på en strækning og sammenligner dine seneste {{fact insights.efficiencyRecentBlock}} aktiviteter der med op til {{fact insights.efficiencyBaselineBlock}} før dem, ingen mere end {{fact insights.efficiencyOldestDays}} dage gamle. Den har brug for {{fact insights.efficiencyComparisonActivities}} aktiviteter, før den giver en retning, og med færre aktiviteter, end begge blokke rummer, er blokkene mindre. En strækningsside tegner i stedet det interval, du vælger. En rekord, du kunne slå, har brug for mindst {{fact insights.staleMinTraversals}} tidligere passeringer, og en nylig strækningsrekord mindst {{fact insights.recentPrMinOutings}} ture på strækningen.

## Scoren

Hvert kort, der kommer igennem, scores. Leddene lægges sammen, og det største er kortets egen prioritet:

| Led                 | Hvad det giver                                                                                                          |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Prioritet           | {{fact insights.priorityStep}} for hvert trin, kortets prioritet ligger under seks, så den højeste prioritet scorer mest |
| Sikkerhed           | Op til {{fact insights.confidenceWeight}}, i forhold til indsatserne bag kortet                                          |
| Slags kort          | En basis for slaget, højere for en strækningsrekord og en pulstendens, lavere for en uge mod ugen før                   |
| Konkrethed          | Mere, når kortet nævner et tal, et sted og en dato, der ikke er nu, uanset sprog                                                  |
| Mod dig selv        | {{fact insights.temporalSelfBonus}} for et kort, der sammenligner dig med din egen fortid                               |
| Signal              | Mest, når ændringen ligger mellem en halv og to standardafvigelser af din egen spredning, mindre over det, intet under  |
| Strækningsrelevans  | Op til {{fact insights.rankingWeight}}, for et kort om en strækning, motoren vurderer højt                              |

Sikkerhed er antallet af indsatser divideret med det antal, hvor den slags kort er så sikkert, det kan blive, holdt til højst én. Det antal er forskelligt for hver slags kort, så en tendens over to indsatser rangerer under den samme tendens over ti. Et kort, der ingen indsatser har at tælle, som en strækning, der blev skåret om, får slet ingen sikkerhed og rangerer på sin prioritet og slags.

### Strækningsrelevans

En strækningsrelevans blander fire ting. Aktualitet tæller mest: den falder med dagene siden strækningen sidst blev kørt, med en tidskonstant på omkring seks måneder. Fremgang kommer dernæst, medianen af dine tre seneste indsatser mod de tre før, hvor ingen tæller, hvis den er mere end {{fact routes.trendReachDays}} dage ældre end den seneste, og arket nævner den måned, sammenligningen går tilbage til. Usædvanlighed er, hvor langt din seneste indsats ligger fra din sædvanlige, og engagement er, hvor ofte du kører strækningen i forhold til din mest kørte. Arket for et strækningskort viser dem under **{{label insights.ranking.title}}**: {{label insights.ranking.recency.label}}, {{label insights.ranking.improvement.label}}, {{label insights.ranking.anomaly.label}} og {{label insights.ranking.engagement.label}}.

## Hvad der bliver beholdt

Listen beholder højst {{fact insights.maxTotal}} kort. Højst {{fact insights.maxPerCategory}} af én slags beholdes, med plads til en tredje strækningsrekord. Højst {{fact insights.sectionStories}} strækningshistorier vises i alt, og en historie om en strækning, som en nylig rekord eller en stærkere historie allerede dækker, udelades. Hvis en slags har en tilbagegang i sine pladser og en fremgang venter udenfor dem, tager fremgangen tilbagegangens plads.

## At se, hvad der blev udeladt

Efter hver synkronisering gemmer Veloq, hvilke kort listen viste, og hvilke den udelod, og hvilken regel der udelod hvert. Et udeladt kort står i **{{label backgroundJobs.log.title}}** med reglen ved siden af. Kort, der blev vist, står med, når du slår de stille poster til. En backup rummer disse rækker, og at logge ud rydder dem.

## Hvornår et kort dukker op

Nogle af udløserne er rene tærskler:

- Konditionsmilepæl: din estimerede FTP stiger med {{fact insights.ftpRiseWatts}} watt eller falder med {{fact insights.ftpFallWatts}} mod en aflæsning 30 til 112 dage tidligere. Kortet dateres efter den dag, aflæsningen krydsede sin tærskel, og forlader listen efter 28 dage. For løb og svømning tæller enhver stigning ud over tempoets dødbånd, eller et fald på {{fact insights.paceFallPercent}} procent.
- Strækningsrekord: en ny bedste tid på en strækning. Rækken siger, hvor mange indsatser den er den hurtigste af, og nævner måned og år for den bedste, den slog, når den blev sat for over et år siden. En ruterekord kræver tre forsøg.
- Uge mod ugen før: ændringen når {{fact insights.volumeChangePercent}} procent.
- Pulstendens: kræver en ændring på mere end {{fact insights.efficiencyMargins}} gange sit 95-procentsinterval, mere end {{fact insights.efficiencyChangePercent}} procent af din gennemsnitspuls og mindst {{fact insights.efficiencyMinHrChangeBpm}} slag i minuttet, når den er afrundet. Den tæller kun som ny, når en aktivitet er landet på strækningen inden for de seneste {{fact insights.efficiencyNewClaimDays}} dage, og den samme ændring ikke allerede var der {{fact insights.efficiencyNewClaimDays}} dage tidligere. Pulstendenser sorteres efter styrken af deres belæg, uanset hvilken vej de peger.
- Pulsvariabilitet: læses over de seneste {{fact insights.hrvWindowDays}} dage, og den siger altid noget, også at der ikke er nogen tydelig ændring.
- Styrke: en måned med mindst {{fact insights.strengthMinSets}} vægtede sæt. [Styrketal](../strength-figures/) siger, hvordan en balance eller en progression læses.

Arket for ethvert kort har **{{label insights.howCalculated}}**, som giver metoden bag det kort.

{{walk insight-sheet}}
