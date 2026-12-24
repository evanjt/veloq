---
title: Sources
description: D'où viennent tes activités et tes chiffres du quotidien, et ce que fait Veloq quand deux sources détiennent la même chose.
sidebar:
  order: 2
translatedFrom: 6925feb23a66eaa07b3305eebf31d1189a5e96f9
claims:
  - says: A library is filled from intervals.icu, a Garmin key, imported files, activities recorded on the phone, Health Connect and Apple Health, and removing a source keeps what it brought.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/library/sources.rs
---

Veloq garde ta bibliothèque sur le téléphone. Ce qui la remplit s'appelle une **source** : un compte intervals.icu, une clé Garmin, des fichiers d'activités que tu importes, des activités que tu enregistres sur le téléphone, ou le magasin de santé du téléphone lui-même. Tu peux en avoir plusieurs à la fois.

Tes sources sont listées sur la page de ton compte sous **{{label sources.title}}**, et **{{label feed.emptyLibrary.addSource}}** y ajoute la suivante. Choisir une source ouvre sa propre page.

{{gallery sources-screen held}}

## Chaque source

- [Fichiers et exports complets](files-and-whole-exports/)
- [intervals.icu](intervals-icu/)
- [Garmin](garmin/)
- [Apple Health](apple-health/)
- [Health Connect](health-connect/)
- [Retirer une source](removing-a-source/)

## Le détail

Pour quand tu veux savoir quelle valeur l'emporte, et comment chaque source apporte ses données.

- [Quelle valeur l'emporte](advanced/which-figure-wins/), avec l'ordre des sources de bien-être
- [Comment fonctionne la synchronisation](advanced/how-sync-works/)
- [Ce qui marche sans intervals.icu](advanced/without-intervals-icu/)
