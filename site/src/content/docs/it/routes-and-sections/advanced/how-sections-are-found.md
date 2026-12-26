---
title: Come si trovano le sezioni
description: La regola del rilevatore su cosa è una sezione, passo per passo.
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

Una sola regola definisce una sezione: **un tratto di corridoio massimale con una composizione del traffico quasi costante.** Il resto di questa pagina è quella frase, smontata.

{{diagram stretch-becomes-section}}

## 1. Prove

Ogni tracciato viene steso su una griglia di celle larghe circa {{fact sections.cellMetres}} metri. Per ogni cella il rilevatore registra quali tracciati la attraversano, e se ognuno passa una, due o tre o più volte. Il conteggio tiene conto della quota, così i tratti di un tornante non lo gonfiano.

## 2. Partizione del traffico

Le celle vicine si uniscono quando passano gli stessi tracciati, a meno di un tracciato per le oscillazioni del GPS, e quei tracciati passano lo stesso numero di volte. Due celle affiancate su una strada larga si uniscono. Un bivio spezza il tratto. Lo spezza anche un cambio nella frequenza d'uso della strada: il gambo di un lecca-lecca è percorso due volte e il suo anello una, e gambo e anello sono tratti diversi.

La sensibilità di divisione è la quota di traffico che un ramo deve portare prima di contare come bivio. Il valore predefinito è {{fact sections.divergencePercent}} percento.

## 3. Sopravvivono solo i confini visibili

Un taglio tra due tratti resta solo dove il ramo è a sua volta una sezione. Un taglio che nessuno potrebbe vedere sulla mappa chiuderebbe una sezione senza un motivo che tu possa indicare. Le inversioni a U, le bocche degli anelli e i posti dove molte attività partono o si fermano sono le eccezioni, perché ognuno è un motivo visibile per chiudere. La pagina della sezione nomina il motivo che ha tenuto per ciascuna estremità, come descrive [Leggere una sezione](../../reading-a-section/).

Le sezioni sono disgiunte per costruzione. Nessuna sovrapposizione viene tolta dopo.

## 4. Supporto

Un tratto diventa una sezione quando abbastanza attività lo coprono, e il numero dipende dalla lunghezza:

| Lunghezza | Visite necessarie |
|---|---|
| sotto {{fact sections.visitTiers.edge1}} m | {{fact sections.visitTiers.visits1}} |
| da {{fact sections.visitTiers.edge1}} a {{fact sections.visitTiers.edge2}} m | {{fact sections.visitTiers.visits2}} |
| da {{fact sections.visitTiers.edge2}} a {{fact sections.visitTiers.edge3}} m | {{fact sections.visitTiers.visits3}} |
| {{fact sections.visitTiers.edge3}} m e oltre | {{fact sections.visitTiers.visits4}} |

Una libreria con più di {{fact sections.visitTiers.libraryOver}} attività richiede {{fact sections.visitTiers.libraryExtra}} visita in più in ogni riga. C'è anche una lunghezza minima, {{fact sections.minLengthMetres}} metri di default.

## 5. Geometria

Il pezzo di tratto di ogni attività viene ridotto a un solo passaggio. Il rilevatore sceglie il medoide, l'attività più vicina a tutte le altre, e disegna la sezione lungo i punti di quell'attività. Gli altri passaggi vengono misurati rispetto a quella linea per calcolare l'affidabilità e la dispersione della sezione. Una sezione è sempre terreno che qualcuno ha percorso. Non è mai una media e non è mai cucita da più attività.

## 6. Quando una linea si sposta

Una nuova attività può far preferire al rilevatore una linea leggermente diversa per una sezione. Una linea che si sposta di lato fino a {{fact sections.sidewaysWaitMetres}} metri, e i cui estremi si muovono di meno di {{fact sections.endWaitMetres}} metri, viene ridisegnata subito. Una linea che si sposta di più di lato, o il cui estremo si muove di più, aspetta che {{fact sections.changeConfirmations}} attività di fila la disegnino lì. Una sezione il cui uso passa a un sentiero accanto al vecchio lo segue, ma due sentieri a pochi metri l'uno dall'altro non possono alternarsi nell'essere disegnati. Le attività sincronizzate insieme contano una ciascuna, quindi una libreria sincronizzata in un colpo solo finisce sulla stessa linea di una sincronizzata uscita per uscita.

## Un solo gruppo

Di default tutti gli sport vengono rilevati insieme, quindi una strada che condividono chi corre e chi pedala porta i passaggi di entrambi. Lo sport della sezione si ricava dai passaggi dopo il taglio.
