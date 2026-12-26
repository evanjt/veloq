---
title: "Het detectielab"
description: "Hoe een computer instellingen voor secties en routegroepering uitprobeert op één rijgebied voordat er iets wordt bewaard."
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

In het lab zie je wat een detectie-instelling zou doen voordat hij het doet. Een instelling echt veranderen betekent dat de telefoon de hele bibliotheek opnieuw analyseert. Het lab draait dezelfde detectie op één rijgebied en tekent het resultaat naast wat je nu hebt.

{{walk connect-detection-lab}}

## Wat het toont

**{{label connectPage.detectionLab.mode}}** kiest wat wordt uitgeprobeerd: de sectie-instellingen, of **{{label connectPage.detectionLab.modeGrouping}}**. **{{label connectPage.detectionLab.area}}** noemt de plekken waar je het meest rijdt, elk met naam en bezoeken, en de eerste is gekozen tot je een andere kiest. **{{label connectPage.detectionLab.values}}** zijn schuifregelaars over de bereiken waarover de engine is gedraaid, beginnend bij de waarden die de telefoon nu heeft.

In de sectiemodus tekent de kaart de secties die de telefoon nu heeft, en wat de nieuwe waarden zouden veranderen. De legenda noemt de drie dingen die je aan de kleuren kunt aflezen: **{{label connectPage.detectionLab.legendRidden}}**, **{{label connectPage.detectionLab.legendMerged}}** en **{{label connectPage.detectionLab.legendDropped}}**. **{{label connectPage.detectionLab.changes}}** noemt elke sectie en wat er aan verandert, of zegt **{{label connectPage.detectionLab.noChanges}}**

In de groeperingsmodus telt de pagina de routes: **{{label connectPage.detectionLab.groupingNowThen}}**.

## Hoe een proef loopt

Een schuifregelaar loslaten start een run op de telefoon, en de pagina toont de voortgang. De telefoon heeft één plek voor een sectierun, en zijn eigen voorvertoningsscherm gebruikt dezelfde. Laat je dus een schuifregelaar los terwijl er een run bezig is, dan wordt die run geannuleerd en start er een andere. Een antwoord dat voor de eerdere run binnenkomt wordt genegeerd, zodat de kaart nooit een mix van twee tekent.

Draait de telefoon een eigen voorvertoning, dan zegt het lab **{{label connectPage.detectionLab.busy}}** Houdt hij detectie tegen terwijl ander werk klaar komt, dan zegt het **{{label connectPage.detectionLab.held}}** en een voorvertoning die niet af kwam noemt het tijdstip waarop hij weer kan draaien.

Het lab vergelijkt zelf niets. De engine bouwt de lijst ervoor en de lijst erna, en zegt welke sectie bij welke hoort, zodat het lab en de eigen voorvertoning van de telefoon het eens zijn.

Een waarde die je typt en die de engine zou weigeren wordt niet geprobeerd. Het lab houdt die vast die de telefoon heeft.

## Bewaren of weggaan

**{{label settings.previewKeep}}** past de waarden toe op de telefoon, na een bevestiging die zegt wat het kost: **{{label settings.previewKeepWarning}}** Bij de groepering zegt hij **{{label settings.groupingKeepWarning}}** **{{label settings.previewDiscard}}** gooit ze weg. De pagina verlaten met geprobeerde waarden vraagt eerst, en de waarden worden niet bewaard.

Wat de waarden betekenen, en wat elk met de secties doet, staat bij [Afstemmen](../../../routes-and-sections/advanced/tuning/). Dezelfde proef draait op de telefoon onder Instellingen, in de voorvertoning van secties.
