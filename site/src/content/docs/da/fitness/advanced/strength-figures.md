---
title: Styrketal
description: Hvordan vægtede sæt, kropsdiagrammet, balance, progression og estimeret et-gentagelsesmaksimum regnes ud.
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

Fanen Styrke under Indsigter tæller sæt. Denne side siger, hvad et sæt er værd, og hvordan hvert tal på fanen bygges af dem.

Styrke er en fane under Indsigter, **{{label insights.strength}}**. Den dukker op, når dit bibliotek har styrkesæt, eller kender til styrkeaktiviteter, hvis filer endnu mangler.

{{walk insights-strength}}

## Hvor sæt kommer fra

En styrkeaktivitets fil lister dens sæt. Et pas, du optog i Veloq, lister dem også. Kun aktive sæt tæller: hvil, opvarmning og nedkøling gør ikke.

## Vægtede sæt

Et sæt krediteres hver muskel, dets øvelse arbejder. En muskel, øvelsen arbejder først, tæller én, og en, den arbejder som nummer to, tæller en halv. Den sum er musklens **vægtede sæt**, og den er den enhed, det meste af fanen taler i.

Et sæts **volumen** er dets vægt gange dets gentagelser. Et sæt uden gentagelser, som et hold eller en bæring, har intet volumen.

## Kropsdiagrammet

Diagrammet skraverer {{fact strength.diagramShades}} niveauer over de 15 muskelgrupper, forfra og bagfra. Toppen af hver skravering er et rundt tal (1, 2, 2,5 eller 5 gange en tierpotens), valgt så den mest belastede muskel falder i den øverste skravering. Tryk på en muskel, eller hold og træk hen over diagrammet, for at læse den.

Hvilke muskler en øvelse arbejder, er Veloqs egen tabel, efter øvelseskategori, med en post for hver navngiven øvelse, der afviger fra sin kategoris.

## Balance

**{{label insights.strengthBalance.volumeSplit}}** sammenligner vægtede sæt på tværs af tre par modsatrettede muskler: lårets forside og bagside, bryst og øvre ryg, biceps og triceps. For hvert par divideres den største side med den mindste:

| Forhold                                                              | Læses som                                   |
| -------------------------------------------------------------------- | ------------------------------------------- |
| Under {{fact strength.watchRatio}}                                   | I balance                                   |
| {{fact strength.watchRatio}} op til {{fact strength.imbalancedRatio}} | Værd at holde øje med                      |
| {{fact strength.imbalancedRatio}} eller mere                         | Ubalanceret                                 |
| Den ene side har ingen                                               | {{label insights.strengthBalance.oneSided}} |

Et par med færre end {{fact strength.minBalanceSets}} vægtede sæt på begge sider tilsammen udelades, uanset forholdet: to sæt mod ét er det samme forhold som tyve mod ti, og siger langt mindre. Ingen side kaldes den bedste.

## Progression

Progression sammenligner de gennemsnitlige vægtede sæt i de seneste to uger med de første to uger af de uger, den ser på. En ændring på {{fact insights.volumeChangePercent}} procent eller mere kaldes op eller ned, og alt mindre er flad. En muskel med intet i de første to uger og noget siden læses som op.

## Estimeret et-gentagelsesmaksimum

For et sæt på én til ti gentagelser er estimatet vægt × (1 + gentagelser ÷ 30). Et sæt uden for det interval giver intet. Tryk på en øvelse for at se dens bedste sæt, dens bedste volumen, dens estimerede et-gentagelsesmaksimum over tid og hvert pas.

## At rette en øvelse

Et ur kan navngive et sæt forkert. Under en aktivitets øvelser kan du vælge sæt, vælge den øvelse, de var, og **{{label strength.revertCorrection}}** sætter dem tilbage. Fanen tæller derefter de rettede sæt.
