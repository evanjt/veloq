---
title: "Jak wybierane są wnioski"
description: "Co sprawia, że karta pojawia się we Wnioskach, jak karty są ze sobą porównywane w rankingu i dlaczego niektóre odpadają."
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

Wnioski to krótka lista. Veloq przegląda twoją bibliotekę w poszukiwaniu rzeczy wartych powiedzenia, odrzuca te przestarzałe lub słabo podparte, szereguje resztę i pokazuje kilka najlepszych. Wszystko to są reguły w silniku aplikacji, uruchamiane na twoich własnych danych. Nie ma w tym żadnego modelu i nic nie opuszcza telefonu.

{{diagram insight-is-chosen}}

## Bramki

Karta musi przejść dwa sprawdziany, zanim dostanie punkty.

**Dość świeża.** Zdarzenie za kartą musi się zdarzyć niedawno. Okno karty to {{fact insights.asked.activeWindowDays}} dni, chyba że ma własne:

| Karta                    | Okno                                                                              |
| ------------------------ | --------------------------------------------------------------------------------- |
| Niedawny rekord odcinka  | Ostatnie {{fact insights.recentPrWindowDays}} dni                          |
| Odcinek, który się zmienił | Ostatnie {{fact insights.sectionChangeWindowDays}} dni                     |
| Tydzień na tle poprzedniego | Ten tydzień                                                                    |
| Rekord do pobicia        | Kondycja przekroczyła przyrost w ciągu ostatnich {{fact insights.staleCrossingWindowDays}} dni |

Rekord do pobicia jest oferowany, gdy twoja kondycja właśnie wzrosła o {{fact insights.staleMinGainPercent}} % ponad poziom z dnia, w którym ustanowiłeś rekord, a {{fact insights.staleCrossingWindowDays}} dni temu nie była tak wysoko. Rekord ma najwyżej {{fact insights.staleRecordMaxAgeDays}} dni, odcinek był ostatnio robiony co najmniej {{fact insights.staleThresholdDays}} dni temu, a najnowszy odczyt eFTP albo prędkości krytycznej mieści się w {{fact insights.staleCrossingWindowDays}} dniach. Kondycja, która ustabilizowała się powyżej starego rekordu dawno temu, nie jest oferowana.

**Dość powtarzana.** Trend potrzebuje dość wysiłków za sobą, żeby był trendem. Trend tętna przy dopasowanym tempie bierze jeden wysiłek z każdej aktywności na odcinku i porównuje twoje ostatnie {{fact insights.efficiencyRecentBlock}} aktywności tam z maksymalnie {{fact insights.efficiencyBaselineBlock}} wcześniejszymi, z których żadna nie jest starsza niż {{fact insights.efficiencyOldestDays}} dni. Potrzebuje {{fact insights.efficiencyComparisonActivities}} aktywności, zanim poda kierunek, a przy mniejszej liczbie aktywności, niż mieszczą oba bloki, bloki są mniejsze. Strona odcinka rysuje zamiast tego zakres, który wybierzesz. Rekord do pobicia potrzebuje co najmniej {{fact insights.staleMinTraversals}} przejazdów w przeszłości, a niedawny rekord odcinka co najmniej {{fact insights.recentPrMinOutings}} wyjść na odcinek.

## Punktacja

Każda karta, która przejdzie, dostaje punkty. Składniki się sumują, a największy to własny priorytet karty:

| Składnik          | Co daje                                                                                                              |
| ----------------- | -------------------------------------------------------------------------------------------------------------------- |
| Priorytet         | {{fact insights.priorityStep}} za każdy stopień, o jaki priorytet karty leży poniżej sześciu, więc najwyższy priorytet dostaje najwięcej |
| Pewność           | Do {{fact insights.confidenceWeight}}, proporcjonalnie do wysiłków za kartą                                          |
| Rodzaj karty      | Baza dla rodzaju, wyższa dla rekordu odcinka i trendu tętna, niższa dla tygodnia na tle poprzedniego                 |
| Konkretność       | Więcej, gdy karta podaje liczbę, miejsce i datę inną niż dziś, w jakimkolwiek języku się ją czyta                    |
| Wobec siebie      | {{fact insights.temporalSelfBonus}} dla karty, która porównuje cię z twoją własną przeszłością                       |
| Sygnał            | Najwięcej, gdy zmiana mieści się między połową a dwoma odchyleniami standardowymi twojego własnego rozrzutu, mniej powyżej, nic poniżej |
| Znaczenie odcinka | Do {{fact insights.rankingWeight}}, dla karty o odcinku, który silnik wysoko ocenia                                  |

Pewność to liczba wysiłków podzielona przez liczbę, przy której dany rodzaj karty jest tak pewny, jak tylko może, ucięta do jedności. Ta liczba różni się zależnie od rodzaju karty, więc trend z dwóch wysiłków plasuje się niżej niż ten sam trend z dziesięciu. Karta, która nie ma wysiłków do policzenia, na przykład odcinek, który wycięto od nowa, nie dostaje żadnej pewności i plasuje się według priorytetu i rodzaju.

### Znaczenie odcinka

Znaczenie odcinka łączy cztery rzeczy. Najwięcej liczy świeżość: maleje wraz z liczbą dni od ostatniego przejazdu odcinka, ze stałą czasową około sześciu miesięcy. Dalej poprawa, czyli mediana twoich ostatnich trzech wysiłków wobec trzech wcześniejszych, przy czym żaden nie liczy się, gdy jest starszy niż {{fact routes.trendReachDays}} dni od najnowszego, a arkusz nazywa miesiąc, do którego sięga porównanie. Nietypowość to jak daleko twój ostatni wysiłek leży od zwykłego, a zaangażowanie to jak często jeździsz po odcinku w porównaniu z twoim najczęściej robionym. Arkusz karty odcinka wylicza je pod **{{label insights.ranking.title}}**: {{label insights.ranking.recency.label}}, {{label insights.ranking.improvement.label}}, {{label insights.ranking.anomaly.label}} i {{label insights.ranking.engagement.label}}.

## Co zostaje

Lista trzyma najwyżej {{fact insights.maxTotal}} kart. Z jednego rodzaju zostaje nie więcej niż {{fact insights.maxPerCategory}}, z miejscem na trzeci rekord odcinka. W sumie pojawia się najwyżej {{fact insights.sectionStories}} historii odcinków, a historia o odcinku, który już obejmuje niedawny rekord albo mocniejsza historia, jest pomijana. Jeśli rodzaj ma spadek w swoich miejscach, a poza nimi czeka poprawa, poprawa zajmuje miejsce spadku.

## Co zostało pominięte

Po każdej synchronizacji Veloq zapisuje, które karty lista pokazała, a które pominęła, i regułę, która pominęła każdą z nich. Pominięta karta pojawia się w **{{label backgroundJobs.log.title}}** z regułą obok. Karty, które pokazano, są wymienione, gdy włączysz ciche wpisy. Kopia zapasowa zawiera te wiersze, a wylogowanie je czyści.

## Kiedy pojawia się karta

Część wyzwalaczy to zwykłe progi:

- Kamień milowy kondycji: twoje szacowane FTP rośnie o {{fact insights.ftpRiseWatts}} watów albo spada o {{fact insights.ftpFallWatts}} wobec odczytu sprzed 30 do 112 dni. Karta jest datowana dniem, w którym odczyt przekroczył próg, i znika po 28 dniach. Dla biegania i pływania liczy się każdy przyrost ponad martwą strefę tempa albo spadek o {{fact insights.paceFallPercent}} procent.
- Rekord odcinka: nowy najlepszy czas na odcinku. Wiersz mówi, z ilu wysiłków jest najszybszy, i nazywa miesiąc i rok pobitego rekordu, gdy ustanowiono go ponad rok temu. Rekord trasy potrzebuje trzech podejść.
- Tydzień na tle poprzedniego: zmiana sięga {{fact insights.volumeChangePercent}} procent.
- Trend tętna: potrzebuje zmiany większej niż {{fact insights.efficiencyMargins}} razy jej 95-procentowy przedział, większej niż {{fact insights.efficiencyChangePercent}} procent twojego średniego tętna i co najmniej {{fact insights.efficiencyMinHrChangeBpm}} bpm po zaokrągleniu. Liczy się jako nowy tylko wtedy, gdy w ciągu ostatnich {{fact insights.efficiencyNewClaimDays}} dni na odcinek trafiła aktywność, a ta sama zmiana nie była już obecna {{fact insights.efficiencyNewClaimDays}} dni wcześniej. Trendy tętna są szeregowane według siły dowodów, w którąkolwiek stronę wskazują.
- Zmienność rytmu serca: czytana z ostatnich {{fact insights.hrvWindowDays}} dni i zawsze coś mówi, także to, że nie ma wyraźnej zmiany.
- Siła: miesiąc z co najmniej {{fact insights.strengthMinSets}} serii z obciążeniem. [Liczby siłowe](../strength-figures/) mówią, jak czyta się równowagę albo progresję.

Arkusz każdej karty ma **{{label insights.howCalculated}}**, który podaje metodę stojącą za tą kartą.

{{walk insight-sheet}}
