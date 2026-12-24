---
title: Dans une activité
description: La carte derrière la feuille, ses onglets, les cartes de statistiques, et d'où vient chaque chiffre.
sidebar:
  order: 4
translatedFrom: 3637ffc9f669c81df6276606984e3c3570a0ea15
claims:
  - says: An activity opens as a map with a sheet that rests at Peek, Half or Full, and as one plain page when it has no track.
    proof: src/features/activity/components/ActivityDetailScreenContent.tsx
  - says: The tabs are Charts always, Exercises for strength, Lengths for pool swims, and Route and Sections for activities with GPS when route matching is on.
    proof: src/features/activity/components/ActivityDetailCard.tsx
  - says: Map layers on an activity holds the style, 3D, colour by gradient, and the heatmap, sections and routes around it.
    proof: src/features/maps/components/DetailMapLayers.tsx
  - says: Colour by gradient uses steps at 2, 5 and 10 percent, not a smooth ramp.
    proof: src/features/maps/lib/divergingStep.ts
  - says: The stat cards are load, power, heart rate, cadence, speed, new ground, energy and conditions, and a card whose stream is already drawn as a lane is left out.
    proof: src/features/activity/lib/statListLayout.ts
  - says: When critical speed moves, the pace card of that run or swim gives the step, as the power card does for an eFTP step.
    proof: src/features/activity/components/stats/useActivityStats.ts
  - says: The sections tab marks a section on the map on the first tap and opens it on the second.
    proof: src/features/activity/components/ActivitySectionsSection.tsx
  - says: A line at the foot names the source when it is not intervals.icu.
    proof: src/features/activity/components/ActivityProvenance.tsx
  - says: When the activity produced a notification, the charts tab shows, under the stat cards, the notification as it was sent and the figures it was judged on.
    proof: src/features/activity/components/ActivityNotificationClaim.tsx#ActivityNotificationClaim
---

Touche une carte dans le fil et l'activité s'ouvre.

{{walk tab-feed}}

## La carte et la feuille

Le tracé est sur la carte, et par-dessus il y a une feuille. La feuille se pose à trois hauteurs, **{{label maps.sheetStop.peek}}**, moitié et plein écran, pour que tu lises les chiffres tout en voyant où tu étais. Fais-la glisser de l'une à l'autre. Une activité sans tracé, une séance de salle ou une sortie sur home trainer, tient sur une simple page.

{{walk activity-sheet}}

Sur une tablette, ou une fenêtre assez large, la feuille se place à côté de la carte au lieu de passer dessus.

## Les boutons de la carte

**{{label maps.layers}}** regroupe ce que la carte dessine :

- le style de carte, clair, sombre ou satellite ;
- le relief en 3D ;
- **{{label maps.colorByGradient}}**, quand l'activité a de l'altitude. Il colore le tracé par paliers : plat jusqu'à 2 pour cent, puis de 2 à 5, de 5 à 10 et au-delà de 10, des tons froids pour la descente et chauds pour la montée ; <!-- figure: the step edges in maps/lib/divergingStep.ts -->
- la **carte de chaleur**, les **sections** et les **itinéraires** autour de cette activité. Les trois sont désactivés au départ, et Veloq retient ton choix séparément pour les cartes d'activité, de section et d'itinéraire.

{{walk activity-layers}}

À côté, un bouton passe la carte en plein écran, et une boussole apparaît quand tu fais tourner ou pencher la carte. Touche une section ou l'itinéraire correspondant sur la carte et son onglet s'ouvre, la feuille remontée depuis la hauteur la plus basse.

Le style, la 3D ou la caméra avec lesquels tu quittes une activité sont conservés pour cette activité. Quitte la 3D après avoir bougé la caméra et l'image du fil est redessinée à partir de là, avec un bouton pour annuler.

## Les onglets

- **{{label activityDetail.tabs.charts}}** est toujours là. Voir [lire les graphiques](../reading-the-charts/).
- **Exercises** est le premier onglet d'une séance de musculation.
- **Lengths** est pour une séance de natation en bassin : un tableau par nage et chaque longueur.
- **{{label activityDetail.tabs.route}}** compare cette activité à tes autres sur le même itinéraire, ou dit qu'il n'y a pas encore de correspondance.
- **{{label activityDetail.tabs.sections}}** a une carte pour chaque section que l'activité traverse, chacune avec un petit graphique de tes temps. La ligne du haut compte les records, plus rapides et plus lents. Touche une carte une fois pour la repérer sur la carte et une seconde fois pour l'ouvrir. Écarte-en une d'un geste pour la retirer de cette activité, avec la possibilité d'annuler.

Les onglets itinéraire et sections apparaissent pour les activités avec GPS, et seulement si la correspondance d'itinéraires est activée. Voir [itinéraires et sections](../../routes-and-sections/).

## Pourquoi tu as reçu une notification

Une activité qui a produit une notification affiche, sous les cartes de statistiques de son onglet des graphiques, **{{label activity.notificationClaim.title}}**. Il contient la notification telle qu'elle a été envoyée et les chiffres sur lesquels elle a été jugée : ton temps sur une section face au temps à battre, ou les watts d'un palier de seuil. Si la correspondance d'itinéraire n'était pas encore établie quand la notification est partie, c'est indiqué. Une activité qui n'en a produit aucune n'affiche rien.

## Cartes de statistiques

Sous les graphiques se trouvent des cartes pour la charge d'entraînement, la puissance, la fréquence cardiaque, la cadence, la vitesse ou l'allure, les terrains nouveaux, l'énergie et les conditions. Une carte apparaît quand l'activité a le chiffre, et on en omet une quand son flux est déjà une piste du graphique. Touche une carte pour la feuille qui se cache derrière : le maximum, les chiffres qui l'accompagnent, et pour la fréquence cardiaque la fréquence au repos et la variabilité du jour.

Une course ou une nage qui a fait bouger ta vitesse critique montre ce palier sur sa carte d'allure, à la place du maximum : **{{label statsScreen.criticalSpeed}}**, l'allure atteinte, et les secondes dont elle a bougé. Le palier d'eFTP d'une sortie à vélo apparaît de la même façon sur sa carte de puissance. Un palier qui laisse l'allure affichée inchangée n'est pas montré. Une baisse est montrée telle quelle.

Quelques-unes indiquent leur provenance :

- **Needs intervals.icu** prend la place de la récupération cardiaque, de la tension ou de la météo, pour une activité qu'intervals.icu n'a pas fournie.
- **New ground** est la part des carrés de carte que tu as touchés et qu'aucune activité précédente n'avait touchés. Voir [terrains nouveaux](../../maps-and-charts/advanced/new-ground/).

## D'où elle vient

Une ligne en bas dit d'où vient l'activité quand ce n'est pas intervals.icu : enregistrée sur ce téléphone, importée depuis un fichier, depuis Health Connect ou Apple Health, ou complétée à partir de ton fichier Garmin.

Si une partie d'une activité n'a pas pu être lue, un avis dit laquelle, le tracé ou les flux.
