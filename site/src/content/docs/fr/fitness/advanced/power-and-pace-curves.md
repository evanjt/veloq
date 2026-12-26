---
title: Courbes de puissance et d'allure
description: Comment la courbe de puissance et les courbes d'allure sont calculées sur le téléphone, et ce que seul intervals.icu fournit.
sidebar:
  order: 3
translatedFrom: bf963e7165bb89cd6fe444861945e5130ed1754d
claims:
  - says: Veloq's own curves hold the best power at 61 durations and the best time at 20 distances.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#POWER_DURATIONS
  - says: Only the first stretch of an activity, up to a longest length, is read for the curves, and a missing reading or a gap in the clock reads as nought.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#resample_1hz
  - says: The pace chart shows D' and R² beside the model intervals.icu serves.
    proof: src/features/stats/components/PaceCurveChart.tsx
  - says: The pace curve's distances run from the shortest to the marathon.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local.rs#PACE_DISTANCES
  - says: No day's eFTP is fitted on the phone, and one an earlier version fitted is cleared.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local/daily.rs#clear_fitted_eftp
  - says: No critical power, critical speed or threshold pace is fitted on the phone, and the ones an earlier version fitted are cleared once.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/curves_local/daily.rs#clear_fitted_figures
  - says: The curves are kept for windows of seven, thirty, forty-two, ninety, a hundred and eighty and three hundred and sixty-five days, and for all time.
    proof: modules/veloqrs/rust/veloqrs/src/net/offline_prefetch.rs#CURVE_DAYS
  - says: The FTP line on the power curve is the cycling FTP the Thresholds page shows, from intervals.icu's sport settings or a file, never an estimate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#cycling_ftp
  - says: The chart tells you when its curve was worked out on the phone from your own activities.
    proof: src/features/stats/components/PowerCurveChart.tsx
---

Une courbe de puissance répond à une seule question : quelle est la plus forte puissance que tu as tenue pour chaque durée ? Une courbe d'allure répond pareil pour la course et la natation : quel est le temps le plus rapide que tu as réalisé sur chaque distance ?

Là où intervals.icu sert les courbes, Veloq dessine celles d'intervals.icu, avec ses modèles de puissance. Pour les activités qu'il ne sert pas, Veloq calcule les courbes sur le téléphone, et le dit sur le graphique.

## Les courbes

Pour chaque activité, Veloq garde son meilleur résultat sur {{fact curves.durations.length}} durées, de l'effort le plus bref jusqu'à deux heures, et sur {{fact curves.distances.length}} distances. Une courbe de bibliothèque prend le meilleur de chaque activité de la fenêtre. Les fenêtres sont les 7, 30, 42, 90, 180 et 365 derniers jours, et tout le temps.

Veloq lit au plus {{fact curves.maxRideHours}} heures d'une activité, car au-delà c'est un enregistrement resté allumé. Une mesure de puissance manquante compte pour zéro watt. Une mesure vaut pour les secondes jusqu'à la suivante, par-dessus le trou que l'horloge de l'activité laisse d'habitude : le pas médian, ou le plus long pas d'au plus dix secondes qui revient, si bien qu'une montre qui n'écrit qu'au changement, à une à huit secondes d'écart, est lue comme continue. Un trou plus long, ou un arrêt isolé de l'enregistreur, est une coupure : elle compte pour zéro watt en puissance et met fin à la série en fréquence cardiaque. Pour l'allure, un pas plus rapide qu'une personne ne peut aller (12,5 m/s en course, 8 m/s en marche, 4 m/s en natation) est un mauvais point GPS, et l'effort est coupé là plutôt que de se voir créditer le saut. <!-- figure: the gap and speed limits in persistence/fitness/curves_local.rs -->

{{walk fitness-power-curve}}

## Les modèles

Veloq n'ajuste aucun modèle de son cru. Là où intervals.icu sert une courbe, ses modèles (puissance critique, W′ et le reste, et vitesse critique et D′ pour la course) sont montrés tels qu'il les a envoyés. Une courbe calculée sur le téléphone montre tes meilleurs résultats et aucun modèle, et c'est pareil pour une courbe servie dont les meilleurs résultats ont bougé après le retrait d'intervals.icu, puisque le modèle ne les décrit plus.

## FTP estimée

Aucune FTP estimée n'est calculée sur le téléphone. Un jour montre le chiffre qu'intervals.icu a servi, ou rien, et une estimation n'est jamais prise pour ta FTP. Il en va de même pour l'allure seuil : une valeur est une valeur qu'intervals.icu a servie.

Une version qui ajustait elle-même ces chiffres en a laissé dans certaines bibliothèques. À la prochaine mise à jour des chiffres de la bibliothèque, Veloq efface les vitesses critiques qu'il avait ajustées, en reprenant les valeurs d'allure seuil des jours qui comptent une course ou une nage qu'intervals.icu ne sert pas, et laisse toutes les autres valeurs.

## La ligne de FTP

La ligne de FTP en pointillés sur la courbe de puissance est étiquetée « FTP setting ». Elle lit la FTP de cyclisme que {{label thresholds.title}} montre, tirée des réglages du sport d'intervals.icu ou d'un fichier d'activité, et jamais une estimation. Un chiffre que tu saisis sous {{label thresholds.title}} ne déplace la ligne que là où Veloq a évalué cette activité. Là où intervals.icu sert la FTP, il ne la déplace pas.

## Ce qui reste à intervals.icu

Certaines courbes et certains chiffres ne sont jamais qu'à intervals.icu : la courbe d'allure ajustée à la pente, le bilan W′, le TRIMP et la contrainte, la récupération de la fréquence cardiaque, et les modèles de puissance supplémentaires. Une bibliothèque sans intervals.icu ne les montre pas.
