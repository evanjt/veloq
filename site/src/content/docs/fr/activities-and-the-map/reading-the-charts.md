---
title: Lire les graphiques
description: Une piste par flux, le repère qui suit ton doigt, le tableau des intervalles et les zones.
sidebar:
  order: 5
translatedFrom: cd8c0008116be974bcce6e2c148d9c68bbe87d90
claims:
  - says: The charts are one lane per stream stacked on one axis, each at its own scale with its own average line.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: A lane appears only when the activity has the stream, and speed or pace shows, never both.
    proof: src/features/activity/lib/chartConfig.ts
  - says: At least one lane stays on, and the choice is kept for every activity.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: Dragging sideways along a chart moves a marker on the map with no hold, and up and down still scrolls.
    proof: src/shared/charts/useChartGestures.ts
  - says: The intervals or laps table is open and tapping a row marks its range on the map.
    proof: src/features/activity/components/IntervalsTable.tsx
  - says: One row previews the time in each zone and opens a full zones page.
    proof: src/features/activity/components/ActivityChartsSection.tsx
  - says: Samples under the sport's auto-pause speed count as stopped and are left out of the pace line and its average.
    proof: src/features/activity/lib/chartConfig.ts
  - says: The weather lanes show the air temperature, feels-like, wind and gust intervals.icu holds for the activity, and Veloq asks no weather service.
    proof: src/features/activity/lib/chartConfig.ts
---

Les graphiques sont le premier onglet d'une activité. Chaque flux de l'activité a sa piste, et les pistes s'empilent sur un axe commun pour que ton regard descende le long de la page : la côte dans la piste d'altitude, la fréquence cardiaque qui grimpe en dessous.

## Les pistes

Les pastilles activent et désactivent les pistes :

| Pastille | Montre |
|---|---|
| Power | les watts |
| HR | la fréquence cardiaque |
| Cad | la cadence, en pas par minute à pied |
| Speed | pour tous les sports qui ne se lisent pas en allure |
| Pace | pour la course et la marche, et pour la natation aux 100 m ou 100 yd | <!-- figure: the swim pace unit in activity/lib/chartConfig.ts -->
| GAP | l'allure ajustée à la pente, venue d'intervals.icu |
| Elev | l'altitude |
| Grade | la pente lissée |
| W'bal | le bilan W', venu d'intervals.icu |
| Temp | la température de l'appareil |
| {{label chartTypes.airTemp}} | température de l'air |
| {{label chartTypes.feels}} | température ressentie |
| {{label chartTypes.wind}} | vitesse du vent, avec le point cardinal du vent au point où tu fais glisser |
| {{label chartTypes.gust}} | vitesse des rafales de vent |

Les quatre courbes météo sont la météo qu'intervals.icu détient pour l'activité, une activité sans météo n'a donc pas ces puces. Veloq n'interroge aucun service météo. Le titre de chaque courbe se termine par sa source, afin de ne pas confondre la température de l'appareil et celle de la météo.

Une pastille n'est là que si l'activité a le flux, donc une nage n'a pas de pastille Power, et tu n'obtiens jamais la vitesse et l'allure ensemble. L'allure ajustée à la pente et le bilan W' viennent d'intervals.icu, donc une activité issue d'un fichier, d'un enregistrement ou d'un magasin de santé n'a ni l'un ni l'autre.

La première fois, tu vois la puissance pour un sport qui la mesure, l'allure pour la natation, et la fréquence cardiaque pour les autres. Au moins une piste reste active, et ce que tu choisis est conservé pour toutes les activités. La hauteur d'une piste diminue à mesure qu'on en ajoute pour qu'elles tiennent toutes.

Chaque piste trace sa propre ligne de moyenne. La vitesse et l'allure se moyennent sur la distance rapportée au temps de déplacement, et un passage plus lent que la vitesse de pause automatique du sport compte comme un arrêt : il est écarté de la ligne d'allure et de la moyenne.

L'axe horizontal peut être la distance ou le temps.

## Suivre un point

Pose un doigt sur un graphique et fais-le glisser sur le côté. Un repère suit sur la carte. Pas besoin d'appuyer longuement d'abord. Glisser vers le haut ou le bas fait toujours défiler la page. Un toucher épingle un point.

Quand une longue activité a plus d'échantillons que le graphique n'a de pixels, chaque pixel garde son premier, son plus bas, son plus haut et son dernier, pour qu'un pic de sprint ne soit pas lissé.

Le graphique peut passer en plein écran, ce qui met un téléphone en paysage. **Show data** donne le même graphique sous forme de tableau, ce que lit aussi un lecteur d'écran.

{{walk activity-charts}}

## Intervalles et tours

Sous les pistes se trouve un tableau, intitulé Intervals ou Laps selon ce que sont les éléments, avec la distance, le temps, la vitesse ou l'allure, la fréquence cardiaque et la puissance de chacun. Des pastilles au-dessus donnent le nombre et le temps total par zone. Touche une ligne et sa plage est marquée sur la carte. Touche-la encore pour l'effacer. Le tableau est ouvert, pas replié.

## Zones

Une ligne donne un aperçu du temps passé dans chaque zone. Touche-la pour la page complète.

{{walk activity-zones}} D'où viennent les bornes, et pourquoi une fréquence cardiaque sur une borne compte là où elle compte, c'est expliqué dans [le temps par zone](../../maps-and-charts/advanced/time-in-zones/).
