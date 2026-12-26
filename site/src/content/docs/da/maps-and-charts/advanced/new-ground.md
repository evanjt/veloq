---
title: Nyt land
description: Hvad tallet for nyt land på en aktivitet tæller, hvorfor det er fliser og ikke distance, og hvornår det ændrer sig.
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

En aktivitet kan fortælle, hvor meget af dens terræn der var nyt: den andel af det sted, du kom, som ingen tidligere aktivitet havde været.

{{diagram new-ground-measured}}

## Fliser, ikke veje

Terrænet måles ikke i meter ny vej. Kortet er skåret i et fast gitter af fliser ved zoom {{fact maps.newGroundZoom}}, og en aktivitets terræn er den mængde fliser, dens spor rører ved, også fliser, linjen kun krydser. Nyt land er den andel af de fliser, som ingen tidligere aktivitet har rørt ved.

Appen siger det samme ved siden af tallet: "{{label activity.explanations.newGround}}"

Fordi gitteret er fast, afgør placeringen af en flisegrænse, om to veje tæt på hinanden deler en flise. To parallelle gader kan ligge i samme flise, og så tæller den anden ikke som ny. Én gade kan også ligge hen over en grænse og røre to. Tallet er et mål for dækning i forhold til gitteret, og mere påstår det ikke.

## Rækkefølgen betyder noget

Aktiviteter tages i den rækkefølge, de blev startet. Den første aktivitet er helt ny, og hver senere måles mod alt det foregående. En aktivitets tal afhænger altså af hele dit tidligere bibliotek og ikke af aktiviteten alene, og tallene regnes ud igen, samlet, hver gang biblioteket ændrer sig.

Fjerner du en aktivitet, ryddes de og regnes forfra, for terræn, som kun den aktivitet dækkede, er nyt for dem efter den.

## Hvad kortet viser

Aktivitetens statistik viser **{{label activity.stats.newGround}}** som en procent, rundet ned, med **{{label activity.stats.newGroundTiles}}** og **{{label activity.stats.newGroundNewTiles}}** under.

{{walk activity-new-ground}}

En aktivitet uden gemt spor har intet tal. Det har en aktivitet, hvis spor ikke kan læses eller ikke har et gyldigt punkt, heller ikke, og den bidrager ikke til det terræn, senere aktiviteter sammenlignes med.
