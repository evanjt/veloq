---
title: Correggere una sezione
description: Rinominare, tagliare, unire, spegnere, e cosa fa ciascuna cosa ai tuoi tempi.
sidebar:
  order: 4
translatedFrom: 38f29ebf0dd98d60d80d7466f86eb6b36bf12b6c
claims:
  - says: A trim must keep at least five points of the section's line.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/editing.rs#trimmed_line
  - says: A merge rebuilds the kept section's passes against its own line over the activities of both sections.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/merging.rs
  - says: A merge can leave out activities that never pass over the kept line, and the preview lists them before anything is written.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/merging.rs#merge_preview
  - says: A section can be switched off and back on.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/editing/enabled.rs
  - says: Finding sections again leaves trimmed, accepted and switched-off sections as they are.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/mod.rs#is_user_defined
---

Il rilevamento azzecca la maggior parte delle sezioni e ne sbaglia qualcuna. Ogni correzione qui sotto è tua da fare e tua da annullare.

## Rinominare

Tocca **{{label sections.renameTitle}}** e scrivi un nome che riconoscerai.

{{walk section-rename}}

## Tagliare

Trascina le maniglie di inizio e fine per tagliare la sezione dove vuoi. Un taglio deve tenere almeno {{fact sections.minTrimPoints}} punti della linea, altrimenti viene rifiutato. Una sezione tagliata è un tratto di strada diverso, quindi i suoi tempi si misurano sulla nuova linea.

{{walk section-trim}}

## Unire

Due sezioni che in realtà sono una sola strada si possono unire. Quando una sezione ne ha una simile lì vicino, la sua pagina mostra un avviso. Tocca l'avviso e si apre il foglio **{{label sections.mergeSections}}**. Scegli l'altra sezione. Veloq ricostruisce la sezione che resta sulle attività di entrambe.

{{gallery merge-confirm candidates}}

Prima di scrivere qualsiasi cosa, l'anteprima elenca le attività che un'unione lascerebbe fuori. Sono attività senza passaggi sulla linea che resta. L'attività rimane nella tua libreria. Semplicemente non viene contata su quella sezione.

## Spegnere

Una sezione che non vuoi si può spegnere, e riaccendere più tardi. Apri il menu della sezione e scegli **{{label sections.removeSection}}**.

{{walk section-switch-off}}

## Quando una correzione non regge

Trovare di nuovo le sezioni è un'azione a parte, **{{label settings.reanalyzeSections}}**. Lascia in pace le sezioni che hai tagliato o spento.

{{walk detection-rescan}}
