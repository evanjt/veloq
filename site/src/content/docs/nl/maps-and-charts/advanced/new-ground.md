---
title: Nieuw terrein
description: "Wat het cijfer voor nieuw terrein bij een activiteit telt, waarom het tegels zijn en geen afstand, en wanneer het verandert."
sidebar:
  order: 6
translatedFrom: 1c8b38f485699629da8f6ab396140be3a2113abc
claims:
  - says: An activity's ground is the set of map tiles at one fixed zoom that its track touches, including the tiles a segment crosses.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/new_ground.rs
  - says: New ground is the share of those tiles that no earlier activity touched, with activities taken in the order they started.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/new_ground.rs#Covered
  - says: An activity with a stored track that cannot be read, or holds no valid point, has no fraction and adds nothing to the ground later activities are compared against.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/new_ground.rs#Novelty
  - says: The figures are rewritten whole, since an activity's value depends on every activity before it, and removing an activity clears and recomputes them.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/new_ground.rs
  - says: The activity's stats card shows the share, the tiles touched and the tiles not touched before, with the share rounded down to a whole number.
    proof: src/features/activity/components/stats/useActivityStats.ts
---

Een activiteit kan zeggen hoeveel van haar terrein nieuw was: het deel van waar je kwam dat geen eerdere activiteit had bezocht.

{{diagram new-ground-measured}}

## Tegels, geen wegen

Het terrein wordt niet gemeten in meters nieuwe weg. De kaart is in een vast raster van tegels gesneden op zoom {{fact maps.newGroundZoom}}, en het terrein van een activiteit is de set tegels die haar track raakt, ook tegels die de lijn alleen kruist. Nieuw terrein is het deel van die tegels dat geen eerdere activiteit raakte.

De app zegt dat ook naast het cijfer: "{{label activity.explanations.newGround}}"

Omdat het raster vast ligt, bepaalt de plek van een tegelgrens of twee wegen vlak bij elkaar een tegel delen. Twee parallelle straten kunnen in één tegel vallen, en dan telt de tweede niet als nieuw. Eén straat kan over een grens liggen en twee tegels raken. Het cijfer meet dekking tegen het raster, en dat is wat het zegt te zijn.

## Volgorde telt

Activiteiten worden genomen in de volgorde waarin ze begonnen. De eerste activiteit is helemaal nieuw, en elke latere wordt gemeten tegen alles ervoor. Het cijfer van een activiteit hangt dus af van je hele eerdere bibliotheek en niet van de activiteit alleen. Als de bibliotheek verandert, worden de cijfers opnieuw als geheel uitgerekend.

Een activiteit verwijderen wist ze en begint opnieuw, want terrein dat alleen die activiteit dekte is nieuw voor de activiteiten erna.

## Wat de kaart toont

De statistieken van de activiteit tonen **{{label activity.stats.newGround}}** als percentage, naar beneden afgerond, met **{{label activity.stats.newGroundTiles}}** en **{{label activity.stats.newGroundNewTiles}}** eronder.

{{walk activity-new-ground}}

Een activiteit zonder bewaarde track heeft geen cijfer. Een activiteit waarvan de track niet te lezen is of geen geldig punt bevat heeft er ook geen, en voegt niets toe aan het terrein waartegen latere activiteiten worden vergeleken.
