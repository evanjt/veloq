---
title: At læse en strækning
description: Hvad tiderne på en strækningsside betyder, og hvorfor nogle af dem er markeret som estimater.
sidebar:
  order: 3
translatedFrom: af4f7f3c366cedc5786e211acf7e4d74da480c32
claims:
  - says: Every pass is timed between two gates, one across the start of the section and one across the end.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs
  - says: A pass that stops short of a gate has the missing ground added at its own speed, and a long reach marks the time as estimated.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs#ESTIMATED_FROM_PROJECTED_M
  - says: The section page lists the quickest five efforts in each direction.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#BEST_EFFORTS
  - says: With six or more efforts the trend compares the median of the latest three with the median of the three before. With three to five it compares the latest with the first.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/progress.rs#improvement_signal
  - says: The trend on the page reads the efforts in the chosen range and names the month of the oldest one it compared.
    proof: src/features/routes/lib/sectionProgress.ts
  - says: The section's trend on Insights counts only efforts within a number of days of the latest.
    proof: modules/veloqrs/rust/veloqrs/src/stats/trend.rs#TREND_REACH_DAYS
  - says: A pass that is further from a gate than the matcher's slack has no time and is never ranked.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/lap_timing.rs
  - says: The page says why an end stops where it does from the reason the last detect kept nearest that end, and draws no line for an end with none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/ledger_details.rs#end_reasons
---

En strækningsside er en liste over alle de gange, du har krydset strækningen, i rækkefølge.

## Sådan tages en tid

Veloq tegner en linje på tværs af vejen ved strækningens start og en anden ved enden. Din tid er, hvor lang tid du brugte mellem de to. Det er ligegyldigt, hvor din enhed tilfældigvis loggede et punkt, for krydsningen regnes ud mellem de to punkter på hver side af linjen. <!-- figure: a count of the fixes either side of a crossing, not a constant -->

Hvis du begyndte at optage nogle meter for sent eller stoppede nogle meter for tidligt, lægger Veloq den manglende strækning til med den fart, du havde i den ende. Når der skulle lægges {{fact sections.estimatedFromMetres}} meter eller mere til, er tiden markeret **{{label sections.estimated}}** på listen over omgange. Mindre end det ligger inden for støjen i en krydsning, så tiden står uden markering.

{{gallery section-lap-list estimated-lap}}

En aktivitet, der aldrig kom tæt nok på en port, har ingen tid. Den tæller stadig som et besøg, men bliver ikke rangeret.

## Hvor den starter og stopper

Når mange af dine aktiviteter begynder eller stopper ved en ende af strækningen, siger siden det: hvor mange af aktiviteterne på det stykke der starter eller stopper dér, og hvor mange der kører videre, med strækningen videre ét tryk væk. En strækning ender kun et sådant sted, så længe nok af trafikken kører videre, så en længere linje kan følge, når mere af den gør. [Sådan findes strækninger](../advanced/how-sections-are-found/) forklarer reglen. En ende uden registreret grund viser ingen linje, og det samme gør en strækning, du har navngivet, fastgjort eller tegnet i hånden, indtil en senere detektering har gemt en.

## Bedste indsatser

Siden viser de {{fact sections.bestEfforts}} hurtigste indsatser for hver retning. Hvis du kører en strækning den anden vej, er det en separat liste, for op og ned er ikke den samme bakke.

{{walk section-best-efforts}}

## Tendensen

Tendensen siger, hvordan de seneste indsatser står i forhold til dem før. Med seks eller flere indsatser sammenligner den medianen af de seneste tre med medianen af de tre før. Med tre til fem sammenligner den den seneste med den første. Med færre end tre siger den ingenting, for to punkter er ikke en tendens. <!-- figure: the sentence counts efforts, not a constant -->

Siden læser indsatserne i det tidsrum, du har valgt, og sætningen nævner måneden for den ældste indsats, den sammenlignede med, for eksempel "tilbage til december 2025". Strækningens kort under Insights tæller tilbage på samme måde, men stopper {{fact routes.trendReachDays}} dage før den seneste indsats, så en strækning, der blev kørt meget for år tilbage og én gang i denne måned, ikke bliver kaldt hurtigere på baggrund af de år.

## Små omtegninger

Nu og da tegner detektoren en stræknings linje om, og terrænet flytter sig næsten ikke. Historikken viser ikke hver af dem. Den folder en række af dem til én dæmpet linje, der angiver de datoer, rækken spænder over, tæller omtegningerne og siger, at terrænet er det samme. Den fortæller kun de omtegninger, der flyttede terrænet eller en ende.

## Pålidelighed

Hver strækning har en pålidelighedsscore ud fra, hvor mange andre aktiviteter der ligger på dens linje, og hvor tæt. Flere aktiviteter på linjen, der ligger tættere på den, hæver scoren.
