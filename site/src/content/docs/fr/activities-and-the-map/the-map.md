---
title: La carte
description: Toutes les activités sur une seule carte, ses filtres et ses calques, ce que fait un toucher, et ce qui passe sous un point.
sidebar:
  order: 7
translatedFrom: 98065b794518dc79b050e7c25e3d4f309326e82b
claims:
  - says: The Map tab draws a dot per activity in the sport's colour, clusters dots when they are close, fades them over a year, and draws tracks from zoom 11.
    proof: src/features/maps/lib/regionalMapLayerSpecs.ts
  - says: The map's filters are sport chips, a period, date, distance, duration and climb sliders, and a name search that lists five at most.
    proof: src/features/maps/lib/mapPeriod.ts
  - says: Map layers turns on 3D, Activities, Sections, Heatmap and Routes, and holds fit all activities.
    proof: src/features/maps/components/MapLayersMenu.tsx
  - says: Sections appear on their own from zoom 13 and go below zoom 11 until you switch them yourself.
    proof: src/features/maps/hooks/useSectionAutoToggle.ts
  - says: With the heatmap on, tapping bare map from zoom 11 lists the activities under the tap, grouped by route and section.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/under_point.rs
  - says: At most 500 activities are listed under a tap and 100 tracks are drawn.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/under_point.rs
  - says: The raised filters' Apply to heatmap switch decides whether the filter also narrows the heatmap and what a tap under it lists.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/tiles/kept.rs
---

L'onglet **{{label navigation.map}}** montre toutes tes activités sur une seule carte.

{{walk tab-map}}

## Ce que tu vois

Chaque activité est un point de la couleur de son sport, si bien qu'une boucle à pied et une boucle à vélo ne se ressemblent pas. Les points proches se regroupent en un seul avec un compteur. Un point pâlit avec l'âge, de la pleine couleur pour une activité récente jusqu'à environ un tiers pour une activité d'un an ou plus. Zoome jusqu'à la largeur d'une ville environ et les tracés se dessinent. La carte s'ouvre sur toute la période et là où tu l'avais laissée.

## Filtres

La feuille du bas a deux hauteurs. Abaissée, elle montre des pastilles de sport avec leurs nombres, la période et une ligne de décompte. Relevée, avec **{{label mapScreen.showFilters}}**, elle ajoute une recherche par nom et des curseurs pour la date, la distance, la durée et le dénivelé. Un curseur applique le filtre quand tu relâches une poignée. **{{label mapScreen.applyFilterToHeatmap}}** règle si le filtre restreint aussi la carte de chaleur. Activé, la carte de chaleur ne montre que les activités que le filtre garde. Désactivé, elle montre toute la bibliothèque tandis que les points et les tracés suivent toujours le filtre. L'interrupteur est grisé, avec la raison, tant que la carte de chaleur est désactivée dans Réglages ou masquée dans **{{label maps.layers}}**.

Avec la correspondance d'itinéraires activée et au moins un itinéraire ou une section dans la bibliothèque, la ligne de période se termine par **{{label settings.routesAndSections}}**, qui ouvre la liste des itinéraires.

- **Période :** toute la période, cette année, six mois, trois mois, un mois, une semaine.
- **Date :** une plage de jours personnalisée, que le bouton de période nomme alors. Choisir de nouveau une période la remplace.
- **Distance et durée :** une borne basse et une borne haute, qui couvrent la plus courte et la plus longue des activités des sports choisis. La distance est en miles si les réglages sont impériaux.
- **Dénivelé :** le bouton Climb propose Total et Per km (Per mile en unités impériales) sur une seule barre, comme dans le fil, et les deux se combinent. Une activité sans dénivelé, ou de moins d'un kilomètre pour Per km, est écartée tant que la barre est réglée. La feuille abaissée nomme un dénivelé réglé et l'efface avec les autres filtres masqués. Le bouton est absent quand aucune activité n'a de dénivelé.
- **Nom :** cinq résultats au plus. Choisis-en un et la carte se déplace vers lui et ouvre sa fenêtre.

La ligne de décompte se lit par exemple « 40 activities · 38 on the map ». Touche-la pour voir combien n'ont pas de GPS et combien sont encore en cours de téléchargement. <!-- figure: an example of the count line, not a stored figure -->

## Calques

**{{label maps.layers}}** s'ouvre sur Clair, Sombre et Satellite côte à côte, et un toucher règle le style de carte voulu. Le satellite est grisé hors ligne. Dessous, il active ou désactive le relief 3D, les activités, les sections, la carte de chaleur et les itinéraires, chacun avec une légende de ses couleurs. Il contient aussi **{{label maps.fitAll}}**. Les itinéraires sont désactivés au départ. Les activités, la carte de chaleur et les itinéraires sont retenus d'une visite à l'autre. Les sections et la 3D ne le sont pas.

{{walk map-layers}}

Les sections s'activent d'elles-mêmes quand tu zoomes de près et se désactivent quand tu dézoomes, jusqu'à ce que tu les règles toi-même. Elles demandent que la correspondance d'itinéraires soit activée.

Les autres boutons ronds te ramènent une fois là où tu es et redressent une carte qui a tourné. Le relief 3D incline la carte que tu regardes.

## Toucher la carte

- Un groupe zoome sur ce qu'il contient.
- Les points au même endroit s'écartent en éventail.
- Une activité, une section ou un itinéraire ouvre une fenêtre. Quand plusieurs sections se trouvent sous le toucher, on te demande laquelle.

## Ce qui passe sous un point

Avec la carte de chaleur activée, touche la carte nue une fois assez zoomé pour que les tracés se dessinent, et Veloq liste ce qui est passé par là. La feuille s'intitule **{{label mapScreen.underPoint}}** et regroupe les activités par itinéraire, par section, et « not in a route ». Avec deux sortes de groupes, un filtre en choisit une. Choisis un groupe et ses tracés se dessinent, et une flèche ouvre l'itinéraire ou la section.

La feuille liste 500 activités au plus et dessine 100 tracés au plus, et dit « of » quand elle en a dessiné moins qu'elle n'en a trouvé. L'endroit du toucher compte pour une petite distance tout autour, si bien qu'un toucher à côté de la route trouve quand même la route. <!-- figure: the limits in persistence/under_point.rs -->

## La carte de chaleur

Active-la depuis les calques, ou désactive-la et supprime ses tuiles sous Réglages, Maps. Elle est dessinée sur ton téléphone à partir de tes propres tracés. Comment, et ce que veulent dire les couleurs, c'est dans [la carte de chaleur](../../maps-and-charts/advanced/the-heatmap/). Les styles de carte, le satellite et la 3D sont dans [styles de carte et couverture satellite](../../maps-and-charts/advanced/map-styles-and-satellite/) et [relief en 3D](../../maps-and-charts/advanced/terrain-3d/). Les cartes que tu as regardées restent disponibles hors ligne : [cartes hors ligne](../../maps-and-charts/advanced/offline-maps/).
