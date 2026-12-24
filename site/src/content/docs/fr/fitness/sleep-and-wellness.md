---
title: Sommeil et bien-être
description: D'où viennent ta VFC, ta fréquence cardiaque au repos, ton sommeil, ton poids, tes pas et les chiffres Garmin, comment les courbes de tendance sont lissées, et comment choisir une source.
sidebar:
  order: 5
translatedFrom: a5a39684936f3d5857434f4f8e4d22ab82a533f0
claims:
  - says: The wellness card charts five measures, HRV, resting heart rate, sleep, sleep score and weight.
    proof: src/features/wellness/components/WellnessTrendsChart.tsx
  - says: The card also draws steps, VO2max, body fat, Body Battery, Garmin stress, respiration and pulse ox, each only when a day holds it.
    proof: src/features/wellness/components/WellnessTrendsChart.tsx#EXTRA_FIGURES
  - says: A day selected on the activity calendar lists the same extra figures after the logged values.
    proof: src/features/fitness/lib/calendarDayReadout.ts#LOGGED_ORDER
  - says: The card is absent when no source gives wellness.
    proof: src/features/wellness/hooks/useHasWellnessSource.ts
  - says: The wellness order screen offers each connector Up and Down, and a way to take wellness from one only.
    proof: src/features/settings/components/WellnessConnectorOrder.tsx
  - says: Each wellness figure is taken from the first source in the order that has it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#resolve_day
  - says: HRV measured by different methods is labelled and never mixed in one trend.
    proof: src/features/wellness/lib/wellnessSourceCopy.ts
  - says: Smoothing offers Auto and a choice of window, and Auto widens with the range.
    proof: src/shared/math/smoothing.ts
---

Sous le graphique de forme, il y a une carte sur la façon dont ton corps va : **{{label metrics.hrv}}**, **{{label wellness.restingHR}}**, **{{label wellness.sleep}}**, **{{label wellness.sleepScore}}** et **{{label wellness.weight}}**.

{{walk fitness-wellness}}

Si rien ne donne de données de bien-être à Veloq, la carte n'est pas là du tout. Choisis une période et chaque ligne montre le minimum, le maximum et la moyenne sur celle-ci. Fais glisser ton doigt pour lire un jour.

## D'où vient chaque chiffre

Quatre choses peuvent fournir le bien-être : intervals.icu, une connexion Garmin, Health Connect sur Android, et Apple Health sur iPhone et iPad. Pour chaque jour, Veloq prend chaque chiffre à la **première source de ton ordre qui l'a**. La VFC peut venir de Garmin pendant que le poids vient d'intervals.icu le même jour. Le poids lit aussi les fichiers d'activité que tu as importés, après les quatre sources.

Par défaut, l'ordre est intervals.icu, Garmin, Health Connect, Apple Health. Avec deux connecteurs ou plus, une commande **{{label sources.wellnessOrder.title}}** apparaît sur l'écran du compte. Monte ou descends un connecteur, ou règle **{{label sources.wellnessOrder.useFrom}}** sur un seul connecteur.

Ce que chacun peut donner :

- **Garmin** (demande ta clé Garmin) : fréquence cardiaque au repos, VFC en moyenne de la nuit dernière, sommeil, score de sommeil, poids, masse grasse, VO2max et pas. Garmin seul donne aussi Body Battery, son propre stress, la respiration et la SpO2.
- **Health Connect** (Android) : fréquence cardiaque au repos, VFC, sommeil et poids.
- **Apple Health** (iPhone et iPad) : fréquence cardiaque au repos, VFC, sommeil, poids et pas.
- **intervals.icu** est la seule source pour les courbatures, la fatigue, le stress, l'humeur et la motivation.

## Les pas et les chiffres Garmin

Sous les cinq mesures, la carte ajoute une ligne pour chacun de ceux-ci que tes journées contiennent : **{{label wellness.steps}}**, **{{label wellness.vo2max}}**, **{{label wellness.bodyFat}}**, **{{label wellness.bodyBattery}}**, **{{label wellness.garminStress}}**, **{{label wellness.respiration}}** et **{{label wellness.pulseOx}}**. Une ligne sans aucun chiffre sur la période est omise. Fais glisser vers un jour et la carte nomme d'où viennent les pas et la VO2max de ce jour, et dit quels chiffres sont ceux de Garmin.

**{{label wellness.garminStress}}** est ce que la montre a mesuré. Ce n'est pas le score de stress que tu notes toi-même dans intervals.icu, et les deux ne partagent jamais une ligne. Les mêmes chiffres apparaissent quand tu sélectionnes un jour sur le calendrier d'activité.

## La VFC n'est pas un seul chiffre

Garmin, Apple Health et les autres mesurent la VFC de façons différentes. Veloq étiquette chacune (« HRV, overnight average », « HRV by SDNN »). Si tes sources changent de méthode en cours de route, chaque mesure reste tracée, mais la ligne se coupe là où la méthode change, et le lissage ne traverse jamais la coupure. La plage et la moyenne à côté de la ligne couvrent la méthode du jour affiché.

## Lissage

Les mesures quotidiennes sont bruitées. Touche la pastille de lissage pour choisir **{{label wellness.smoothingNone}}**, une fenêtre de 3 à 28 jours, ou **{{label wellness.smoothingAuto}}**. Auto n'applique aucun lissage pour une semaine et s'élargit avec la période. La ligne est lissée, mais quand tu fais glisser vers un jour, la valeur lue est celle de ce jour.

## Les flèches du résumé

Sur la carte de résumé et le widget, une flèche compare aujourd'hui à la mesure la plus proche un jour plus tôt (une semaine pour le poids). Il lui faut des mesures antérieures pour comparer, et elle ignore les changements trop petits pour signifier quelque chose : 2 ms de VFC, 1 bpm de fréquence cardiaque au repos, 0,3 kg de poids. Le poids, la fatigue et la fraîcheur ne se lisent jamais comme mieux ou moins bien.
