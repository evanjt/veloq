---
title: Un premier tour d'horizon
description: Les cinq onglets, ce qu'il y a dans chacun, et où se trouvent les réglages.
sidebar:
  order: 4
translatedFrom: fa62281cde224fa213e0a92ddd859caffb8d1345
claims:
  - says: The app has five tabs, Feed, Map, Fitness, Insights and Settings.
    proof: src/shared/ui/BottomTabBar.tsx
  - says: The feed lists activities newest first and can be searched by name and filtered.
    proof: src/features/home/components/FeedScreen.tsx
  - says: The map shows every activity on one map.
    proof: src/features/maps/screens/MapScreen.tsx
  - says: The Fitness tab has four pages, Fitness, Calendar, Performance and Trends.
    proof: src/features/fitness/screens/FitnessScreen.tsx
  - says: With no intervals.icu and no wellness source, the Fitness tab opens on Calendar.
    proof: src/shared/app/fitnessEntry.ts
  - says: Insights cards are chosen by rules on the phone.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/insights/rank.rs#rank
  - says: Settings groups its rows under Appearance, Data and recording, and Library and backup, with the app tour under About.
    proof: src/features/settings/screens/SettingsTabScreen.tsx
---

Quelle que soit ta porte d'entrée, tu arrives sur les mêmes cinq onglets, en bas de l'écran. Voici ce que contient chacun. Rien de tout ça n'a besoin d'un guide, mais ça t'évite quelques tapotements.

## {{label navigation.feed}}

{{walk tab-feed}}

Tes activités, les plus récentes d'abord, chacune sous forme de carte avec sa carte, sa distance, son temps et une barre montrant combien de temps tu as passé dans chaque zone. Tire vers le bas pour synchroniser, saisis un nom dans le champ de recherche pour en retrouver une, et ouvre les filtres pour affiner par date, distance, durée, sport ou étiquette. Touche une carte pour ouvrir l'activité. Garde le doigt dessus pour un menu.

## {{label navigation.map}}

{{walk tab-map}}

Toutes tes activités sur une seule carte. Les points se regroupent quand ils sont proches, et les tracés se dessinent à mesure que tu zoomes. C'est sur la carte que vit la carte de chaleur, et c'est là qu'apparaissent les sections dès que Veloq en a trouvé. Voir [cartes et graphiques](../../maps-and-charts/).

## {{label navigation.fitness}}

{{walk tab-fitness}}

Quatre pages entre lesquelles tu glisses : **Fitness** (forme et fatigue dans le temps), **Calendar**, **Performance** (tes meilleurs efforts pour chaque durée) et **Trends**. Voir [la science de la forme](../../fitness/). Une bibliothèque sans compte intervals.icu ni source de bien-être s'ouvre sur **Calendar**, qui n'a besoin ni de l'un ni de l'autre.

## {{label navigation.insights}}

{{walk tab-insights}}

Une courte liste de choses qui valent le coup d'œil, choisies par des règles qui tournent sur ton téléphone : un nouveau record sur une section, un cap de forme, cette semaine comparée à la précédente. Il y a aussi des listes de tes itinéraires et de tes sections. Voir [itinéraires et sections](../../routes-and-sections/).

## {{label navigation.settings}}

{{walk tab-settings}}

Les lignes sont regroupées par usage : **{{label settings.groupShows}}**, **{{label settings.groupCollects}}** et **{{label settings.groupKeeps}}**, qui contient les itinéraires et sections, la sauvegarde, les ordinateurs liés et l'import. Ton compte est la première ligne. Vers le bas, **{{label settings.appTour}}** rejoue une courte visite de l'appli, et **{{label settings.releaseNotes}}** montre ce qui a changé.

## Et ensuite

- Choisis une section que tu fais souvent, à vélo ou à pied, et ouvre sa page.
- Active la [sauvegarde](../../data/) avant d'en avoir besoin.
- Reviens aux [façons d'entrer](../ways-in/) quand tu veux ajouter une source.
