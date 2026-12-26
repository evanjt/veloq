---
title: Courbes et meilleurs efforts
description: Les courbes de puissance et d'allure de la page Performance, et l'écran des meilleurs efforts qui liste tes records.
sidebar:
  order: 6
translatedFrom: c9e55712c7fe8282b2dc43e43b6a3d018476c10e
claims:
  - says: The power curve is best power for each duration, and the pace curve is best time for each distance.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#POWER_DURATIONS
  - says: The FTP line on the power curve is the cycling FTP the Thresholds page shows, from intervals.icu's sport settings or a file, never an estimate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#cycling_ftp
  - says: The chart tells you when its curve was worked out on the phone.
    proof: src/features/stats/components/PowerCurveChart.tsx
  - says: The pace chart shows D' and R² beside the model intervals.icu serves.
    proof: src/features/stats/components/PaceCurveChart.tsx
  - says: The best efforts screen lists cycling, running and swimming records at set checkpoints.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/bests.rs#POWER_CHECKPOINTS_S
  - says: A best that is new since you last looked is marked.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/bests_seen.rs
  - says: A new best shines on its row, and a line under the period chips names the sports with something new.
    proof: src/features/fitness/screens/BestEffortsScreen.tsx
  - says: An activity's page lists the one year and all time bests it holds or held, and a best it gave up says when and why.
    proof: src/features/activity/lib/activityBests.ts
---

La page {{label fitnessScreen.places.performance}} répond à « quel est le meilleur effort dont je suis capable ? », pour toutes les durées d'effort à la fois.

{{walk tab-fitness}}

## La courbe

Choisis un sport et une période. La **{{label stats.powerCurve}}** (vélo) trace ta meilleure puissance pour chaque durée, de quelques secondes à environ deux heures, le long du bas. Les efforts courts sont à gauche, les longs à droite : un bon sprinteur et un bon rouleur de contre-la-montre n'ont donc pas la même forme de ligne. Passe en watts par kilogramme si Veloq connaît ton poids.

La course à pied a sa **{{label stats.paceCurve}}**, construite de la même façon avec la distance à la place de la durée, et la natation a la sienne. Touche un point pour ouvrir l'activité qui l'a établi.

Deux éléments se posent sur la courbe :

- Une **ligne FTP** en pointillés, intitulée « FTP setting ». Elle reprend la FTP de tes réglages de sport intervals.icu.
- Un **modèle**, avec la puissance critique (CP) et W' (D' en course à pied). Ce sont les modèles d'intervals.icu, affichés seulement quand il sert la courbe. Veloq n'en ajuste aucun lui-même : une courbe calculée sur ton téléphone montre tes meilleurs efforts, sans modèle.

Le graphique indique clairement quand la courbe a été calculée sur ton téléphone à partir de tes propres activités.

La **FTP estimée** (eFTP) est le chiffre servi par intervals.icu, et reste vide sans lui.

En course à pied, un interrupteur **allure ajustée à la pente** met à la place la courbe d'intervals.icu. Veloq ne calcule pas la sienne : sans intervals.icu, il n'y a rien à montrer.

## Meilleurs efforts

Touche le trophée en haut de l'onglet Fitness pour ouvrir **{{label bestEffortsScreen.title}}**.

{{walk fitness-best-efforts}}

Choisis une période (d'une semaine à tout l'historique) et tu obtiens une carte par sport :

- **Vélo :** de 5 secondes à 2 heures. <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->
- **Course à pied :** de 400 m au marathon, mile et semi-marathon compris. <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->
- **Natation :** de 100 m à 1500 m. <!-- figure: the checkpoints of the best efforts screen, a list not a constant -->

Le vélo met les watts en avant, la course à pied et la natation le temps. Une ligne ouvre l'activité qui a établi le record. Un sport que ta bibliothèque n'a jamais contenu n'a pas de carte : un coureur ne voit que la course à pied, et le vélo apparaît dès qu’une activité à vélo porte de la puissance. Une bibliothèque sans aucun d'eux affiche une seule ligne à la place.

Un meilleur effort nouveau depuis ton dernier coup d'œil est marqué : le trophée brille, la pastille de période est mise en avant, la valeur de sa ligne brille en or, et la date prend la couleur du record. Un lecteur d'écran dit « {{label common.newBest}} » sur cette ligne. Une ligne sous les pastilles indique « {{label bestEffortsScreen.newSince_other}} » avec les sports qui en ont un, ou « {{label bestEffortsScreen.nothingNew}} ». Un meilleur effort n'est nouveau que si une autre activité le détient maintenant, que cette activité a commencé au plus une semaine avant ta dernière visite ou après, et que son chiffre bat celui que tu avais vu. Un historique plus ancien qui arrive plus tard sur le téléphone n'est pas marqué, et un meilleur effort qui sort de sa fenêtre, un chiffre recalculé à la hausse ou une fenêtre qui se vide n'abaisse pas le chiffre que tu avais vu.

Une carte expérimentale **{{label bestEffortsScreen.climbingBests}}** peut être activée dans les fonctions expérimentales. Voir [fonctions expérimentales](../../data/advanced/experimental-features/).

## Sur l'activité

Une activité qui détient un record sur un an ou de tous les temps, ou en a détenu un, le liste sur sa première page sous **{{label activityDetail.bestHeld.title}}**. Chaque ligne donne le point de contrôle et la valeur, puis dit si l'activité le détient encore. Un record abandonné dit quel jour et pourquoi : battu, activité retirée, source de données changée, ou record sorti de l'année. Un record battu nomme l'activité qui l'a pris et l'ouvre. Un record que Veloq a vu déjà détenu ne réclame aucun jour de départ.

## Le détail

[Courbes de puissance et d'allure](../advanced/power-and-pace-curves/) donne l'ajustement, les fenêtres et l'eFTP quotidienne.
