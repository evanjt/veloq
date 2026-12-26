---
title: Registreringslaboratoriet
description: Hvordan en computer prøver indstillinger for strækninger og rutegruppering mod ét kørselsområde, før nogen af dem beholdes.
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

Laboratoriet er stedet, hvor du kan se, hvad en registreringsindstilling ville gøre, før den gør det. At ændre en indstilling for alvor betyder, at telefonen analyserer hele biblioteket igen. Laboratoriet kører den samme registrering på ét kørselsområde og tegner resultatet ved siden af det, du har nu.

{{walk connect-detection-lab}}

## Hvad det viser

**{{label connectPage.detectionLab.mode}}** vælger, hvad der prøves: indstillingerne for strækninger eller **{{label connectPage.detectionLab.modeGrouping}}**. **{{label connectPage.detectionLab.area}}** lister de steder, du kører mest, hver med navn og besøg, og den første er valgt, indtil du vælger en anden. **{{label connectPage.detectionLab.values}}** er slidere over de intervaller, motoren blev kørt over, og starter ved de værdier, telefonen har nu.

I strækningstilstanden tegner kortet de strækninger, telefonen har nu, og hvad de nye værdier ville ændre. Signaturforklaringen nævner de tre ting, du kan læse ud af farverne: **{{label connectPage.detectionLab.legendRidden}}**, **{{label connectPage.detectionLab.legendMerged}}** og **{{label connectPage.detectionLab.legendDropped}}**. **{{label connectPage.detectionLab.changes}}** lister hver strækning og hvad der ændrer sig ved den, eller siger **{{label connectPage.detectionLab.noChanges}}**

I grupperingstilstanden tæller siden ruterne: **{{label connectPage.detectionLab.groupingNowThen}}**.

## Hvordan et forsøg kører

Når du slipper en slider, starter en kørsel på telefonen, og siden viser dens fremdrift. Telefonen har én plads til en strækningskørsel, og dens egen forhåndsvisningsskærm bruger den samme. Så at slippe en slider, mens en kørsel er i gang, annullerer den kørsel og starter en anden, og et svar, der kommer for den tidligere kørsel, droppes, så kortet aldrig tegner en blanding af to.

Hvis telefonen kører en forhåndsvisning af sin egen, siger laboratoriet **{{label connectPage.detectionLab.busy}}** Hvis den holder registreringen tilbage, mens andet arbejde bliver færdigt, siger det **{{label connectPage.detectionLab.held}}**, og en forhåndsvisning, der ikke blev færdig, nævner det tidspunkt, den kan køre igen.

Laboratoriet sammenligner ikke selv noget. Motoren bygger listen før og listen efter og siger, hvilken strækning der parres med hvilken, så laboratoriet og telefonens egen forhåndsvisning er enige.

En værdi, du skriver, som motoren ville afvise, prøves ikke. Laboratoriet beholder den, telefonen har.

## At beholde eller forlade

**{{label settings.previewKeep}}** anvender værdierne på telefonen, efter en bekræftelse, der siger, hvad det koster: **{{label settings.previewKeepWarning}}** For grupperingen siger den **{{label settings.groupingKeepWarning}}** **{{label settings.previewDiscard}}** dropper dem. At forlade siden med værdier prøvet spørger først, og værdierne beholdes ikke.

Hvad værdierne betyder, og hvad hver gør ved strækningerne, står under [Finjustering](../../../routes-and-sections/advanced/tuning/). Det samme forsøg kører på telefonen under Indstillinger, i forhåndsvisningen af strækninger.
