---
title: Seuils et zones
description: Contre quelle FTP, quelles fréquences cardiaques et quelles allures Veloq juge une activité, d'où vient chacune, et où se situent les bornes des zones.
sidebar:
  order: 4
translatedFrom: dd31a0905cee8788e40d40344ee4ecfa5ad7a8fc
claims:
  - says: A threshold is read for the day of the activity.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: The library's sources are tried in order, then the newest wellness day for resting heart rate and weight. A figure none of them gives is blank, never estimated.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/sport_settings.rs#thresholds_for
  - says: The default source order is intervals.icu, Garmin, files, the phone, Health Connect and Apple Health, and your wellness connector order comes first when you set one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_order.rs#threshold_order
  - says: An activity's heart rate zones fall back to an assumed maximum when no source carries one.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_MAX_HR
  - says: Zone edges are the sport settings', else the defaults.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#zone_bounds
  - says: The default power zones are percentages of FTP, with an open top zone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#DEFAULT_POWER_ZONE_PERCENTS
  - says: The default pace zones are percentages of threshold speed, with an open top zone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/fitness/zone_settings.rs#DEFAULT_PACE_ZONE_PERCENTS
  - says: The default heart rate zones are fractions of maximum heart rate.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/screens/zones.rs#DEFAULT_HR_ZONE_UPPER_FRACTIONS
---

Veloq juge une activité par rapport à des seuils : ta FTP pour la puissance, ta fréquence cardiaque seuil et ta fréquence cardiaque maximale pour le cardio, ton allure seuil pour l'allure. Cette page dit quel chiffre il prend, et comment les zones en sont tirées.

Les chiffres viennent de tes sources. Tu les vois sous {{label settings.groupCollects}} dans les réglages, sur **{{label thresholds.title}}**. L'écran est en lecture seule. Pour changer une valeur, change-la à sa source.

{{walk settings-thresholds}}

## Quel chiffre est utilisé

Un chiffre est lu pour le jour de l'activité, pas pour aujourd'hui. Pour une activité et un chiffre, Veloq prend le premier de ces cas qui en a un :

1. Les sources de la bibliothèque, dans l'ordre. L'ordre par défaut est intervals.icu, Garmin, fichiers importés, le téléphone, Health Connect et Apple Health. Si tu as réglé un ordre des connecteurs de bien-être, [il passe en premier](../../../sources/advanced/which-figure-wins/).
2. Le jour de bien-être le plus récent, pour la fréquence cardiaque au repos et le poids.

intervals.icu date ta FTP, ta fréquence cardiaque seuil et ta fréquence cardiaque maximale d'après les activités qu'il a évaluées. Pour un jour entre deux d'entre elles, il donne le chiffre de la plus récente à cette date ou avant. À partir de sa plus récente, il donne ses réglages du sport. Pour un jour avant la première, le chiffre qu'une autre source a donné à cette date répond d'abord, si bien qu'une ancienne activité venue de Garmin ou d'un fichier est jugée contre la FTP qu'elle avait à l'époque, pas celle d'aujourd'hui.

Quand aucune n'en a, le chiffre reste vide. Veloq n'estime pas un seuil à partir de tes activités, donc un chiffre qu'aucune source ne donne n'est jamais complété.

Les zones de fréquence cardiaque d'une activité sans maximum nulle part supposent {{fact thresholds.assumedMaxHr}} bpm, et la carte le dit.

### Où chaque valeur s'affiche

Chaque ligne de l'écran donne la valeur et la source qui a répondu. Quand plus d'une source donne une valeur, les autres sont listées à côté de la première. Un chiffre qu'aucune source ne donne n'affiche aucune valeur.

## Les zones

Les bornes des zones viennent des réglages du sport dans intervals.icu, et à défaut de ces valeurs, des défauts suivants.

| Zones                | Bornes hautes                    | En part de                |
| -------------------- | -------------------------------- | ------------------------- |
| Puissance            | {{fact zones.power}}, puis ouverte | FTP                     |
| Fréquence cardiaque  | {{fact zones.heartRate}}         | Fréquence cardiaque maximale |
| Allure               | {{fact zones.pace}}, puis ouverte | Vitesse seuil            |
