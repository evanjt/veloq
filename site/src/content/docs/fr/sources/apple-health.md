---
title: Apple Health
description: Importer les séances et, si tu le choisis, le bien-être depuis Apple Health sur un iPhone.
sidebar:
  order: 4
translatedFrom: 0930c6de87fdc0b74373a74c50868d05d064184a
claims:
  - says: Apple Health brings activities and wellness from the health store on the phone.
    proof: src/features/settings/components/AddSourceSheet.tsx#DETAIL_KEY
  - says: Veloq reads from Apple Health and writes nothing to it.
    proof: src/features/health/lib/appleHealthAvailable.ts
  - says: Wellness from Apple Health is a switch of its own, which reads resting heart rate, HRV, sleep, body weight and steps into your wellness days.
    proof: src/i18n/locales/en-GB.json#wellnessDescription
  - says: Deleting a workout in the health app removes it from Veloq unless you have added to it.
    proof: src/i18n/locales/en-GB.json#healthDeleteRemoves
  - says: Adding Apple Health asks first whether sealed copies of its data may go to the backup storage you chose.
    proof: src/features/settings/lib/autobackup/healthNotice.ts
  - says: Apple Health is ranked among the wellness sources after intervals.icu, Garmin and Health Connect.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
---

Sur un iPhone, Apple Health est une source à part entière. Il contient les séances de ta montre et d'autres apps, et Veloq les lit dans la bibliothèque avec leurs parcours, fréquence cardiaque, puissance, cadence, vitesse et distance.

## L'ajouter

Ajoute Apple Health depuis la liste **{{label sources.title}}** de la page de ton compte, avec **{{label feed.emptyLibrary.addSource}}**. Veloq te demande avant de demander au téléphone : des copies scellées de tes données Apple Health peuvent partir vers le stockage de sauvegarde que tu as choisi, et rien là-bas ne peut être lu sans ta clé de sauvegarde. Ensuite le téléphone demande quels types de données partager. Tu peux en autoriser moins, et Veloq ne lit que ce que tu autorises.

{{gallery sources-screen held}}

## Le bien-être est un second interrupteur

Les séances viennent avec la source. Le bien-être, c'est-à-dire la fréquence cardiaque au repos, la VFC, le sommeil, le poids et les pas, est un interrupteur sur la page de la source, parce que beaucoup de gens les reçoivent déjà de Garmin ou d'intervals.icu. Activé, Apple Health devient l'une des sources où un jour de bien-être peut prendre une valeur, classée après intervals.icu, Garmin et Health Connect. [Quelle valeur l'emporte](../advanced/which-figure-wins/) donne l'ordre.

## Chaque lecture est une tâche

Tant que Apple Health est connecté, la liste des tâches sous Synchronisation et téléchargements a une ligne appelée Lecture de vos données de santé. Chaque lecture est une exécution dans son historique, avec le nombre d'activités qu'elle a ajoutées, changées ou retirées. Si la partie bien-être d'une lecture échoue après l'arrivée des séances, l'exécution se termine comme faite en partie, avec sa raison, et la page de la source montre la même raison.

## Supprimer une séance

Veloq lit, et n'écrit rien en retour. Si tu supprimes une séance dans l'app Santé, elle disparaît aussi de Veloq, sauf si tu y as ajouté quelque chose. Retirer la source, c'est différent : toutes les séances restent.

Voir [retirer une source](../removing-a-source/).
