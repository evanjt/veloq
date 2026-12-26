---
title: Le labo de détection
description: Comment un ordinateur essaie des réglages de sections et de regroupement de routes sur une zone de roulage avant d'en garder un seul.
sidebar:
  order: 2
translatedFrom: cc5f4882069cb01673fab747db34195b7ff04537
claims:
  - says: The lab offers the section settings or the route grouping, and the address holds the mode, the riding area and each value under trial.
    proof: web/connect/detectionLab.ts#labMode
  - says: The phone is asked for the riding areas, ranked by visits, and the first is chosen unless the address names another.
    proof: web/connect/detectionLab.ts#labArea
  - says: The lab is offered only when the phone lists every method it asks.
    proof: web/connect/detectionLab.ts#labListed
  - says: A section run is one slot on the phone, shared with its own preview screen, so a release while a run is in flight cancels it and starts another, and an answer about a superseded run changes nothing.
    proof: web/connect/detectionLab.ts
  - says: A value the engine would refuse is the held one.
    proof: web/connect/detectionLab.ts#trialOf
  - says: The before and after lists and the pairing of their sections come from the engine, and the page compares nothing.
    proof: web/connect/detectionLab.ts
  - says: Leaving the lab with values tried drops them, and keeping them asks first, because it analyses the whole library again.
    proof: web/connect/pages/DetectionLab.tsx
  - says: Detection is held while the phone finishes other work, and the lab says so and lifts by itself.
    proof: web/connect/pages/DetectionLab.tsx
---

Le labo est l'endroit où tu vois ce qu'un réglage de détection ferait avant qu'il le fasse. Changer un réglage pour de bon oblige le téléphone à réanalyser toute la bibliothèque. Le labo lance la même détection sur une seule zone de roulage et dessine le résultat à côté de ce que tu as maintenant.

{{walk connect-detection-lab}}

## Ce qu'il montre

**{{label connectPage.detectionLab.mode}}** choisit ce qui est essayé : les réglages de sections, ou **{{label connectPage.detectionLab.modeGrouping}}**. **{{label connectPage.detectionLab.area}}** liste les endroits où tu roules le plus, chacun avec son nom et ses passages, et le premier est choisi jusqu'à ce que tu en prennes un autre. **{{label connectPage.detectionLab.values}}** sont des curseurs sur les plages où le moteur a été éprouvé, qui partent des valeurs que le téléphone détient maintenant.

En mode sections, la carte dessine les sections que le téléphone a maintenant, et ce que les nouvelles valeurs changeraient. La légende nomme les trois choses que les couleurs permettent de lire : **{{label connectPage.detectionLab.legendRidden}}**, **{{label connectPage.detectionLab.legendMerged}}** et **{{label connectPage.detectionLab.legendDropped}}**. **{{label connectPage.detectionLab.changes}}** liste chaque section et ce qui change pour elle, ou dit **{{label connectPage.detectionLab.noChanges}}**

En mode regroupement, la page compte les routes : **{{label connectPage.detectionLab.groupingNowThen}}**.

## Comment un essai se déroule

Relâcher un curseur lance un calcul sur le téléphone, et la page montre sa progression. Le téléphone n'a qu'une place pour un calcul de sections, et son propre écran d'aperçu utilise la même. Donc relâcher un curseur pendant qu'un calcul tourne annule ce calcul et en lance un autre, et une réponse qui arrive pour le calcul précédent est écartée, pour que la carte ne dessine jamais un mélange de deux.

Si le téléphone fait tourner un aperçu à lui, le labo dit **{{label connectPage.detectionLab.busy}}** S'il retient la détection le temps que d'autres travaux se terminent, il dit **{{label connectPage.detectionLab.held}}** et un aperçu qui n'est pas allé au bout nomme l'heure à laquelle il pourra repartir.

Le labo ne compare rien lui-même. Le moteur construit la liste avant et la liste après, et dit quelle section correspond à laquelle, donc le labo et l'aperçu du téléphone s'accordent.

Une valeur que tu saisis et que le moteur refuserait n'est pas essayée : le labo garde celle que le téléphone détient.

## Garder ou partir

**{{label settings.previewKeep}}** applique les valeurs au téléphone, après une confirmation qui dit ce que ça coûte : **{{label settings.previewKeepWarning}}** Pour le regroupement, elle dit **{{label settings.groupingKeepWarning}}** **{{label settings.previewDiscard}}** les abandonne. Quitter la page avec des valeurs essayées demande d'abord, et les valeurs ne sont pas gardées.

Ce que les valeurs signifient, et ce que chacune fait aux sections, est dans [Réglage fin](../../../routes-and-sections/advanced/tuning/). Le même essai tourne sur le téléphone dans les réglages, dans l'aperçu des sections.
