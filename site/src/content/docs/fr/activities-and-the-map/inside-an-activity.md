---
title: Dans une activité
description: La carte derrière la feuille, ses onglets, les cartes de statistiques, et d'où vient chaque chiffre.
sidebar:
  order: 4
translatedFrom: bae1423468555cf1ca8e32ba2f0eafc8fb8966eb
claims:
  - says: An activity opens as a map with a sheet that rests at Peek, Half or Full, and as one plain page when it has no track.
    proof: src/features/activity/components/ActivityDetailScreenContent.tsx
  - says: The tabs are Charts always, Exercises for strength, Lengths for pool swims, and Route and Sections for activities with GPS when route matching is on.
    proof: src/features/activity/components/ActivityDetailCard.tsx
  - says: Map layers on an activity holds the style, 3D, colour by gradient, and the heatmap, sections and routes around it.
    proof: src/features/maps/components/DetailMapLayers.tsx
  - says: Colour by gradient uses steps at 2, 5 and 10 percent, not a smooth ramp.
    proof: src/features/maps/lib/divergingStep.ts
  - says: The overflow menu in the header holds Edit this screen once the charts have blocks to arrange, as the section, route and fitness screens do.
    proof: src/features/activity/components/ActivityOverflowMenu.tsx
  - says: The stat cards are load, power, heart rate, cadence, speed, new ground, energy and conditions, and a card whose stream is already drawn as a lane is left out.
    proof: src/features/activity/lib/statListLayout.ts
  - says: When critical speed moves, the pace card of that run or swim gives the step, as the power card does for an eFTP step.
    proof: src/features/activity/components/stats/useActivityStats.ts
  - says: The sections tab marks a section on the map on the first tap and opens it on the second.
    proof: src/features/activity/components/ActivitySectionsSection.tsx
  - says: A Where it is row at the foot of the first tab names the places that hold the activity, or the one that needs a look, and opens a list of every place with its status, what it gave and what can be done there.
    proof: src/features/activity/components/ActivityPlaces.tsx
  - says: intervals.icu reads as checked on the day its whole list last named the activity, uploaded on the day it read an upload back, and no longer there from the day the activity left its list.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/places.rs#activity_places
  - says: Under the places the list shows a Changes group of what Veloq recorded about the activity, a day's repeats of one figure folded into the first value before and the last after, and says none have been recorded when it holds none.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/places.rs#changes_read
  - says: When the activity produced a notification, the charts tab shows, under the stat cards, the notification as it was sent and the figures it was judged on.
    proof: src/features/activity/components/ActivityNotificationClaim.tsx#ActivityNotificationClaim
  - says: An activity recorded from a followed plan shows, on its charts tab, one row a step with what it planned and what was done, its time and the plain average in each target's measure, and a step after the end reads Not reached. An activity that kept no step log lists its paired entry's planned steps on their own, and its laps are never lined up with them.
    proof: src/features/activity/components/ActivityPlanSteps.tsx#ActivityPlanSteps
  - says: The Conditions card's temperature is the weather intervals.icu holds for the activity when it has one, and a device sensor reading names the device sensor instead.
    proof: src/features/activity/components/stats/useActivityStats.ts
  - says: The Conditions card's details list the range, strongest gust and direction from the weather series intervals.icu holds, each only when that series is held.
    proof: src/features/activity/components/stats/useActivityStats.ts
---

Touche une carte dans le fil et l'activité s'ouvre.

{{walk tab-feed}}

## La carte et la feuille

Le tracé est sur la carte, et par-dessus il y a une feuille. La feuille se pose à trois hauteurs, **{{label maps.sheetStop.peek}}**, moitié et plein écran, pour que tu lises les chiffres tout en voyant où tu étais. Fais-la glisser de l'une à l'autre. Une activité sans tracé, une séance de salle ou une sortie sur home trainer, tient sur une simple page.

{{walk activity-sheet}}

Sur une tablette, ou une fenêtre assez large, la feuille se place à côté de la carte au lieu de passer dessus.

Les trois points dans l'en-tête contiennent les actions de l'activité. **{{label layout.editTitle}}** ouvre l'éditeur des graphiques, des cartes de statistiques et des zones, une fois que les graphiques ont des blocs à organiser. Voir [personnaliser les écrans](../making-the-screens-yours/).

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
- **{{label activityDetail.tabs.route}}** compare cette activité à tes autres sur le même itinéraire, ou dit qu'il n'y a pas encore de correspondance. En dessous, **{{label routeHistory.changesTitle}}** liste chaque changement d'un itinéraire qui nomme cette activité, comme rejoindre un itinéraire ou le déplacement de l'itinéraire dont elle a été tracée, avec la correspondance au moment où elle l'a rejoint. Un itinéraire fusionné depuis garde la liste de ses changements. Touche-en un pour l'ouvrir dans l'historique de cet itinéraire.
- **{{label activityDetail.tabs.sections}}** a une carte pour chaque section que l'activité traverse, chacune avec un petit graphique de tes temps. La ligne du haut compte les records, plus rapides et plus lents, puis dit combien de sections ont changé, qu'aucune n'a changé, ou que la vérification est en cours. Touche une carte une fois pour la repérer sur la carte et une seconde fois pour l'ouvrir. Écarte-en une d'un geste pour la retirer de cette activité, avec la possibilité d'annuler. Quand la ligne d'une section a été retracée ou que son record a bougé autour de cette activité, sa carte le dit en une ligne sous le graphique. Touche la ligne pour ouvrir l'historique de cette section à cet endroit. Sous les cartes, **{{label sectionHistory.changesTitle}}** garde les changements sans carte au-dessus, comme une section qui a disparu depuis, avec la raison et le record. Elle dit où se trouvait l'activité autour du changement, jamais qu'elle l'a causé.

Les onglets itinéraire et sections apparaissent pour les activités avec GPS, et seulement si la correspondance d'itinéraires est activée. Voir [itinéraires et sections](../../routes-and-sections/).

## Pourquoi tu as reçu une notification

Une activité qui a produit une notification affiche, sous les cartes de statistiques de son onglet des graphiques, **{{label activity.notificationClaim.title}}**. Il contient la notification telle qu'elle a été envoyée et les chiffres sur lesquels elle a été jugée : ton temps sur une section face au temps à battre, ou les watts d'un palier de seuil. Si la correspondance d'itinéraire n'était pas encore établie quand la notification est partie, c'est indiqué. Une activité qui n'en a produit aucune n'affiche rien.

## Le plan suivi

Une activité que Veloq a enregistrée en suivant un plan affiche **{{label activityDetail.planSteps.title}}** sur son onglet des graphiques, une ligne par étape dans l'ordre du plan. **{{label activityDetail.planSteps.planned}}** est la durée ou la distance de l'étape et sa cible telle que le plan l'a écrite. **{{label activityDetail.planSteps.done}}** est la durée de l'étape et la moyenne simple du flux dans la mesure de la cible : watts, fréquence cardiaque ou allure. Une étape que l'enregistrement n'a jamais atteinte affiche **{{label activityDetail.planSteps.notReached}}**. Rien n'est noté, coché ni coloré.

Seul un enregistrement qui a suivi ses étapes sait où se trouvait chacune. Toute autre activité qui a une entrée de plan avec des étapes affiche une seconde liste **{{label activityDetail.planSteps.title}}** des seules étapes prévues de l'entrée, avec la durée ou la distance de chacune, et ses tours restent dans leur propre liste. Aucune ligne ne relie une étape à un tour, même quand les nombres coïncident.

## Cartes de statistiques

Sous les graphiques se trouvent des cartes pour la charge d'entraînement, la puissance, la fréquence cardiaque, la cadence, la vitesse ou l'allure, les terrains nouveaux, l'énergie et les conditions. Une carte apparaît quand l'activité a le chiffre, et on en omet une quand son flux est déjà une piste du graphique. Touche une carte pour la feuille qui se cache derrière : le maximum, les chiffres qui l'accompagnent, et pour la fréquence cardiaque la fréquence au repos et la variabilité du jour.

Une course ou une nage qui a fait bouger ta vitesse critique montre ce palier sur sa carte d'allure, à la place du maximum : **{{label statsScreen.criticalSpeed}}**, l'allure atteinte, et les secondes dont elle a bougé. Le palier d'eFTP d'une sortie à vélo apparaît de la même façon sur sa carte de puissance. Un palier qui laisse l'allure affichée inchangée n'est pas montré. Une baisse est montrée telle quelle.

Quelques-unes indiquent leur provenance :

- **Needs intervals.icu** prend la place de la récupération cardiaque, de la tension ou de la météo, pour une activité qu'intervals.icu n'a pas fournie.
- **New ground** est la part des carrés de carte que tu as touchés et qu'aucune activité précédente n'avait touchés. Voir [terrains nouveaux](../../maps-and-charts/advanced/new-ground/).
- **{{label activity.stats.conditions}}** donne la température de la météo qu'intervals.icu a pour l'activité, et la carte nomme intervals.icu. Ses détails donnent la plage de température et de ressenti, la plage de vent, la rafale maximale et la direction d'où venait le vent : {{label activity.stats.temperatureRange}}, {{label activity.stats.feelsLikeRange}}, {{label activity.stats.windRange}}, {{label activity.stats.strongestGust}} et {{label activity.stats.windFrom}}, lues dans les séries météo qu'intervals.icu détient. Une ligne n'apparaît que pour une série détenue. Une mesure du capteur est celle de ton appareil, et la carte la nomme **{{label activity.stats.deviceSensor}}**.

## Où elle se trouve

En bas du premier onglet, sous les graphiques ou les exercices d'une séance de musculation, il y a une ligne : **{{label activity.places.title}}**. Elle nomme **{{label activity.places.thisPhone}}** et chaque service qui détient l'activité, ou la seule chose qui mérite un coup d'œil, comme **{{label activity.places.status.notUploaded}}**.

{{walk activity-places-row}}

Touche-la pour toute l'histoire.

{{walk activity-places-sheet}}

La liste a une ligne par endroit, et chaque endroit n'affirme que ce que Veloq a vu :

- **{{label activity.places.onThisPhone}}**, c'est ta bibliothèque. Elle dit quand le fichier d'origine est conservé, et quand Veloq a enregistré l'activité lui-même.
- **intervals.icu** est vérifié le jour où sa liste complète a nommé l'activité pour la dernière fois, envoyé le jour où il a relu un envoi, ou plus là depuis le jour où Veloq a remarqué qu'elle a quitté la liste. Une copie sous un autre compte ne dit rien du présent.
- **Garmin** est lu le jour où Veloq l'a lu. Une activité qu'intervals.icu a reçue de Garmin dit qu'elle vient de Garmin, ce qui n'est pas la même chose qu'être dans Garmin aujourd'hui.
- **{{label activity.places.watch.name}}** est une montre Garmin sur un câble, lue le jour où Veloq l'a lue, ou maintenant tant qu'elle est branchée. Voir [Une montre Garmin sur un câble](../../sources/garmin-watch-cable/).
- **Health Connect**, **Apple Health** et **{{label activity.places.files}}** disent quand ils ont été lus.

Sous chaque endroit figure ce qu'il a apporté, comme la carte, les graphiques, les tours ou les séries. Un endroit qui n'a rien apporté n'est crédité de rien, donc la fréquence cardiaque n'est nommée que si une source a été enregistrée pour elle.

Sous les endroits, **{{label activity.places.changes.title}}** liste ce que Veloq a vu changer, du plus récent au plus ancien, chacun avec son jour et sa cause. Une valeur qui a bougé montre l'ancienne et la nouvelle, et dit si intervals.icu a envoyé une nouvelle valeur, si Veloq l'a mesurée de nouveau ou si un fichier joint a fourni un enregistrement plus complet. Pour une source que l'activité a quittée, le texte dit pourquoi l'activité est restée. Plusieurs changements d'une même valeur le même jour n'apparaissent que sur une ligne. Sans rien d'enregistré, le groupe affiche **{{label activity.places.changes.none}}**, ce qui ne veut pas dire que rien n'a jamais changé.

Depuis la liste, tu peux ouvrir l'activité sur intervals.icu, envoyer ou renvoyer un enregistrement fait par Veloq, connecter Garmin, ou dissocier une séance de musculation. Toute activité dont Veloq a gardé le fichier, import compris, peut aussi partir sur intervals.icu, et repartir une fois qu'intervals.icu ne l'a plus. Rien ne part tant que tu n'as pas touché.

Si une partie d'une activité n'a pas pu être lue, un avis dit laquelle, le tracé ou les flux.

## Une activité que tu ne peux pas ouvrir

Une activité supprimée ouvre une page avec son nom, son sport, son jour et sa distance, et le jour où elle a disparu. Elle en donne la raison quand elle la connaît : elle a quitté intervals.icu, elle a été supprimée dans le magasin de santé d'où elle venait, ou tu l'as retirée dans Veloq. Il n'y a pas de nouvel essai, car il ne reste rien à télécharger.

Si les détails enregistrés d'une activité sont endommagés et qu'il ne reste aucune copie pour les reconstruire, la page le dit, avec le jour où Veloq l'a constaté. Veloq essaie d'abord ses copies, donc tu ne vois cela qu'une fois qu'elles sont épuisées.
