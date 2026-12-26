---
title: Quando una sezione o un percorso cambia
description: Perché una linea si sposta, si divide, si unisce o se ne va, perché possono servire alcune attività e come leggere cosa è cambiato.
sidebar:
  order: 5
translatedFrom: cff8332c0a912a974892fecfe5dcccf3d6278865
claims:
  - says: A line that moves a little sideways, with its ends close to where they were, is redrawn at once. A larger move waits until several activities in a row draw it there.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#RECUT_SIDEWAYS_M
  - says: A section that is no longer found is dissolved only after the same run of activities, so one activity cannot make it leave.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#DEFAULT_K
  - says: A longer cut that leaves off more than a set share of a section's activities is separate ground, and splits off.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#SPLIT_SHED_SHARE
  - says: When two sections turn out to be the same ground, one takes the other over, and a much shorter section does not take a much longer one's ground.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/identity.rs#MERGE_SIZE_RATIO
  - says: A section that left keeps its ground for a number of arrivals, and ground that forms again within it comes back as the same section.
    proof: modules/veloqrs/rust/tracematch/src/sections/identity.rs#TOMBSTONE_HORIZON_STEPS
  - says: A re-cut recalculates the record when the old best time was set over a different extent.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/history.rs#KIND_PR_REBASED
  - says: Putting a stored version back pins it, and the pin stays until the athlete lets go of it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/sections/history.rs#KIND_REVERTED
  - says: The Sections tab of an activity shows the newest change that names the activity under the section's row, and the changes of sections with no row below the list.
    proof: src/features/activity/components/ActivitySectionsSection.tsx
  - says: A change on an activity opens the section's history at that entry, which stays marked.
    proof: src/features/routes/screens/SectionHistoryCard.tsx
  - says: A section that merged or dissolved keeps its history, and its page points to the section that took over.
    proof: src/features/routes/screens/SectionHistoryCard.tsx
  - says: A route's history records activities joining and leaving, taking in and merging into other routes, splitting and dissolving.
    proof: modules/veloqrs/rust/veloqrs/src/migrations/m20261224_160832_route_history.sql
---

Le tue sezioni non vengono disegnate una volta e lasciate lì. Ogni nuova attività è una prova in più, e ogni tanto le prove dicono che una linea era disegnata un po' storta. Veloq la ridisegna e scrive il perché.

## Cosa fa cambiare una sezione

- **Una linea si sposta.** Le nuove attività stanno un po' di lato rispetto alla vecchia linea, quindi la linea viene disegnata di nuovo sopra di loro. La sezione è la stessa sezione su un terreno leggermente diverso.
- **Una sezione si divide.** Un taglio più lungo è un ridisegno solo finché tiene le attività della sezione. Quando ne lascerebbe fuori più del {{fact sections.splitShedPercent}} per cento, è un terreno a sé e si stacca come sezione propria.
- **Due sezioni si uniscono.** Due linee si rivelano un unico pezzo di terreno. Una prende il sopravvento e l'altra viene ritirata dentro di lei. Una sezione molto più corta non prende mai il terreno di una molto più lunga.
- **Una sezione se ne va.** Il terreno smette di essere trovato, quindi la sezione viene sciolta.

Puoi anche cambiare una sezione tu stesso, e anche questo finisce nella sua cronologia. [Correggere una sezione](../fixing-a-section/) spiega come.

## Perché servono più attività

Un'attività strana non dovrebbe ridisegnare le tue sezioni. Una linea che si sposta fino a {{fact sections.sidewaysWaitMetres}} metri di lato, con le estremità che si muovono meno di {{fact sections.endWaitMetres}} metri, viene ridisegnata subito. Qualsiasi cosa più grande aspetta finché {{fact sections.changeConfirmations}} attività di fila non la chiedono. Una sezione che smette di essere trovata viene sciolta solo dopo la stessa serie.

Quindi un cambiamento compare qualche attività dopo il primo segnale. Sincronizza una libreria tutta in una volta e finisce sulle stesse linee di una sincronizzata un'uscita alla volta.

## Dove si vede un cambiamento

Apri un'attività e tocca la scheda **{{label activityDetail.tabs.sections}}**. Una sezione la cui linea è cambiata intorno a quell'attività lo dice in una riga sotto la sua. Una sezione senza riga sull'attività elenca il suo cambiamento nella scheda **{{label sectionHistory.changesTitle}}** sotto l'elenco.

Tocca un cambiamento per aprire la **{{label sectionHistory.title}}** della sezione. La voce da cui arrivi è segnata, e la pagina scorre fino a lei. Alla stessa pagina arrivi anche dal menu di una sezione.

{{walk activity-section-change}}

Un'attività era nei paraggi di un cambiamento. Non l'ha causato, quindi la riga dice cosa è successo alla sezione e non chi è stato.

## Leggere prima e dopo, e fissare una linea

Ogni voce dice cosa è cambiato e, quando può, perché: le estremità ora stanno dove la maggior parte delle tue attività fa inversione, oppure un tratto è stato tolto perché poche attività lo coprono. Sotto sono elencate le attività arrivate dopo il cambiamento.

Una voce di nuovo taglio ha un pulsante **{{label sectionHistory.beforeAndAfter}}**. Disegna sulla mappa solo la vecchia linea e la nuova, così vedi dove si separano. Una voce con una sola linea ha invece **{{label sectionHistory.showOnMap}}**.

Un nuovo taglio può spostare il record. Quando il vecchio miglior tempo era stato fatto su un'estensione diversa, il record viene ricalcolato per l'inizio e la fine attuali della sezione, e la voce lo dice. Le serie di piccoli ridisegni che non hanno spostato nulla vengono riunite in un'unica riga attenuata, come descrive [Leggere una sezione](../reading-a-section/).

**Cosa tiene una linea fissata.** La cronologia conserva versioni salvate della linea. **{{label sectionHistory.revert}}** ne rimette una e chiede prima. La sezione resta allora fissata a quella linea, e il rilevamento la lascia lì finché non tocchi **{{label sectionHistory.unpin}}**. Anche lo sblocco finisce nella cronologia, e da lì in poi il rilevamento disegna di nuovo la linea.

{{walk section-history}}

## Dove vanno le sezioni quando se ne vanno

Una sezione unita o sciolta non viene eliminata. La sua pagina si apre sulla sua cronologia, che dice che fine ha fatto. Una sezione unita rimanda a quella che l'ha assorbita, e una sezione con una linea salvata si può ripristinare. Quando il terreno si forma di nuovo entro {{fact sections.returnArrivals}} arrivi da quando una sezione se n'è andata, torna come quella stessa sezione, con il suo nome e la sua cronologia.

Anche le sezioni sostituite da un aggiornamento dell'app vengono conservate. Sono elencate sotto **{{label sectionHistory.seeRetired}}**, nelle impostazioni di percorsi e sezioni, e ripristinarne una la rimette com'era.

{{walk settings-routes-and-sections}}

## Percorsi

Un percorso è un gruppo di attività intere, quindi i suoi cambiamenti riguardano chi ci sta dentro. La sua cronologia dice quando un'attività è entrata o uscita, quando il percorso ha assorbito un altro percorso o si è unito a uno, quando un percorso si è staccato da lui, quando la sua attività di riferimento è cambiata e quando si è sciolto. Un'attività che entra mostra quanto bene corrispondeva. [Come si abbinano i percorsi](../advanced/how-routes-are-matched/) ha la regola.

Un percorso unito altrove conserva la sua cronologia, e la sua pagina rimanda al percorso che lo ha assorbito. Apri la cronologia di un percorso dalla sua pagina, come per una sezione.
