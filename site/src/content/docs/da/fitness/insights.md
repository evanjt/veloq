---
title: Fanen Indsigt
description: Hvad kortene i Indsigt er, hvorfor lige dem og ikke andre, og hvad du gør, når et af dem overrasker dig.
sidebar:
  order: 8
translatedFrom: bb29320ce4a9f231a0fcaa0c52ca3583d56fb853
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

**{{label insights.title}}** er en kort liste over ting, der er værd at vide om din træning i denne uge. Det er ikke et feed. Der er få kort, og hvert af dem siger, hvad det så, og viser sit regnestykke.

{{walk tab-insights}}

Alt på den er regnet ud efter faste regler på din egen telefon. Ingen model gætter på dig, og ingen server holder øje. En regel udløses enten, eller også gør den ikke.

## Øverst

Listens top viser din planlagte træning for i dag, eller for i morgen, hvis der ikke er nogen i dag, og dine egne planlinjer for dagen. Under træningen tæller den også de strækningsrekorder, du har sat i denne uge. Din form og dens zone står på Fitness-siden og i Feedet. Et lille **{{label insights.beta}}**-mærke i hjørnet sidder stadig på fanen, fordi kortene stadig bliver finjusteret.

## Kortene

Du vil se nogle af disse, afhængigt af hvad du har lavet:

- **En strækningsrekord:** en ny bedste tid på en strækning, du har kørt eller løbet mindst tre gange. Rækken siger, hvor mange indsatser den er hurtigst af, og nævner måned og år for den bedste tid, den slog, når den blev sat for over et år siden. En rute-rekord kræver også tre forsøg.
- **Puls ved samme tempo:** på en strækning, du ofte tager, om din puls for den samme indsats har flyttet sig, målt på dine seneste aktiviteter dér mod dem før. Kortet siger, hvilke aktiviteter det sammenlignede. Det skal have en god række aktiviteter, før det siger, hvilken vej det går, og det siger intet, når forskellen er lille.
- **Fitness er steget siden din rekord:** en rekord, du satte for et stykke tid siden, på en dag hvor du var mindre fit end i dag.
- **En fitnessmilepæl:** din estimerede FTP eller din kritiske fart har flyttet sig nok til at nævne den, målt mod en aflæsning fra 30 til 112 dage tidligere. Kortet er dateret efter den dag, hvor aflæsningen passerede sin tærskel, og forsvinder efter 28 dage.
- **HRV:** hvordan denne uge ligger i forhold til sidste. Når der er nok aflæsninger i ugen, giver dette kort altid et svar, og "ingen tydelig ændring" er et fuldt gyldigt svar.
- **Denne uge mod sidste:** når forskellen er stor nok til at have betydning.
- **En strækningstrend eller et rutekort:** du bliver hurtigere eller langsommere på en strækning, du bliver ved med at vende tilbage til.
- **En strækning er ændret:** detektoren har inden for de seneste to uger klippet om, delt, slået sammen, opløst eller erstattet en af dine strækninger, eller en rute er smeltet sammen eller opløst. Kortet siger, hvad der flyttede sig, og når det ved det, hvorfor, og åbner den post i historikken. Små omklipninger og første fund udelades.
- **Styrkebalance og styrkeprogression:** se [Styrke og muskelkortet](../strength-and-the-muscle-map/).

## Hvorfor lige dem

Ikke alle kort, der udløses, bliver vist. Hvert kort får en score efter, hvor nyt det er, hvor mange indsatser der står bag, om det nævner et tal, et sted og en dato, og om det sammenligner dig med dig selv. De bedste få vinder, og ingen enkelt slags fylder hele listen. En dag uden noget at sige viser få kort. Det er med vilje.

Tryk på et kort for at se tallet, dets historik og de data, der støtter det. **{{label insights.howCalculated}}** viser metoden, og et strækningskort viser også sine rangeringsled, som **{{label insights.ranking.recency.label}}** og **{{label insights.ranking.improvement.label}}**. **{{label insights.aboutTitle}}** i overskriften forklarer den fane, du er på.

## Fire underfaner

**{{label insights.title}}** deler fane med **{{label insights.strength}}** (når dit bibliotek har styrketræning), **{{label trainingScreen.routes}}** og **{{label trainingScreen.sections}}** (så længe rutematchning er slået til).

[Sådan vælges indsigter](../advanced/how-insights-are-chosen/) giver pointsystemet.
