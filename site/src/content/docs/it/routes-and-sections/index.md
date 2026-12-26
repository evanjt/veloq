---
title: Percorsi e sezioni
description: Come Veloq trova le strade che fai e rifai, e cosa ne fa.
sidebar:
  order: 1
translatedFrom: bd6185168579224bc0bbe2577f8edaa4b7092c10
claims:
  - says: Routes and sections are found on the phone, from the GPS tracks already in your library.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs
  - says: A route groups whole activities that follow the same path.
    proof: modules/veloqrs/rust/tracematch/src/grouping.rs
---

Fai sempre le stesse strade. Veloq se ne accorge.

Un **percorso** è un'uscita intera che hai fatto più di una volta, come il giro della domenica. Una **sezione** è un tratto di strada dentro le tue uscite che continui ad attraversare, come la salita all'uscita dalla città. I percorsi rispondono a "come è andata questa attività rispetto alle altre?". Le sezioni rispondono a "come ho fatto quella salita, ogni volta?".

Entrambi si calcolano sul tuo telefono, da tracce che hai già. Per trovarli non viene inviato niente da nessuna parte.

## Parti da qui

- [In cinque minuti](in-five-minutes/): cosa vedrai e cosa toccare.
- [Leggere una sezione](reading-a-section/): i tempi, il record, la tendenza.
- [Correggere una sezione](fixing-a-section/): rinominare, tagliare, unire, spegnere.
- [Quando una sezione o un percorso cambia](when-a-section-changes/): perché una linea si sposta, si divide, si unisce o se ne va, e come leggerlo.
- [Seguire un percorso](following-a-route/): fare un percorso salvato con il telefono che tiene il punteggio.

## Il dettaglio

Per quando vuoi il metodo e i numeri.

- [Come si trovano le sezioni](advanced/how-sections-are-found/)
- [Come si abbinano i percorsi](advanced/how-routes-are-matched/)
- [Quando un tempo è un record](advanced/when-a-time-is-a-record/)
- [Regolazione](advanced/tuning/)
- [Costanti](advanced/constants/)
