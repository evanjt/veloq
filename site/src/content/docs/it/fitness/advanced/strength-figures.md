---
title: Cifre della forza
description: Come si calcolano le serie con carico, il diagramma del corpo, l'equilibrio, la progressione e il massimale stimato.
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

La scheda Strength in Insights conta serie. Questa pagina dice quanto vale una serie e come ogni cifra della scheda si costruisce a partire da esse.

La forza è una scheda di Insights, **{{label insights.strength}}**. Compare quando la tua libreria contiene serie di forza, o conosce attività di forza i cui file devono ancora arrivare.

{{walk insights-strength}}

## Da dove vengono le serie

Il file di un'attività di forza elenca le sue serie. Le elenca anche una sessione che hai registrato in Veloq. Contano solo le serie di lavoro: pause, riscaldamento e defaticamento no.

## Serie con carico

Una serie è accreditata a ogni muscolo che il suo esercizio lavora. Un muscolo che l'esercizio lavora come principale conta uno, e uno che lavora come secondario conta mezzo. Quella somma sono le **serie con carico** del muscolo, ed è l'unità in cui parla gran parte della scheda.

Il **volume** di una serie è il suo peso per le sue ripetizioni. Una serie senza ripetizioni, come una tenuta o un trasporto, non ha volume.

## Il diagramma del corpo

Il diagramma colora {{fact strength.diagramShades}} livelli sui 15 gruppi muscolari, davanti e dietro. Il tetto di ogni tonalità è una cifra tonda (1, 2, 2,5 o 5 per una potenza di dieci), scelta in modo che il muscolo più attivo cada nella tonalità più alta. Tocca un muscolo, o tieni premuto e trascina sul diagramma, per leggerlo.

Quali muscoli lavora un esercizio lo dice una tabella di Veloq, per categoria di esercizio, con una voce per ogni esercizio con nome che differisce dalla sua categoria.

## Equilibrio

**{{label insights.strengthBalance.volumeSplit}}** confronta le serie con carico su tre coppie di muscoli opposti: quadricipiti e femorali, petto e parte alta della schiena, bicipiti e tricipiti. Per ogni coppia il lato più grande si divide per il più piccolo:

| Rapporto                                                             | Si legge come                               |
| -------------------------------------------------------------------- | ------------------------------------------- |
| Sotto {{fact strength.watchRatio}}                                   | Equilibrato                                 |
| Da {{fact strength.watchRatio}} a {{fact strength.imbalancedRatio}}  | Da tenere d'occhio                          |
| {{fact strength.imbalancedRatio}} o più                              | Sbilanciato                                 |
| Un lato non ne ha                                                    | {{label insights.strengthBalance.oneSided}} |

Una coppia con meno di {{fact strength.minBalanceSets}} serie con carico sui due lati insieme viene lasciata fuori, qualunque sia il rapporto: due serie contro una sono lo stesso rapporto di venti contro dieci, e dicono molto meno. Nessun lato è chiamato il migliore.

## Progressione

La progressione confronta la media delle serie con carico delle ultime due settimane con le prime due settimane di quelle che guarda. Un cambiamento del {{fact insights.volumeChangePercent}} per cento o più è dato come in salita o in discesa, e qualsiasi cosa più piccola come stabile. Un muscolo senza nulla nelle prime due settimane e con qualcosa da allora si legge come in salita.

## Massimale stimato

Per una serie da una a dieci ripetizioni, la stima è peso × (1 + ripetizioni ÷ 30). Una serie fuori da quell'intervallo non ne dà. Tocca un esercizio per vedere la sua serie migliore, il suo volume migliore, il suo massimale stimato nel tempo e ogni sessione.

## Correggere un esercizio

Un orologio può dare a una serie il nome sbagliato. Negli esercizi di un'attività puoi selezionare le serie, scegliere l'esercizio che erano, e **{{label strength.revertCorrection}}** le rimette com'erano. La scheda poi conta le serie corrette.
