---
title: Offline-Karten
description: Was das Telefon speichert, damit eine Karte auch ohne Verbindung zeichnet, wie viel es speichern darf und was passiert, wenn eine Kachel fehlt.
sidebar:
  order: 4
translatedFrom: a75667e8a9a4b91f948628acf2616242d38b4538
claims:
  - says: Every map tile goes through one tile store on the phone, which can size it, evict from it and pre-seed it.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/mod.rs
  - says: The store holds ordinary tiles as they are browsed and a pinned base fetched around where your activities are, and a full store drops the least recently read ordinary tiles first.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/store.rs#put_inner
  - says: The pinned base is the low zooms around the bounds of your own activities, fetched after a sync stores a track, and costs at most the ground budget.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/preseed.rs#GROUND_BUDGET_BYTES
  - says: The switch that keeps the base is on until turned off, and with it off, or with 3D terrain off for every activity type, a sync fetches no ground or height tiles.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/preseed.rs#allowed_passes
  - says: The two lowest zooms of the world are carried inside the app, outside the store, its limit and its eviction.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/bundled.rs
  - says: The tile limit has a short list of choices and an installed value off the list is moved to the nearest choice at or below it.
    proof: src/features/maps/lib/tileCacheBudget.ts#clampTileCacheBudgetMb
  - says: A tile host that answered 404 for a tile is not asked again for that tile or any under it, and a timeout or a server error is asked again.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/notfound.rs
  - says: Satellite imagery and the 3D height tiles are not kept in caches of their own; offline the map falls back to the vector basemap.
    proof: src/features/maps/lib/tileCacheBudget.ts#LEGACY_SATELLITE_CACHE
  - says: Heatmap tiles are drawn from your tracks and kept apart from the map tile store.
    proof: src/features/maps/lib/heatmapTiles.ts
---

Veloq zeichnet seine Karten aus Kacheln. Eine Kachel ist ein kleines Karten-Quadrat, das von einem Kachel-Host geholt wird. Diese Seite sagt, welche Kacheln das Telefon behält und was es ohne Verbindung tut.

## Was gespeichert wird

Alle Kartenkacheln laufen über einen Speicher auf dem Telefon, in zwei Arten.

- **Kacheln, die du dir angesehen hast.** Verschiebe die Karte irgendwohin, und ihre Kacheln bleiben für das nächste Mal gespeichert.
- **Eine Basis rund um deine eigenen Aktivitäten.** Nachdem eine Synchronisierung eine Spur gespeichert hat, holt die App die niedrigen Zoomstufen rund um die Orte, an denen deine Aktivitäten waren, und heftet sie an. Eine angeheftete Kachel geht als Letzte. Ein Telefon, das synchronisiert und danach die Verbindung verliert, hat also noch eine Karte des Geländes, das du gefahren bist, und ein zufälliges Verschieben woanders ist längst verworfen, bevor sie fällt.

Die Basis ist auf {{fact maps.groundSeedMb}} MB begrenzt. Die zwei niedrigsten Zoomstufen der Welt liegen gar nicht im Speicher: Sie stecken in der App selbst, damit die Welt in ihrer weitesten Ansicht noch Küstenlinien zeichnet. Sie zählen nicht gegen das Limit und werden nie verdrängt.

{{diagram map-tile-answered}}

## Das Limit

**{{label settings.tileCacheLimit}}** ist das Meiste, was der Speicher halten darf. Zur Wahl stehen {{fact maps.tileBudgetChoicesMb}} MB, und der Standard ist {{fact maps.tileBudgetDefaultMb}} MB. Ist der Speicher voll, gehen die Kacheln zuerst, die am längsten nicht gelesen wurden, und die angeheftete Basis geht zuletzt. Hat ein Telefon einen Wert, den die Liste nicht mehr anbietet, wird er auf die größte Wahl darunter oder gleich gesetzt, und ein Wert, der nie ein Limit war, bekommt den Standard. Die Zeile zeigt, wie viel vom Limit belegt ist.

**{{label settings.tileCacheKeepAreas}}** unter dem Limit entscheidet, ob eine Synchronisierung die Basis überhaupt holt. Standardmäßig ist es an. Schaltest du es aus, werden keine neuen Gelände- und Höhenkacheln mehr geholt. Bereits gespeicherte Kacheln bleiben, bis das Limit sie verdrängt. Die Höhenkacheln warten außerdem, solange 3D-Gelände für jede Aktivitätsart aus ist.

## Was nicht gespeichert wird

Luftbilder werden nicht gespeichert, es gibt sie offline also nicht, und weder die Luftbilder noch die 3D-Höhenkacheln haben einen eigenen Cache. Offline zeichnet eine Karte, die auf Satellit steht, die Vektorkarte, die der Speicher behält; siehe [Kartenstile und Satellitenabdeckung](../map-styles-and-satellite/). Die 3D-Höhenkacheln werden im Hintergrund rund um deine eigenen Straßen in denselben Speicher geholt; siehe [3D-Gelände](../terrain-3d/).

Die Heatmap ist getrennt. Sie wird auf dem Telefon aus deinen Spuren gezeichnet, braucht keine Verbindung und hat ihren eigenen Speicher und ihren eigenen Schalter; siehe [Die Heatmap](../the-heatmap/).

## Wenn eine Kachel nicht zu bekommen ist

Ein Kachel-Host hält Luftbilder für ein Land, und ein Land ist kein Rechteck. Eine Karte nahe einer Grenze kann also Gelände anfragen, für das der Host nichts hat. Der Host antwortet, dass es diese Kachel nicht gibt. Veloq merkt sich diese Antwort für diese Kachel und für jede Kachel darunter, damit erneutes Verschieben über dasselbe Gelände nicht noch einmal fragt. Nur diese Antwort wird gemerkt: Ein Timeout oder ein Serverfehler heißt, dass der Host gerade einen schlechten Moment hat, und die Kachel wird erneut angefragt.
