---
title: Hvordan strækninger findes
description: Detektorens regel for, hvad en strækning er, trin for trin.
sidebar:
  order: 1
translatedFrom: 0e6a3e2c783c5ddaffd388bc22fc1d7248612969
claims:
  - says: A section is a maximal corridor stretch of near-constant traffic composition.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs
  - says: Tracks are rasterised into a coverage grid of cells about 100 metres across, recording which tracks pass through each cell and how many times.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs
  - says: A boundary between two stretches survives only where the diverging branch is itself a section.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs
  - says: A section's line is the medoid activity's own points, never an average.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs#FrequentSection
  - says: A fork must carry 15 percent of the traffic by default to split a stretch.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs#default_divergence_threshold
  - says: Detection is run over one pool of all sports by default, and the sport is derived from the traversals afterwards.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs#pool_sports
  - says: The visit floor depends on length, from two visits for 800 metres and over to six under 200 metres, with one more when the library holds over 200 activities.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs#required_visits_for_length
  - says: A line that moves more than 10 metres sideways is redrawn only after three activities in a row draw it there.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#RECUT_SIDEWAYS_M
---

Én regel definerer en strækning: **et maksimalt korridorstykke med næsten konstant trafiksammensætning.** Resten af denne side er den sætning, skilt ad.

{{diagram stretch-becomes-section}}

## 1. Belæg

Hvert spor lægges over et gitter af celler, der er omkring {{fact sections.cellMetres}} meter brede. For hver celle registrerer detektoren, hvilke spor der går igennem den, og om hvert går igennem én, to eller tre eller flere gange. Optællingen tager højde for højde, så benene i en serpentine ikke puster den op.

## 2. Trafikopdeling

Nabeceller forbindes, når de samme spor går igennem dem, plus eller minus ét spor for GPS-rystelser, og de spor passerer det samme antal gange. To celler side om side på én bred vej forbindes. En gaffel deler stykket. Det gør en ændring i, hvor ofte vejen bruges, også: et lollipop-forløbs skaft dækkes to gange og dets sløjfe én, og skaftet og sløjfen er forskellige stykker.

Delingsfølsomheden er den andel af trafikken, en gren skal bære, før den tæller som en gaffel. Standarden er {{fact sections.divergencePercent}} procent.

## 3. Kun synlige grænser overlever

Et snit mellem to stykker bliver kun, hvor grenen selv er en strækning. Et snit, ingen kunne se på kortet, ville afslutte en strækning uden grund, du kunne pege på. Vendepunkter, sløjfemundinger og steder, hvor mange aktiviteter starter eller stopper, er undtagelserne, da hver er en synlig grund til at slutte. Strækningens side nævner den grund, den beholdt for hver ende, som [At læse en strækning](../../reading-a-section/) beskriver.

Strækninger er adskilte pr. konstruktion. Ingen overlapning fjernes bagefter.

## 4. Støtte

Et stykke bliver en strækning, når nok aktiviteter dækker det, og tallet afhænger af dets længde:

| Længde | Nødvendige besøg |
|---|---|
| under {{fact sections.visitTiers.edge1}} m | {{fact sections.visitTiers.visits1}} |
| {{fact sections.visitTiers.edge1}} til {{fact sections.visitTiers.edge2}} m | {{fact sections.visitTiers.visits2}} |
| {{fact sections.visitTiers.edge2}} til {{fact sections.visitTiers.edge3}} m | {{fact sections.visitTiers.visits3}} |
| {{fact sections.visitTiers.edge3}} m og derover | {{fact sections.visitTiers.visits4}} |

Et bibliotek med mere end {{fact sections.visitTiers.libraryOver}} aktiviteter kræver {{fact sections.visitTiers.libraryExtra}} besøg mere i hver række. Der er også en mindstelængde, som standard {{fact sections.minLengthMetres}} meter.

## 5. Geometri

Hver aktivitets stykke af strækningen reduceres til én passage. Detektoren vælger medoiden, den aktivitet, der er tættest på alle de andre, og tegner strækningen langs den aktivitets egne punkter. De andre passager måles mod den linje for strækningens sikkerhed og spredning. En strækning er altid jord, nogen har kørt på. Den er aldrig et gennemsnit og aldrig sat sammen af flere aktiviteter.

## 6. Når en linje flytter sig

En ny aktivitet kan få detektoren til at foretrække en lidt anden linje for en strækning. En linje, der flytter sig op til {{fact sections.sidewaysWaitMetres}} meter sidelæns, og hvis ender flytter sig mindre end {{fact sections.endWaitMetres}} meter, tegnes om med det samme. En linje, der flytter sig længere sidelæns, eller hvis ende flytter sig længere, venter, til {{fact sections.changeConfirmations}} aktiviteter i træk tegner den der. En strækning, hvis brug flytter til en vej ved siden af den gamle, følger med, men to veje med få meters afstand kan ikke skiftes til at blive tegnet. Aktiviteter, der synkroniseres sammen, tæller én hver, så et bibliotek synkroniseret i ét hug ender på den samme linje som et synkroniseret tur for tur.

## Én pulje

Som standard registreres alle sportsgrene sammen, så en vej, som en løber og en rytter deler,, bærer begges passager. Strækningens sport regnes ud fra passagerne efter snittet.
