---
title: Health Connect
description: Importer séances et bien-être depuis les apps d'un téléphone Android via Health Connect.
sidebar:
  order: 5
translatedFrom: 0824fc0c0f65880eb2a9f2b6297346ee99cad2bd
claims:
  - says: Health Connect brings activities and wellness from apps on the phone.
    proof: src/features/settings/components/AddSourceSheet.tsx#DETAIL_KEY
  - says: Health Connect shares the last 30 days with Veloq unless past data is allowed, and the source's page says so.
    proof: src/i18n/locales/en-GB.json#historyLimit
  - says: The history grant is changed in the phone's settings, and Veloq reads it again when you return to the app.
    proof: src/features/settings/components/SourcesList.tsx#healthConnectHistoryHeld
  - says: Veloq declares read permissions for Health Connect and no write.
    proof: src/features/health/index.ts
  - says: Deleting a workout in the health app removes it from Veloq unless you have added to it.
    proof: src/i18n/locales/en-GB.json#healthDeleteRemoves
  - says: Health Connect is ranked among the wellness sources after intervals.icu and Garmin, and before Apple Health.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
---

Sur Android, Health Connect est l'endroit où les apps de ton téléphone déposent leurs séances et leurs chiffres du quotidien. Veloq le lit comme une source unique, donc une activité enregistrée par une app de montre ou de vélo peut arriver dans la bibliothèque sans compte.

## L'ajouter

Ajoute Health Connect depuis la liste **{{label sources.title}}** de la page de ton compte, avec **{{label feed.emptyLibrary.addSource}}**. Veloq demande d'abord si des copies scellées de ses données peuvent aller vers ton stockage de sauvegarde, puis Android demande quels types de données partager. Si l'accès n'est pas donné, la page de la source le dit et t'oriente vers les réglages du téléphone. Veloq ne fait que lire et ne déclare aucune écriture.

{{gallery sources-screen held}}

## Trente jours, sauf si tu en autorises plus

Par défaut, Health Connect partage les 30 derniers jours. La page de la source l'indique tant que c'est la limite. Autorise les données passées dans les réglages du téléphone et reviens dans Veloq, qui relit l'autorisation, et l'historique plus ancien arrive.

## Chaque lecture est une tâche

Tant que Health Connect est connecté, la liste des tâches sous Synchronisation et téléchargements a une ligne appelée Lecture de vos données de santé. Chaque lecture est une exécution dans son historique, avec le nombre d'activités qu'elle a ajoutées, changées ou retirées. Si la partie bien-être d'une lecture échoue après l'arrivée des séances, l'exécution se termine comme faite en partie, avec sa raison, et la page de la source montre la même raison.

## Supprimer une séance

Si tu supprimes une séance dans l'app de santé, elle disparaît aussi de Veloq, sauf si tu y as ajouté quelque chose. Retirer la source, c'est différent : toutes les séances restent.

## Avec d'autres sources

Les chiffres de bien-être d'un jour peuvent venir de Health Connect quand intervals.icu et Garmin n'en ont pas, et avant Apple Health et les fichiers. Voir [quelle valeur l'emporte](../advanced/which-figure-wins/), et [retirer une source](../removing-a-source/).
