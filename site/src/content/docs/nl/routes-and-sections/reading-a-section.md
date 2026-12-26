---
title: Een sectie lezen
description: Wat de tijden op de pagina van een sectie betekenen, en waarom sommige als schatting zijn gemarkeerd.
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

De pagina van een sectie is een lijst van elke keer dat je hem kruiste, op volgorde gezet.

## Hoe een tijd wordt genomen

Veloq trekt een lijn over de weg aan het begin van de sectie en nog een aan het eind. Jouw tijd is hoe lang je tussen de twee deed. Het maakt niet uit waar je apparaat toevallig een punt vastlegde, want de passage wordt uitgerekend tussen de twee punten aan weerszijden van de lijn. <!-- figure: a count of the fixes either side of a crossing, not a constant -->

Begon je een paar meter te laat met opnemen of stopte je een paar meter te vroeg, dan voegt Veloq het ontbrekende stuk toe met de snelheid die je aan dat uiteinde had. Moest het {{fact sections.estimatedFromMetres}} meter of meer toevoegen, dan wordt de tijd in de rondelijst gemarkeerd met **{{label sections.estimated}}**. Minder dan dat valt binnen de ruis van een passage, dus de tijd blijft gewoon.

{{gallery section-lap-list estimated-lap}}

Een activiteit die nooit dicht genoeg bij een poort kwam heeft geen tijd. Hij telt nog wel als bezoek, maar wordt niet gerangschikt.

## Waar hij begint en stopt

Begint of stopt een groot deel van je activiteiten bij een uiteinde van de sectie, dan zegt de pagina dat: hoeveel van de activiteiten op dat stuk daar beginnen of stoppen, en hoeveel doorgaan, met de sectie daarachter één tik weg. Een sectie eindigt alleen op zo'n plek zolang genoeg van het verkeer doorgaat, dus een langere lijn kan volgen zodra meer ervan dat doet. [Hoe secties worden gevonden](../advanced/how-sections-are-found/) legt de regel uit. Een uiteinde zonder vastgelegde reden toont geen regel, net als een sectie die je een naam gaf, vastzette of met de hand tekende, tot een latere detectie er een heeft bewaard.

## Beste inspanningen

De pagina toont de snelste {{fact sections.bestEfforts}} inspanningen voor elke richting. Een sectie de andere kant op rijden is een aparte lijst, want omhoog en omlaag zijn niet dezelfde heuvel.

{{walk section-best-efforts}}

## De trend

De trend zegt hoe de laatste inspanningen zich verhouden tot de eerdere. Met zes of meer inspanningen zet hij de mediaan van de laatste drie tegenover de mediaan van de drie ervoor. Met drie tot vijf zet hij de laatste tegenover de eerste. Met minder dan drie zegt hij niets, want twee punten zijn geen trend. <!-- figure: the sentence counts efforts, not a constant -->

De pagina leest de inspanningen in het bereik dat je koos, en de zin noemt de maand van de oudste inspanning die hij vergeleek, zoals "terug tot december 2025". De kaart van de sectie bij Inzichten telt op dezelfde manier terug, maar stopt op {{fact routes.trendReachDays}} dagen vóór de laatste inspanning, zodat een sectie die jaren geleden veel is gereden en deze maand eenmaal niet sneller wordt genoemd op grond van die jaren.

## Kleine hertekeningen

Soms tekent de detector de lijn van een sectie opnieuw en beweegt het terrein nauwelijks. De geschiedenis toont niet elk van die. Hij vouwt een reeks ervan samen tot één gedempte regel die de data van de reeks geeft, de hertekeningen telt en zegt dat het terrein hetzelfde is. Hij vertelt alleen de hertekeningen die het terrein of een uiteinde verplaatsten.

## Betrouwbaarheid

Elke sectie draagt een betrouwbaarheidsscore uit hoeveel andere activiteiten op zijn lijn liggen, en hoe dicht. Meer activiteiten op de lijn, die er dichter bij liggen, verhogen de score.
