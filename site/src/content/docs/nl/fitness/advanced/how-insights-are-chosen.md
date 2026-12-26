---
title: Hoe inzichten worden gekozen
description: Wat een kaart op Inzichten laat verschijnen, hoe de kaarten tegen elkaar worden gerangschikt en waarom sommige wegblijven.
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

Inzichten is een korte lijst. Veloq zoekt in je bibliotheek naar dingen die het zeggen waard zijn, gooit weg wat verouderd is of te dun onderbouwd, rangschikt de rest en toont de beste paar. Het zijn allemaal regels in de engine van de app, toegepast op je eigen gegevens. Er is geen model bij betrokken en er verlaat niets de telefoon.

{{diagram insight-is-chosen}}

## Poorten

Een kaart moet twee controles halen voordat hij een score krijgt.

**Recent genoeg.** De gebeurtenis achter een kaart moet onlangs zijn gebeurd. Het venster van een kaart is {{fact insights.asked.activeWindowDays}} dagen, tenzij hij een eigen heeft:

| Kaart                    | Venster                                                                           |
| ------------------------ | --------------------------------------------------------------------------------- |
| Een recent sectierecord  | De laatste {{fact insights.recentPrWindowDays}} dagen                             |
| Een sectie die veranderde | De laatste {{fact insights.sectionChangeWindowDays}} dagen                       |
| Een week tegenover vorige week | Deze week                                                                   |
| Een record dat je kunt verbeteren | Fitness haalde de winst binnen de laatste {{fact insights.staleCrossingWindowDays}} dagen |

Een record dat je kunt verbeteren wordt aangeboden als je fitness net {{fact insights.staleMinGainPercent}} % boven het niveau van de dag van je record is gestegen, en {{fact insights.staleCrossingWindowDays}} dagen geleden nog niet zo ver erboven zat. Het record is hooguit {{fact insights.staleRecordMaxAgeDays}} dagen oud, de sectie is minstens {{fact insights.staleThresholdDays}} dagen geleden voor het laatst gedaan, en de laatste eFTP- of kritieke-snelheidsmeting ligt binnen {{fact insights.staleCrossingWindowDays}} dagen. Fitness die al lang boven een oud record staat, wordt niet aangeboden.

**Vaak genoeg herhaald.** Een trend heeft genoeg inspanningen nodig om een trend te zijn. Een hartslagtrend bij gelijk tempo neemt één inspanning van elke activiteit op een sectie, en vergelijkt je laatste {{fact insights.efficiencyRecentBlock}} activiteiten daar met maximaal {{fact insights.efficiencyBaselineBlock}} ervoor, geen van allen ouder dan {{fact insights.efficiencyOldestDays}} dagen. Het heeft {{fact insights.efficiencyComparisonActivities}} activiteiten nodig voor het een richting geeft, en met minder activiteiten dan beide blokken bevatten worden de blokken kleiner. Een sectiepagina tekent in plaats daarvan het bereik dat je kiest. Een record dat je kunt verbeteren heeft minstens {{fact insights.staleMinTraversals}} eerdere passages nodig, en een recent sectierecord minstens {{fact insights.recentPrMinOutings}} ritten op de sectie.

## De score

Elke kaart die erdoor komt krijgt een score. De termen worden opgeteld, en de grootste is de eigen prioriteit van een kaart:

| Term              | Wat het geeft                                                                                                        |
| ----------------- | -------------------------------------------------------------------------------------------------------------------- |
| Prioriteit        | {{fact insights.priorityStep}} voor elke stap die de prioriteit van de kaart onder zes ligt, dus de hoogste prioriteit scoort het meest |
| Zekerheid         | Tot {{fact insights.confidenceWeight}}, in verhouding tot de inspanningen achter de kaart                            |
| Soort kaart       | Een basis voor het soort, hoger voor een sectierecord en een hartslagtrend, lager voor een week tegenover vorige week |
| Specificiteit     | Meer als de kaart een getal, een plek en een andere datum dan nu noemt, in welke taal hij ook wordt gelezen          |
| Tegenover jezelf  | {{fact insights.temporalSelfBonus}} voor een kaart die je met je eigen verleden vergelijkt                           |
| Signaal           | Het meest als de verandering tussen een half en twee standaardafwijkingen van je eigen spreiding ligt, minder daarboven, niets daaronder |
| Sectierelevantie  | Tot {{fact insights.rankingWeight}}, voor een kaart over een sectie die de engine hoog waardeert                     |

Zekerheid is het aantal inspanningen gedeeld door het aantal waarop dat soort kaart zo zeker is als het wordt, begrensd op één. Dat aantal verschilt per soort kaart, dus een trend over twee inspanningen rangschikt onder dezelfde trend over tien. Een kaart zonder inspanningen om te tellen, zoals een sectie die opnieuw is getekend, krijgt helemaal geen zekerheid en rangschikt op zijn prioriteit en soort.

### Sectierelevantie

De relevantie van een sectie mengt vier dingen. Recentheid telt het zwaarst: ze neemt af met de dagen sinds de sectie voor het laatst is gereden, met een tijdconstante van ongeveer zes maanden. Verbetering komt daarna: de mediaan van je laatste drie inspanningen tegenover de drie ervoor, waarbij er geen meer dan {{fact routes.trendReachDays}} dagen ouder is dan de laatste, en het blad noemt de maand tot waar de vergelijking teruggaat. Ongewoonheid is hoever je laatste inspanning van je gebruikelijke ligt, en betrokkenheid is hoe vaak je de sectie rijdt tegenover je meest gereden sectie. Het blad van een sectiekaart toont ze onder **{{label insights.ranking.title}}**: {{label insights.ranking.recency.label}}, {{label insights.ranking.improvement.label}}, {{label insights.ranking.anomaly.label}} en {{label insights.ranking.engagement.label}}.

## Wat blijft staan

De lijst houdt hooguit {{fact insights.maxTotal}} kaarten. Van één soort blijven er niet meer dan {{fact insights.maxPerCategory}}, met ruimte voor een derde sectierecord. In totaal verschijnen er hooguit {{fact insights.sectionStories}} sectieverhalen, en een verhaal over een sectie die een recent record of een sterker verhaal al dekt, blijft weg. Heeft een soort een achteruitgang in zijn plekken en wacht er een verbetering daarbuiten, dan neemt de verbetering de plek van de achteruitgang in.

## Zien wat is weggelaten

Na elke synchronisatie bewaart Veloq welke kaarten de lijst toonde en welke hij wegliet, en de regel die elke kaart wegliet. Een weggelaten kaart verschijnt in het **{{label backgroundJobs.log.title}}** met de regel ernaast. Kaarten die werden getoond staan erin zodra je de stille vermeldingen aanzet. Een back-up bevat deze rijen en uitloggen wist ze.

## Wanneer een kaart verschijnt

Sommige triggers zijn gewone drempels:

- Fitnessmijlpaal: je geschatte FTP stijgt met {{fact insights.ftpRiseWatts}} watt of daalt met {{fact insights.ftpFallWatts}} tegenover een meting 30 tot 112 dagen eerder. De kaart krijgt de datum van de dag waarop de meting zijn drempel passeerde en verdwijnt na 28 dagen. Bij hardlopen en zwemmen telt elke winst voorbij de dode zone van het tempo, of een verlies van {{fact insights.paceFallPercent}} procent.
- Sectierecord: een nieuw beste op een sectie. De rij zegt van hoeveel inspanningen het de snelste is, en noemt de maand en het jaar van het beste dat het versloeg als dat meer dan een jaar geleden was gezet. Een routerecord heeft drie pogingen nodig.
- Week tegenover vorige week: de verandering haalt {{fact insights.volumeChangePercent}} procent.
- Hartslagtrend: heeft een verandering nodig van meer dan {{fact insights.efficiencyMargins}} keer zijn 95-procentsinterval, meer dan {{fact insights.efficiencyChangePercent}} procent van je gemiddelde hartslag en minstens {{fact insights.efficiencyMinHrChangeBpm}} bpm na afronden. Hij telt alleen als nieuw als er in de laatste {{fact insights.efficiencyNewClaimDays}} dagen een activiteit op de sectie kwam en dezelfde verandering er {{fact insights.efficiencyNewClaimDays}} dagen eerder nog niet was. Hartslagtrends staan op volgorde van de kracht van hun bewijs, welke kant ze ook op wijzen.
- Hartslagvariabiliteit: gelezen over de laatste {{fact insights.hrvWindowDays}} dagen, en er staat altijd iets, ook dat er geen duidelijke verandering is.
- Kracht: een maand met minstens {{fact insights.strengthMinSets}} gewogen sets. [Krachtcijfers](../strength-figures/) zegt hoe een balans of een progressie wordt gelezen.

Het blad van elke kaart heeft **{{label insights.howCalculated}}**, dat de methode achter die kaart geeft.

{{walk insight-sheet}}
