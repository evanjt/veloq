---
title: Itinéraires et sections en cinq minutes
description: Ce que sont les itinéraires et les sections, où ils se trouvent dans l'appli, et les deux choses à faire en premier.
sidebar:
  order: 2
translatedFrom: 47d53dadff5eb30927239508013bf2c08ddb8f59
claims:
  - says: A route needs at least the minimum length, and its length must be close to the others in its group.
    proof: modules/veloqrs/rust/tracematch/src/grouping.rs#min_route_distance
  - says: A section needs at least the minimum number of visits, a shorter stretch needs more of them, and a large library needs one more.
    proof: modules/veloqrs/rust/tracematch/src/sections/unified.rs#required_visits_for_length
  - says: Detection runs on the phone, and settings let you switch route matching off.
    proof: src/i18n/locales/en-GB.json#routeMatchingOff
  - says: The Climb control on Sections offers one measure at a time, total climb or average grade, and choosing the other clears the band set.
    proof: src/features/routes/components/NarrowingPanel.tsx
  - says: A section's total climb is the figure its row prints, the loss of a descent, the gain of a climb, and none under the least the row prints.
    proof: modules/veloqrs/rust/veloqrs/src/sections/mod.rs#shown_elevation
  - says: A route's climb is the climb of its representative activity, and a route whose activity is under a kilometre has no climb per kilometre.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/routes_screen.rs
  - says: A section or route with no figure for the measure chosen is left out while a band of that measure is set.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/routes_screen.rs
  - says: Sections and routes share one narrowing panel, opened from the filters button on each list.
    proof: src/features/routes/components/NarrowingPanel.tsx
  - says: With the panel shut, each set filter is a chip that removes only itself, and clear all appears once two are set.
    proof: src/features/routes/components/CatalogueListHeader.tsx
  - says: Within keeps the sections and routes within 5, 10, 25 or 50 km of you, and asks for your location first.
    proof: src/features/routes/lib/routesScreenQuery.ts#WITHIN_KM_STEPS
---

Ouvre **{{label settings.routesAndSections}}** dans les réglages pour voir ce que Veloq a trouvé. Tout ce qui figure sur cette page vient d'activités que tu as déjà synchronisées.

{{walk settings-routes-and-sections}}

## Itinéraires

Un itinéraire est un groupe d'activités qui ont suivi le même chemin. Deux activités rejoignent le même itinéraire quand elles se recouvrent d'au moins {{fact matching.minMatchPercent}} pour cent, ont des longueurs qui diffèrent de moins de {{fact matching.lengthDifferencePercent}} pour cent, et mesurent chacune au moins {{fact matching.minRouteMetres}} mètres. Le sens n'a pas d'importance. La boucle du dimanche faite dans le sens des aiguilles d'une montre puis dans l'autre sens est un seul itinéraire.

Le bouton **{{label narrow.climb}}** restreint la liste selon le dénivelé, une mesure à la fois. **{{label narrow.climbTotal}}** garde les itinéraires dont l'activité représentative a grimpé dans la fourchette, en mètres, ou en pieds avec les unités impériales. **{{label narrow.climbPerKm}}** garde ceux dont le dénivelé divisé par la longueur de cette activité tombe dans la fourchette, en mètres par kilomètre, ou en pieds par mile avec les unités impériales. Une activité de moins d'un kilomètre n'a pas de chiffre par kilomètre : son itinéraire est donc écarté tant que cette fourchette est réglée. Un itinéraire sans dénivelé est écarté dès qu'une fourchette de dénivelé est réglée. Choisir l'autre mesure efface la fourchette que tu avais réglée.

Touche **{{label routes.filters}}** pour ouvrir le panneau de filtrage. Les boutons **Within**, de cinq à cinquante kilomètres, gardent les itinéraires situés à la distance choisie de là où tu es. Ils ont besoin de ta position, et tant que tu ne l'autorises pas, le panneau te la demande. **{{label narrow.usualTime}}** garde les itinéraires que tu parcours d'ordinaire dans une fourchette de temps. **{{label narrow.months}}** garde les itinéraires que tu parcours pendant les mois choisis, en toute combinaison des douze. **{{label narrow.length}}** garde les itinéraires dans une fourchette de longueur. Dénivelé, longueur, temps habituel et mois s'ouvrent un à la fois.

Panneau fermé, chaque filtre réglé apparaît sous forme de pastille au-dessus de la liste. Touche la croix d'une pastille pour retirer ce seul filtre. **{{label narrow.clearAll}}** les retire tous dès que deux ou plus sont réglés.

{{walk insights-routes}}

## Sections

Une section est un morceau de route que plusieurs de tes activités partagent. Veloq a besoin de plusieurs passages sur un tronçon avant de l'appeler section. Plus le tronçon est court, plus il lui en faut, de {{fact sections.visitTiers.visits4}} pour un long à {{fact sections.visitTiers.visits1}} pour un court, et une bibliothèque de plus de {{fact sections.visitTiers.libraryOver}} activités en demande {{fact sections.visitTiers.libraryExtra}} de plus. Le tableau est dans [comment les sections sont trouvées](../advanced/how-sections-are-found/).

Chaque section garde une seule vraie trace : la ligne que l'une de tes propres activités a suivie. Ce n'est jamais une moyenne de plusieurs activités.

Le bouton **{{label narrow.climb}}** restreint la liste selon le dénivelé, une mesure à la fois. **{{label narrow.climbTotal}}** utilise le chiffre que chaque ligne affiche : le dénivelé positif d'une section qui monte, le dénivelé négatif d'une qui descend, et le plus grand des deux pour une qui ne fait ni l'un ni l'autre. Il est en mètres, ou en pieds avec les unités impériales. **{{label narrow.climbGrade}}** utilise la pente moyenne de la section en pour cent, avec son signe, donc une descente a une pente négative. Une section sans chiffre pour la mesure choisie est écartée tant qu'une fourchette de cette mesure est réglée, et choisir l'autre mesure efface la fourchette que tu avais réglée. Les unités métriques ou impériales suivent le réglage de [affichage, unités et langue](../../activities-and-the-map/display-units-and-language/).

Touche **{{label routes.filters}}** pour ouvrir le même panneau de filtrage que la liste des itinéraires. Les boutons **Within**, de cinq à cinquante kilomètres, gardent les sections situées à la distance choisie de là où tu es, et ont besoin de ta position. **{{label narrow.faster}}** et **{{label narrow.slower}}** gardent les sections dont les 3 derniers passages ont évolué dans ce sens au-delà de la dispersion propre de la section, une fois qu'elle compte six passages. Un seul des deux peut être réglé. La note dessous dit : {{label narrow.trendNote}}. **{{label narrow.kindAll}}**, **{{label narrow.kindClimbs}}** et **{{label narrow.kindDescents}}** gardent toutes les sections, seulement celles qui montent, ou seulement celles qui descendent. **{{label narrow.lastDone}}** garde les sections que tu as faites ces 7, 30, 90 ou 365 derniers jours. Dénivelé, longueur et dernier passage s'ouvrent un à la fois.

Panneau fermé, chaque filtre réglé apparaît sous forme de pastille au-dessus de la liste. Touche la croix d'une pastille pour retirer ce seul filtre. **{{label narrow.clearAll}}** les retire tous dès que deux ou plus sont réglés.

{{walk insights-sections}}

## Deux choses à faire en premier

1. Ouvre une section que tu parcours souvent et regarde ses meilleurs efforts. C'est le moyen le plus rapide de voir à quoi sert la page.
2. Donne-lui un nom que tu reconnaîtras. Le renommage se trouve sur la page de la section.

## Quand ça a l'air faux

Une section trop longue, trop courte ou qui a avalé un parking peut se corriger à la main. Voir [corriger une section](../fixing-a-section/). Si toute la carte semble décalée, les réglages sont le point de départ, et [réglages fins](../advanced/tuning/) dit ce que fait chacun.

Si tu désactives la reconnaissance d'itinéraires dans les réglages, Veloq arrête de regrouper les activités. Ce qu'il avait déjà trouvé reste en place.
