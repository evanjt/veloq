---
title: Modificare un'attività
description: Cambiare nome, sport e impegno, aggiungere etichette, esportare, nascondere un'attività dalla heatmap e cosa resta sul tuo telefono.
sidebar:
  order: 6
translatedFrom: f172cea0b198402b0cb215bc0fb1505812fb0bcc
claims:
  - says: Edit details changes the name, sport, description and effort, and the changes stay on the phone and are never sent to the source.
    proof: src/features/activity/lib/activityEdit.ts
  - says: The edit sheet shows the day the activity was last edited, and lists each edit with what it was and who made it.
    proof: src/features/activity/screens/ActivityEditSheet.tsx
  - says: A name takes up to 200 characters and a description up to 10,000.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/activity/edits.rs
  - says: A label takes up to 40 characters, an activity carries up to 20, and case does not matter.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/activity/labels.rs
  - says: GPX needs a track, FIT needs a track, recorded samples or strength sets, and JSON and CSV need strength sets.
    proof: src/features/activity/lib/activityExportAvailability.ts
  - says: Hiding an activity from the heatmap leaves it in lists, totals and sections.
    proof: src/features/activity/components/ActivityOverflowMenu.tsx
  - says: There is no way to delete a single activity on the phone outside Debug mode.
    proof: src/features/activity/components/ActivityOverflowMenu.tsx
---

Tutto parte dal menu **More options** dell'attività. Dentro trovi modifica, etichette, esportazione, crea sezione, nascondi dalla heatmap e un link all'attività su intervals.icu quando è stata intervals.icu a darle un nome.

{{walk activity-more-options}}

## Edit details

Puoi cambiare il nome, lo sport, la descrizione e l'impegno, da 1 a 10. Un nome può arrivare a 200 caratteri e una descrizione a 10.000.

Le modifiche restano su questo telefono. Sopravvivono a una sincronizzazione e non vengono mai rimandate alla fonte. Un campo che lasci uguale alla fonte continua a seguirla, quindi un cambio di nome su intervals.icu arriva comunque a un'attività di cui non hai toccato il nome. **Restore original** annulla la tua modifica.


La scheda mostra il giorno dell'ultima modifica. Uno sport impostato da una serie di sollevamento abbinata è segnato **set by pairing**, così si capisce che non è stato scelto da te. Sotto il modulo, **Changes** elenca ogni modifica con cosa era e chi l'ha fatta: tu, un computer collegato o un abbinamento.

{{walk activity-edit}}

## Etichette

Scrivi un'etichetta o scegline una che la libreria ha già. Sono tue, vivono su questo telefono e compaiono come chip nei filtri del feed. Un'etichetta può avere fino a 40 caratteri, un'attività ne porta fino a 20 e le maiuscole non contano. I tag di intervals.icu non vengono letti come etichette.

{{walk activity-labels}}

Rinominare o rimuovere un'etichetta in tutta la libreria si può fare solo da Veloq Connect, la pagina che raggiungi da un computer. Vedi [Connect](../../connect/).

## Esportazione

Un'attività si può salvare come:

| Formato | Richiede |
|---|---|
| GPX | una traccia |
| FIT | una traccia, campioni registrati o serie di forza |
| JSON, CSV | serie di forza |

Un formato che l'attività non può produrre è in grigio, con il motivo accanto.

{{walk activity-export}}

## Creare una sezione

**Create section** mette l'attività sulla mappa: tocca dove inizia la sezione, tocca dove finisce e salva. Vedi [percorsi e sezioni](../../routes-and-sections/).

## Nascondere dalla heatmap

Se nascondi un'attività dalla heatmap, resta nelle tue liste, nei totali e nelle sezioni. Viene solo tolta dal bagliore. In Impostazioni, poi Mappe, trovi l'elenco di ciò che hai nascosto, ognuna con un pulsante per mostrarla di nuovo.

{{walk settings-maps}}

## Eliminare

Nell'app non c'è modo di eliminare una singola attività, nemmeno da un computer collegato. Esistono nascondere un'attività dalla heatmap, escluderla da un percorso ed eliminare l'intera libreria. Vedi [eliminare](../../backup-and-privacy/deleting/).
