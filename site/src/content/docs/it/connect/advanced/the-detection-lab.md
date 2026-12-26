---
title: Il laboratorio di rilevamento
description: Come un computer prova le impostazioni di sezioni e raggruppamento dei percorsi su una sola zona di uscite, prima che qualcuna venga tenuta.
sidebar:
  order: 2
translatedFrom: cc5f4882069cb01673fab747db34195b7ff04537
claims:
  - says: The lab offers the section settings or the route grouping, and the address holds the mode, the riding area and each value under trial.
    proof: web/connect/detectionLab.ts#labMode
  - says: The phone is asked for the riding areas, ranked by visits, and the first is chosen unless the address names another.
    proof: web/connect/detectionLab.ts#labArea
  - says: The lab is offered only when the phone lists every method it asks.
    proof: web/connect/detectionLab.ts#labListed
  - says: A section run is one slot on the phone, shared with its own preview screen, so a release while a run is in flight cancels it and starts another, and an answer about a superseded run changes nothing.
    proof: web/connect/detectionLab.ts
  - says: A value the engine would refuse is the held one.
    proof: web/connect/detectionLab.ts#trialOf
  - says: The before and after lists and the pairing of their sections come from the engine, and the page compares nothing.
    proof: web/connect/detectionLab.ts
  - says: Leaving the lab with values tried drops them, and keeping them asks first, because it analyses the whole library again.
    proof: web/connect/pages/DetectionLab.tsx
  - says: Detection is held while the phone finishes other work, and the lab says so and lifts by itself.
    proof: web/connect/pages/DetectionLab.tsx
---

Il laboratorio è dove vedi cosa farebbe un'impostazione di rilevamento prima che lo faccia. Cambiare un'impostazione sul serio vuol dire che il telefono analizza di nuovo tutta la libreria. Il laboratorio esegue lo stesso rilevamento su una sola zona e disegna il risultato accanto a ciò che hai adesso.

{{walk connect-detection-lab}}

## Cosa mostra

**{{label connectPage.detectionLab.mode}}** sceglie cosa si prova: le impostazioni delle sezioni, oppure **{{label connectPage.detectionLab.modeGrouping}}**. **{{label connectPage.detectionLab.area}}** elenca i posti dove esci di più, ciascuno con nome e visite, e il primo è scelto finché non ne scegli un altro. **{{label connectPage.detectionLab.values}}** sono cursori sugli intervalli su cui il motore è stato eseguito, a partire dai valori che il telefono ha adesso.

Nella modalità sezioni, la mappa disegna le sezioni che il telefono ha ora e ciò che i nuovi valori cambierebbero. La legenda nomina le tre cose che leggi dai colori: **{{label connectPage.detectionLab.legendRidden}}**, **{{label connectPage.detectionLab.legendMerged}}** e **{{label connectPage.detectionLab.legendDropped}}**. **{{label connectPage.detectionLab.changes}}** elenca ogni sezione e cosa ne cambia, oppure dice **{{label connectPage.detectionLab.noChanges}}**

Nella modalità raggruppamento la pagina conta i percorsi: **{{label connectPage.detectionLab.groupingNowThen}}**.

## Come funziona una prova

Rilasciare un cursore avvia un'esecuzione sul telefono, e la pagina ne mostra l'avanzamento. Il telefono ha un solo posto per l'esecuzione delle sezioni, e la sua anteprima lo usa allo stesso modo. Quindi rilasciare un cursore mentre un'esecuzione è in corso la annulla e ne avvia un'altra, e una risposta che arriva per quella precedente viene scartata, così la mappa non disegna mai un miscuglio di due.

Se il telefono sta eseguendo un'anteprima per conto suo, il laboratorio dice **{{label connectPage.detectionLab.busy}}** Se sta trattenendo il rilevamento mentre finisce altro lavoro, dice **{{label connectPage.detectionLab.held}}** e un'anteprima che non è finita indica l'ora in cui può ripartire.

Il laboratorio non confronta niente da sé. Il motore costruisce l'elenco di prima e quello di dopo, e dice quale sezione corrisponde a quale, così il laboratorio e l'anteprima del telefono sono d'accordo.

Un valore digitato che il motore rifiuterebbe non viene provato: il laboratorio tiene quello che ha il telefono.

## Tenere o lasciare

**{{label settings.previewKeep}}** applica i valori al telefono, dopo una conferma che dice cosa costa: **{{label settings.previewKeepWarning}}** Per il raggruppamento dice **{{label settings.groupingKeepWarning}}** **{{label settings.previewDiscard}}** li scarta. Lasciare la pagina con dei valori provati chiede prima, e i valori non vengono tenuti.

Cosa significano i valori, e cosa fa ognuno alle sezioni, sta in [Regolazione](../../../routes-and-sections/advanced/tuning/). La stessa prova gira sul telefono nelle Impostazioni, nell'anteprima delle sezioni.
