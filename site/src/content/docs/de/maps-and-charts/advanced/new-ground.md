---
title: Neues Terrain
description: Was die Zahl für neues Terrain bei einer Aktivität zählt, warum sie in Kacheln und nicht in Distanz gemessen wird und wann sie sich ändert.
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

Eine Aktivität kann sagen, wie viel ihres Geländes neu war: der Anteil dessen, wo du warst, das keine frühere Aktivität berührt hatte.

{{diagram new-ground-measured}}

## Kacheln, nicht Straßen

Das Gelände wird nicht in Metern neuer Straße gemessen. Die Karte ist in ein festes Raster aus Kacheln bei Zoom {{fact maps.newGroundZoom}} geschnitten, und das Gelände einer Aktivität ist die Menge der Kacheln, die ihre Spur berührt, auch Kacheln, die die Linie nur kreuzt. Neues Terrain ist der Anteil dieser Kacheln, den keine frühere Aktivität berührt hat.

Die App sagt das auch neben der Zahl: „{{label activity.explanations.newGround}}“

Weil das Raster fest ist, entscheidet die Lage einer Kachelgrenze, ob zwei nahe Straßen sich eine Kachel teilen. Zwei parallele Straßen können in einer Kachel liegen, und dann zählt die zweite nicht als neu. Eine Straße kann auch über einer Grenze liegen und zwei Kacheln berühren. Die Zahl misst die Abdeckung im Raster, und mehr behauptet sie nicht.

## Die Reihenfolge zählt

Aktivitäten werden in der Reihenfolge genommen, in der sie begonnen haben. Die erste Aktivität ist ganz neu, und jede spätere wird an allem davor gemessen. Die Zahl einer Aktivität hängt also von deiner ganzen früheren Bibliothek ab und nicht von der Aktivität allein, und die Zahlen werden jedes Mal komplett neu berechnet, wenn sich die Bibliothek ändert.

Entfernst du eine Aktivität, werden sie gelöscht und von vorn berechnet, denn Gelände, das nur diese Aktivität abgedeckt hat, ist für die späteren neu.

## Was die Karte zeigt

Die Statistik der Aktivität zeigt **{{label activity.stats.newGround}}** als Prozentwert, abgerundet, darunter **{{label activity.stats.newGroundTiles}}** und **{{label activity.stats.newGroundNewTiles}}**.

{{walk activity-new-ground}}

Eine Aktivität ohne gespeicherte Spur hat keine Zahl. Eine, deren Spur sich nicht lesen lässt oder keinen gültigen Punkt enthält, hat ebenfalls keine und trägt nichts zum Gelände bei, an dem spätere Aktivitäten gemessen werden.
