---
title: Retrouver une activité
description: Chercher par nom, affiner par date, distance, durée, dénivelé, sport et étiquette, et que faire quand rien ne correspond.
sidebar:
  order: 3
translatedFrom: 98706ba3a5851cab3d259b452791e20069641b3a
claims:
  - says: The search field looks through the whole library on the phone, matching the name or the sport, ignoring case, accents and surrounding spaces.
    proof: src/features/activity/lib/feedFilter.ts
  - says: The filter panel has Last 90 days, This year and Last year presets, and bars for date, distance, duration and climb.
    proof: src/features/activity/components/FeedFilterPanel.tsx
  - says: A bar with both handles on its ends is no filter.
    proof: src/features/activity/lib/feedFilter.ts
  - says: Filters of different kinds all have to hold, and chips of one kind are alternatives.
    proof: src/features/activity/lib/feedFilter.ts
  - says: When the phone's list runs out and a name or dates are set, the feed offers a search of intervals.icu.
    proof: src/features/activity/lib/remoteSearch.ts
---

Touche le champ de recherche en haut du fil : il ouvre les filtres et accepte un nom. Les deux travaillent sur toute la bibliothèque de ton téléphone, pas seulement sur la partie que tu as fait défiler.

{{walk tab-feed}}

## Recherche

Le champ cherche dans le nom d'une activité ou son sport. La casse, les accents et les espaces en trop n'ont pas d'importance, donc des majuscules trouvent quand même un nom en minuscules. Le sport compte aussi : chercher le type en eau libre trouve les nages. Mettre le champ au premier plan ouvre les filtres. Valider un nom les referme et garde le nom sous forme de pastille, et fermer la recherche efface le nom et referme les filtres.

## Filtres

Le panneau reste épinglé au-dessus de la liste tant qu'il est ouvert.

{{walk feed-filter-panel}}

- **Pastilles de sport**, comme vélo, course, eau, marche et musculation.
- **Quatre boutons**, Date, Distance, Duration et Climb, deux par deux sur un téléphone. En presser un montre sa barre en dessous et masque toute autre, et le presser de nouveau la masque. Un bouton dont le filtre est réglé est mis en évidence. Chaque barre a deux poignées ; laisse-les toutes deux aux extrémités et elle ne filtre rien. La barre de date propose des préréglages pour les 90 derniers jours, cette année et l'année dernière.
- **Climb** offre le choix entre Total et Per km (Per mile en unités impériales) sur une seule barre. Total, c'est le nombre de mètres grimpés en tout. Per km divise le dénivelé par la distance en kilomètres, donc une activité de moins d'un kilomètre, ou sans distance ni dénivelé, n'en a pas et est écartée tant qu'il est réglé. Les deux peuvent être réglés, et ils se combinent. Le bouton est absent quand aucune activité de la bibliothèque n'a de dénivelé, et la recherche dans ton compte intervals.icu n'est pas proposée tant qu'une plage de dénivelé est réglée.
- **Pastilles d'étiquettes**, les plus utilisées d'abord. Voir [modifier une activité](../editing-an-activity/) pour savoir d'où viennent les étiquettes.

Les filtres de natures différentes s'additionnent : une course, et de plus de dix kilomètres, et l'an dernier. Les pastilles d'une même nature sont des alternatives : deux sports choisis montrent l'un ou l'autre.

Panneau fermé, chaque filtre en vigueur s'affiche comme une pastille que tu peux retirer, avec le nombre de résultats.

## Rien trouvé

Le fil dit quels filtres il utilisait et propose **{{label common.clearFilters}}**.

## Quand le téléphone ne l'a pas

Si la liste est épuisée et que tu as saisi un nom ou réglé une plage de dates, **{{label feed.remote.offer}}** apparaît. Il interroge intervals.icu, montre ce qu'il trouve sous un titre à part, et en toucher une la télécharge et l'ouvre. Il faut pour cela un compte intervals.icu connecté. intervals.icu limite le nombre de résultats d'une recherche par nom, et l'appli le dit quand cela arrive.

La carte a ses propres filtres, décrits dans [la carte](../the-map/).
