---
title: Styles de carte et couverture satellite
description: Ce que dessinent Clair, Sombre, Satellite et Smart, et pourquoi l'imagerie est nette dans certains pays et pas dans d'autres.
sidebar:
  order: 2
translatedFrom: 3729ae6b43bcf6fe0d99545809063e5859d2c19a
claims:
  - says: The map styles are light, dark and satellite, and the choice may also be Smart; each activity type can override the default.
    proof: src/features/maps/components/mapStyles.ts#MapStyleChoice
  - says: Smart draws imagery only when the phone is online and a regional survey covers the ground, and draws the fallback map everywhere else.
    proof: src/features/maps/lib/drawnMapStyle.ts#drawnMapStyle
  - says: The fallback is the theme's own map unless Light or Dark is chosen, and it is offered only while some choice is Smart.
    proof: src/features/settings/components/MapsSection.tsx#MapsSection
  - says: Satellite imagery is never kept on the phone, so a Satellite choice offline draws the theme's map.
    proof: src/features/maps/lib/drawnMapStyle.ts#drawnMapStyle
  - says: Imagery is asked of regional providers first, each answering only the tiles inside its own boxes and zoom range, and a global layer with no box answers everywhere.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#candidates
  - says: Imagery counts as sharp where any regional provider's box shares ground with the map, and the global layer does not count.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#imagery_sharp
  - says: The global layer loses detail past tile zoom 14.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#SATELLITE_COMPOSITE
  - says: A provider that answers a tile with a known blank picture where it has no imagery is treated as having no tile, and the next provider is asked.
    proof: modules/veloqrs/rust/veloqrs/src/basemap/composite.rs#BlankTile
  - says: A global map settles Smart once, from the ground it first opens on, and does not change style as you pan.
    proof: src/features/maps/hooks/useOpenImagerySharp.ts#useOpenImagerySharp
  - says: The regional providers are national or state aerial surveys, such as swisstopo, IGN, NAIP, and the German Länder, and the global layer is Sentinel-2 cloudless.
    proof: src/features/maps/styles/satelliteSources.ts#SATELLITE_SOURCES
  - says: Each source's credit is shown on the map and in full on the licences screen.
    proof: src/features/maps/lib/mapSourceCredits.ts#MAP_SOURCE_CREDITS
---

Sous {{label navigation.settings}}, {{label settings.maps}}, **{{label settings.defaultStyle}}** choisit ce qu'une carte dessine : la carte claire, la carte sombre, l'imagerie satellite, ou **{{label settings.smartSatellite}}**. **{{label settings.customiseByActivity}}** laisse un type d'activité utiliser un autre style, ou un autre réglage 3D, que le reste.

{{walk settings-maps}}

## Ce que dessine chaque style

Les styles clair et sombre sont la carte vectorielle : routes, eau et libellés dessinés sur le téléphone à partir de tuiles. {{label settings.satellite}} est de la photographie aérienne. **{{label settings.smartSatellite}}** est les deux : de l'imagerie là où elle est nette, la carte vectorielle là où elle ne l'est pas.

## Pourquoi l'imagerie est nette quelque part

Aucun fournisseur n'a de photographie nette du monde entier. Veloq en interroge plusieurs.

- **Les fournisseurs régionaux** sont des relevés aériens nationaux ou d'État, comme swisstopo pour la Suisse, l'IGN pour la France, NAIP pour les États-Unis, et les relevés de plusieurs Länder allemands et d'autres pays. Chacun ne répond que pour le terrain situé dans ses propres cadres et ses propres niveaux de zoom, et l'appli les range dans un ordre qui dit lequel se dessine par-dessus quand deux se chevauchent.
- **La couche mondiale** est l'imagerie Sentinel-2 sans nuages. Elle répond partout, et perd en détail au-delà du zoom de tuile 14, donc de près elle est floue.

Une tuile est demandée au fournisseur régional qui tient ce terrain. La zone d'un fournisseur est un rectangle posé sur un pays qui n'en est pas un, donc près d'une frontière il peut répondre avec une image qu'il garde pour « pas d'imagerie ici ». Veloq connaît ces images, les traite comme une absence de tuile, et interroge le fournisseur suivant.

## Ce que fait Smart

{{diagram map-picks-satellite}}

Smart, c'est « de l'imagerie seulement quand elle est nette ». L'imagerie est dessinée quand le téléphone est en ligne et qu'un fournisseur régional couvre le terrain que la carte montre. Ailleurs, la carte de repli est dessinée, et le réglage **{{label settings.smartFallback}}** dit laquelle : **{{label settings.smartFallbackTheme}}** suit le thème clair ou sombre de l'appli, ou tu peux la fixer sur {{label settings.light}} ou {{label settings.dark}}. Ce réglage n'apparaît que lorsqu'un des choix est Smart.

La netteté se demande pour le terrain que la carte montre. La carte d'une activité s'informe sur son itinéraire. La carte de tout le reste s'informe une seule fois, sur le terrain où elle s'ouvre d'abord, et garde sa réponse, pour que le style ne change pas sous tes doigts quand tu fais défiler la carte.

## Satellite hors ligne

L'imagerie n'est jamais gardée sur le téléphone. Hors ligne, il n'y a rien à dessiner, donc une carte réglée sur Satellite dessine à la place la carte vectorielle du thème. Ton choix reste intact, et l'imagerie revient avec la connexion. La carte vectorielle est gardée, c'est pourquoi c'est elle qui remplace : voir [Cartes hors ligne](../offline-maps/).

## Crédits

Chaque source demande à être créditée. La carte montre un court crédit pour la source qu'elle dessine, et l'écran des licences donne chaque crédit et chaque licence en entier.
