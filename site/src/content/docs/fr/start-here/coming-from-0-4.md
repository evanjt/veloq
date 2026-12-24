---
title: Si tu viens de la 0.4
description: Ce qui change quand tu mets à jour depuis la 0.4, ce qui marche comme avant, et où chaque changement est expliqué.
sidebar:
  order: 5
translatedFrom: 894dec1863f8e9c536f023bb52b8a2d57f840e43
claims:
  - says: Removing a source keeps the data it brought into the library.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
  - says: Form reads as absolute, as a percent of fitness, or on Auto, which follows the intervals.icu profile.
    proof: src/app/display-settings.tsx
---

La mise à jour garde ta bibliothèque sur le téléphone. intervals.icu fonctionne comme avant. Voici les changements à connaître.

## Ce qui est nouveau

- **Plus de sources.** Garmin, Apple Health ou Health Connect, et tes propres fichiers peuvent venir s'ajouter à intervals.icu. [Sources](../../sources/) explique comment chacune remplit la bibliothèque. En retirer une garde ce qu'elle a apporté.
- **Quelle source passe en premier.** L'ordre du bien-être décide quel chiffre est retenu quand deux sources donnent la même mesure. [Quel chiffre l'emporte](../../sources/advanced/which-figure-wins/) explique la règle.
- **La forme en part de la condition physique.** Règle **{{label settings.formDisplay}}** sur un pourcentage sous **{{label settings.display}}**, ou laisse sur Auto pour suivre intervals.icu. [Forme, fatigue et fraîcheur](../../fitness/fitness-fatigue-and-form/) explique les chiffres.
- **Les sauvegardes attendent une clé de récupération.** Enregistres-en une une fois et les sauvegardes quotidiennes continuent. [Clé de récupération](../../backup-and-privacy/recovery-key/) montre comment faire.

{{walk settings-display}}

## Ce qui a changé

- Le dénivelé vient uniquement de ce que l'appareil a enregistré. Les profils, les pentes et les meilleurs efforts en montée peuvent se lire différemment.
- Les nombres de passages sont recomptés à la première ouverture, et les sections peuvent bouger à la prochaine détection.
- Certains chiffres se calculent autrement : l'allure seuil, la vitesse moyenne, la zone de puissance la plus haute et les périodes glissantes.

## Ce qui a disparu

- L'export GPX ou GeoJSON de toutes les activités.
- La recherche de correspondances sur une activité.
