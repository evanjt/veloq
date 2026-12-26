---
title: Seuils et profil
description: D'où viennent ta FTP, tes fréquences cardiaques et tes zones, à qui est le chiffre qui compte, et ce qui s'affiche quand personne n'en a donné.
sidebar:
  order: 7
translatedFrom: 4c595938091e3d8244fb5544c01a945bff95b278
claims:
  - says: A threshold is read for the day of the activity.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: A figure no source gives is blank, never estimated.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: Zone edges are the sport settings', else the defaults.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#zone_bounds
  - says: The Thresholds and profile screen is a row in Settings.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
  - says: An activity's time in each zone is counted against the zones cut from the thresholds.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/ride_metrics.rs#settle_zone_times
---

Tes activités sont évaluées par rapport à tes seuils : la puissance, la fréquence cardiaque ou l'allure que tu pourrais tenir environ une heure. Si tu les as à peu près justes, ta charge, tes zones et ta fraîcheur veulent dire quelque chose.

Veloq les prend dans tes sources. Tu ne les saisis pas dans Veloq. Ouvre **{{label thresholds.title}}** depuis les réglages, sous **{{label settings.groupCollects}}**, pour voir chaque valeur et d'où elle vient. Tu peux aussi y arriver depuis une carte de seuil vide dans Tendances, et depuis la note sur les zones de fréquence cardiaque d'une activité qui demande ton maximum.

{{walk settings-thresholds}}

Ouvre **{{label thresholds.changes.title}}** en haut de la page pour une liste datée de chaque changement de ta FTP, de ta fréquence cardiaque de seuil, de ta fréquence cardiaque maximale et de ton allure de seuil, groupée par sport, la plus récente d'abord. Un changement ouvre l'activité qui l'a porté en premier. Quand certaines activités ne sont pas téléchargées, la liste précise que des changements plus anciens peuvent manquer.

La première activité notée avec une FTP, une fréquence cardiaque de seuil ou une fréquence cardiaque maximale modifiée le dit sous **{{label activity.places.changes.scored.title}}** dans sa feuille **{{label activity.places.title}}**. Elle donne la valeur et la précédente, rien de plus.

## Ce qu'on y trouve

- **{{label thresholds.profileHeading}} :** nom, sexe, date de naissance, poids et fréquence cardiaque au repos.
- **Les jours de forme et de fatigue,** d'intervals.icu quand il les détient. [Lire la forme, la fatigue et la fraîcheur](../fitness-fatigue-and-form/) explique à quoi ils servent.
- **Pour le vélo, la course à pied et la natation :** FTP, fréquence cardiaque de seuil, fréquence cardiaque maximale et allure de seuil.
- **Les bornes de zones** pour la puissance, la fréquence cardiaque et l'allure.

Chaque ligne montre sa valeur, avec dessous une ligne qui nomme la source, comme {{label thresholds.profileSource.intervals}}. Une valeur qu'une autre source donne aussi est listée à côté de la première.

## Changer une valeur

Change-la à sa source, comme intervals.icu ou Garmin. Veloq lit le nouveau chiffre à la synchronisation suivante.

## À qui est le chiffre qui compte

Pour une activité d'un jour donné, Veloq prend la première de ces valeurs qu'il a :

1. Une source, dans l'ordre : intervals.icu, Garmin, fichiers d'activité, le téléphone, Health Connect, Apple Health. [Quel chiffre l'emporte](../../sources/advanced/which-figure-wins/) explique comment changer l'ordre.
2. Pour la fréquence cardiaque au repos et le poids, le jour de bien-être le plus récent.

## Quand personne n'en a donné

Sans aucune de ces valeurs, le chiffre reste vide. Veloq n'estime pas un seuil à partir de tes activités. Une ligne sans chiffre n'affiche ni valeur ni ligne de source.

Ce qu'un seuil donne, c'est le temps en zones : le temps d'une activité dans chaque zone est compté par rapport aux zones taillées à partir de lui. La charge ne vient pas d'un seuil. Elle est celle d'intervals.icu : une activité qu'intervals.icu ne détient pas n'affiche donc aucune charge, et non une charge devinée.

## Zones

Par défaut, les zones sont taillées à partir de tes seuils : la puissance depuis ta FTP, la fréquence cardiaque depuis ton maximum, l'allure depuis ton seuil. Les bornes de zones viennent des réglages de sport d'intervals.icu. Là où il n'y en a pas, Veloq utilise ses valeurs par défaut. Une activité qui porte déjà les zones d'intervals.icu les garde.

[Seuils et zones](../advanced/thresholds-and-zones/) donne les bornes par défaut et l'ordre complet.
