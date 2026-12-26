---
title: Krachtcijfers
description: Hoe gewogen sets, het lichaamsdiagram, balans, progressie en geschatte eenrepetitiemaximum worden uitgerekend.
sidebar:
  order: 6
translatedFrom: 3c5fd0b9a658dd4550d9bdad8a9675abc6bcd713
claims:
  - says: Sets come from the file of a strength activity, or from a session recorded in Veloq, and only active sets count.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/mod.rs
  - says: There are fifteen muscle groups.
    proof: modules/veloqrs/rust/veloqrs/src/strength/muscles.rs#MUSCLES
  - says: A set counts one for each primary muscle and half for each secondary muscle.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs
  - says: A set's volume is its weight times its repetitions, and a set with no repetitions has none.
    proof: modules/veloqrs/rust/veloqrs/src/strength/volume.rs#set_volume_kg
  - says: The diagram has five shades, and each shade's ceiling is a round step.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#diagram_shade_ceilings
  - says: Progression sets the average of the last two weeks against the average of the first two, and moves at a share of change.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#progressions_for
  - says: Balance compares quadriceps with hamstrings, chest with upper back, and biceps with triceps, larger side over smaller.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#BALANCE_PAIRS
  - says: A pair with too few weighted sets in total is not judged, and the total of both sides is what counts.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#MIN_BALANCE_SIGNAL
  - says: A balance is called out at one ratio and imbalanced at a larger one.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#WATCH_RATIO
  - says: Estimated one-rep max is weight times one plus repetitions over thirty, for sets of one to ten repetitions only.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/strength.rs#estimated_one_rep_max
  - says: A set can be reassigned to another exercise, and reverted.
    proof: src/features/strength/hooks/useCorrectExercise.ts
---

De tab Kracht bij Inzichten telt sets. Deze pagina zegt wat een set waard is, en hoe elk cijfer op de tab ervan wordt opgebouwd.

Kracht is een tab bij Inzichten, **{{label insights.strength}}**. Hij verschijnt zodra je bibliotheek krachtsets bevat, of krachtactiviteiten kent waarvan de bestanden nog komen.

{{walk insights-strength}}

## Waar sets vandaan komen

Het bestand van een krachtactiviteit somt zijn sets op. Een sessie die je in Veloq opnam doet dat ook. Alleen actieve sets tellen: rust, warming-up en cooling-down niet.

## Gewogen sets

Een set telt mee voor elke spier die de oefening werkt. Een spier die de oefening als eerste werkt telt voor één, en een spier die ze als tweede werkt voor een half. Die som zijn de **gewogen sets** van de spier, en het is de eenheid waarin de tab het meeste zegt.

Het **volume** van een set is zijn gewicht maal zijn herhalingen. Een set zonder herhalingen, zoals een houdoefening of een draagoefening, heeft geen volume.

## Het lichaamsdiagram

Het diagram kleurt {{fact strength.diagramShades}} niveaus over de 15 spiergroepen, voor- en achterkant. De bovengrens van elk niveau is een rond getal (1, 2, 2,5 of 5 keer een tienmacht), gekozen zodat de drukste spier in het bovenste niveau valt. Tik op een spier, of houd vast en sleep over het diagram, om hem te lezen.

Welke spieren een oefening werkt, staat in de eigen tabel van Veloq, per oefencategorie, met een regel voor elke benoemde oefening die van haar categorie afwijkt.

## Balans

**{{label insights.strengthBalance.volumeSplit}}** vergelijkt gewogen sets over drie paren tegenovergestelde spieren: quadriceps en hamstrings, borst en bovenrug, biceps en triceps. Per paar wordt de grootste kant door de kleinste gedeeld:

| Verhouding                                                           | Wordt gelezen als                           |
| -------------------------------------------------------------------- | ------------------------------------------- |
| Onder {{fact strength.watchRatio}}                                   | In balans                                   |
| {{fact strength.watchRatio}} tot {{fact strength.imbalancedRatio}}   | Let erop                                    |
| {{fact strength.imbalancedRatio}} of meer                            | Uit balans                                  |
| Eén kant heeft er geen                                               | {{label insights.strengthBalance.oneSided}} |

Een paar met minder dan {{fact strength.minBalanceSets}} gewogen sets over beide kanten samen telt niet mee, wat de verhouding ook is: twee sets tegen één is dezelfde verhouding als twintig tegen tien, en zegt veel minder. Geen van beide kanten heet de betere.

## Progressie

Progressie vergelijkt de gemiddelde gewogen sets van de laatste twee weken met de eerste twee weken van de weken die het bekijkt. Een verandering van {{fact insights.volumeChangePercent}} procent of meer heet omhoog of omlaag, en alles kleiner vlak. Een spier zonder iets in de eerste twee weken en met iets daarna leest als omhoog.

## Geschat eenrepetitiemaximum

Voor een set van één tot tien herhalingen is de schatting gewicht × (1 + herhalingen ÷ 30). Een set buiten dat bereik geeft er geen. Tik op een oefening voor zijn beste set, zijn beste volume, zijn geschatte eenrepetitiemaximum in de tijd en elke sessie.

## Een oefening corrigeren

Een horloge kan een set verkeerd benoemen. Bij de oefeningen van een activiteit kun je sets selecteren en kiezen welke oefening ze waren, en **{{label strength.revertCorrection}}** zet ze terug. De tab telt daarna de gecorrigeerde sets.
