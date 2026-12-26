---
title: intervals.icu
description: Ce qu'apporte la connexion avec intervals.icu, comment elle reste à jour, et OAuth face à une clé d'API.
sidebar:
  order: 2
translatedFrom: 1b15a343fe66e6317625e76a25c6151508f42bdf
claims:
  - says: The intervals.icu source brings activities, wellness, fitness and form, the training calendar, and profile and zones.
    proof: src/features/settings/components/SourcesList.tsx#BRINGS_NOUNS
  - says: Signing in with intervals.icu asks for read access to activities, wellness, the calendar and settings, and asks for write access to activities when the first recording wants to upload.
    proof: src/features/auth/constants.ts
  - says: An API key is checked with intervals.icu before it is kept.
    proof: src/features/auth/hooks/useApiKeyLogin.ts
  - says: Push notifications are available with an OAuth sign-in and not with an API key.
    proof: src/shared/app/source/index.ts#remotePush
  - says: A signed-in intervals.icu source shows a button to use an API key instead, or OAuth instead, from its own page.
    proof: src/features/settings/components/SourcesList.tsx#useIntervalsKeySwitch
  - says: Fitness, fatigue, form and eFTP come from intervals.icu alone and stay blank without it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
  - says: Removing an OAuth intervals.icu source also ends Veloq's access at intervals.icu, for every phone using the account.
    proof: src/features/settings/components/SourcesList.tsx#endRemoteAccess
---

intervals.icu est la source qui contient le plus. Veloq n'a pas de compte à lui ni de serveur qui détient ton entraînement : la connexion relie la bibliothèque de ton téléphone à ton compte intervals.icu, et les activités sont copiées sur le téléphone.

## Ce qu'elle apporte

Les activités, le bien-être, la forme et la fatigue, le calendrier d'entraînement, ainsi que ton profil et tes zones. Fitness, fatigue, forme et eFTP sont des chiffres qu'intervals.icu calcule, donc ils restent vides sans lui. Les nouvelles activités arrivent quand intervals.icu les pousse, ce qui demande la connexion OAuth.

## Deux façons de se connecter

- **OAuth** est la voie habituelle. Tu te connectes sur la page d'intervals.icu elle-même, Veloq demande l'accès en lecture à tes activités, ton bien-être, ton calendrier et tes réglages, et ne demande l'accès en écriture que lorsque le premier enregistrement veut être envoyé. L'échange passe par un petit relais qui détient le secret de l'app et aucune de tes données. Il permet à intervals.icu de pousser des alertes vers le téléphone.
- **Une clé d'API** est une clé que tu copies depuis tes réglages intervals.icu. Veloq la vérifie auprès d'intervals.icu avant de la garder. Elle ne peut pas recevoir d'alertes push.

Ouvre la source depuis ta liste **{{label sources.title}}** pour passer de l'une à l'autre. Celle que tu as utilisée est indiquée sur la page de la source.

{{gallery source-detail intervals}}

## Quand tu y supprimes une activité

Une activité que tu supprimes sur intervals.icu disparaît du téléphone à la synchronisation suivante, sauf si une autre source la détient aussi. Veloq garde pour elle une entrée d'historique avec son nom, son sport, son départ, sa distance et la raison de son départ. L'entrée reste une fois l'activité partie.

## La retirer

Retirer intervals.icu garde toutes les activités et tous les chiffres qu'il a apportés. Une connexion OAuth est aussi terminée chez intervals.icu, ce qui déconnecte tout autre téléphone qui utilise le même compte. Voir [retirer une source](../removing-a-source/).

Pour ce qu'une source te donne que les autres ne te donnent pas, voir [ce qui marche sans intervals.icu](../advanced/without-intervals-icu/).
