---
title: Terrain nouveau
description: Ce que compte le chiffre de terrain nouveau d'une activité, pourquoi ce sont des tuiles et pas une distance, et quand il change.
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

Une activité peut dire quelle part de son terrain était nouvelle : la part de là où tu es passé où aucune activité précédente n'était allée.

{{diagram new-ground-measured}}

## Des tuiles, pas des routes

Le terrain ne se mesure pas en mètres de route nouvelle. La carte est découpée en une grille fixe de tuiles au zoom {{fact maps.newGroundZoom}}, et le terrain d'une activité est l'ensemble des tuiles que sa trace touche, y compris les tuiles que la ligne ne fait que traverser. Le terrain nouveau est la part de ces tuiles qu'aucune activité précédente n'avait touchées.

L'appli le dit à côté du chiffre : « {{label activity.explanations.newGround}} »

Comme la grille est fixe, l'endroit où tombe la limite d'une tuile décide si deux routes voisines partagent une tuile. Deux rues parallèles peuvent tomber dans la même tuile, et la seconde ne compte alors pas comme nouvelle. Une rue peut aussi chevaucher une limite et toucher deux tuiles. Le chiffre mesure une couverture par rapport à la grille, ce qu'il dit être.

## L'ordre compte

Les activités sont prises dans l'ordre où elles ont commencé. La première est entièrement nouvelle, et chaque activité suivante est mesurée contre tout ce qui précède. Le chiffre d'une activité dépend donc de toute ta bibliothèque antérieure, pas de l'activité seule, et les chiffres sont recalculés, en bloc, chaque fois que la bibliothèque change.

Retirer une activité les efface et recommence, puisqu'un terrain que seule cette activité couvrait est nouveau pour celles d'après.

## Ce que montre la carte

Les statistiques de l'activité montrent **{{label activity.stats.newGround}}** en pourcentage, arrondi à l'inférieur, avec **{{label activity.stats.newGroundTiles}}** et **{{label activity.stats.newGroundNewTiles}}** en dessous.

{{walk activity-new-ground}}

Une activité sans trace enregistrée n'a pas de chiffre. Une activité dont la trace est illisible, ou ne contient aucun point valide, n'en a pas non plus, et n'ajoute rien au terrain contre lequel les activités suivantes sont comparées.
