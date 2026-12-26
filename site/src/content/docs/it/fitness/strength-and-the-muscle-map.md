---
title: Forza e mappa muscolare
description: Cosa mostra la scheda Strength, come leggere la mappa muscolare, l'equilibrio e la progressione, e come correggere una serie che l'orologio ha sbagliato.
sidebar:
  order: 9
translatedFrom: 3b6cde607c75ae6edf3e58c9d57ccf6c6d7136c1
claims:
  - says: Sets come from the file of a strength activity, or from a session recorded in Veloq, and only active sets count.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/strength/mod.rs
  - says: There are fifteen muscle groups.
    proof: modules/veloqrs/rust/veloqrs/src/strength/muscles.rs#MUSCLES
  - says: A set counts one for each primary muscle and half for each secondary muscle.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs
  - says: Balance compares quadriceps with hamstrings, chest with upper back, and biceps with triceps.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#BALANCE_PAIRS
  - says: A pair with too few weighted sets in total is not judged.
    proof: modules/veloqrs/rust/veloqrs/src/strength/aggregate.rs#MIN_BALANCE_SIGNAL
  - says: Estimated one-rep max is for sets of one to ten repetitions only.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/strength.rs#estimated_one_rep_max
  - says: A set can be reassigned to another exercise, and reverted.
    proof: src/features/strength/hooks/useCorrectExercise.ts
  - says: Equipment holds bars, plates and fixed weights, and is shared and imported as a file.
    proof: src/app/strength-equipment.tsx
---

In **{{label insights.title}}**, la scheda **{{label insights.strength}}** trasforma le tue serie in un quadro di dove va il lavoro. Compare quando la tua libreria contiene sessioni di forza.

{{walk insights-strength}}

Scegli un periodo, da una settimana a sei mesi. Le serie vengono dal file di un'attività di forza (di un orologio, per esempio) oppure da una sessione registrata in Veloq. Contano solo le serie di lavoro. Pause, riscaldamento e defaticamento no.

## La mappa muscolare

Un corpo, davanti e dietro, sfumato in base a quanto lavoro ha fatto ciascuno dei 15 gruppi muscolari. Più scura è la sfumatura, più lavoro c'è. Le sfumature sono relative al tuo muscolo più impegnato nel periodo, quindi la mappa mostra dove è andato il lavoro, non se è bastato.

Tocca un muscolo, oppure tieni premuto e trascina sulla mappa, per leggerlo e vedere quali esercizi lo sollecitano.

I muscoli che un esercizio lavora vengono da una tabella di Veloq per tipo di esercizio. Uno squat con bilanciere, per esempio, è contato come esercizio per i quadricipiti. È una guida, non una scansione. Il corpo disegnato segue il sesso indicato nel tuo profilo.

## Serie pesate

Una serie conta per intero per il muscolo principale che lavora, e per metà per ogni muscolo di supporto. Una panca piana è una serie per il petto e mezza serie ciascuno per tricipiti e spalle. Ripetizioni e volume si dimezzano allo stesso modo, così un movimento non conta mai due volte.

## Equilibrio

**{{label insights.strengthBalance.volumeSplit}}** mette un lato di una coppia contro l'altro: quadricipiti contro femorali, petto contro parte alta della schiena, bicipiti contro tricipiti. Ti dice quanto è sbilanciato il volume: vicino, da tenere d'occhio, molto lontano, oppure **{{label insights.strengthBalance.oneSided}}**. Non dice mai che un lato è meglio. Se una coppia ha appena qualche serie tra i due lati, viene lasciata fuori invece di essere giudicata sul rumore.

## Progressione

Qualunque periodo tu abbia scelto, la progressione guarda le ultime quattro settimane. Mette la media delle due settimane più recenti contro le due precedenti. Una variazione del 15 per cento o più compare come in aumento o in calo.

## Un singolo esercizio

Tocca un esercizio per vedere la tua serie migliore, il massimale stimato a una ripetizione, il tuo miglior volume, il massimale nel tempo e ogni sessione. Il massimale è una stima fatta da serie da una a dieci ripetizioni, quindi una serie da venti non lo alimenta.

## Quando l'orologio ha sbagliato

Apri l'attività, poi **{{label activityDetail.tabs.exercises}}**. Seleziona le serie nominate male, tocca **{{label strength.changeExercise}}** e scegli quella giusta. **{{label strength.revertCorrection}}** rimette tutto com'era.

Su una seduta di forza registrata in Veloq con un orologio acceso accanto, una serie le cui ripetizioni o il cui peso differiscono dal file dell'orologio mostra sotto le cifre dell'orologio. Toccale per prenderle. Finché non lo fai, la serie tiene ciò che hai registrato.

## Attrezzatura

Se registri sessioni di forza in Veloq, **{{label strength.equipment.title}}** (in Recording, poi Strength settings) accoglie i tuoi bilancieri, i dischi e i pesi fissi. Durante la registrazione, Veloq ti dice poi cosa mettere su ogni lato del bilanciere.

## Il dettaglio

[Strength figures](../advanced/strength-figures/) ha i calcoli, e le schede in Insights sono in [La scheda Insights](../insights/).
