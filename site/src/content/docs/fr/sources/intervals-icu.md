---
title: intervals.icu
description: Ce qu'apporte la connexion avec intervals.icu, comment elle reste à jour, et OAuth face à une clé d'API.
sidebar:
  order: 2
translatedFrom: 5aa0b1cb49b90b1ed872cd2b92d8c773fcaef1ba
claims:
  - says: The intervals.icu source brings activities, wellness, fitness and form, the training calendar, and profile and zones.
    proof: src/features/settings/components/SourcesList.tsx#BRINGS_NOUNS
  - says: Signing in with intervals.icu asks for read access to activities, wellness, the calendar and settings, and asks for write access to activities when the first recording wants to upload, and for write access to the calendar when Keep my plan in step is turned on.
    proof: src/features/auth/constants.ts
  - says: Keeping the plan in step sends your own entries to the intervals.icu calendar only when its switch is on, and is described on its own page.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: An API key is checked with intervals.icu before it is kept.
    proof: src/features/auth/hooks/useApiKeyLogin.ts
  - says: Push notifications are available with an OAuth sign-in and not with an API key.
    proof: src/shared/app/source/index.ts#remotePush
  - says: A signed-in intervals.icu source shows a button to use an API key, or to sign in with intervals.icu instead, from its own page.
    proof: src/features/settings/components/SourcesList.tsx#useIntervalsKeySwitch
  - says: Fitness, fatigue, form and eFTP come from intervals.icu alone and stay blank without it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
  - says: Removing an OAuth intervals.icu source also ends Veloq's access at intervals.icu, for every phone using the account.
    proof: src/features/settings/components/SourcesList.tsx#endRemoteAccess
  - says: The temperature, feels-like and wind on an activity are the weather intervals.icu holds for it, and its activity streams carry them.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/endpoints.rs#DEFAULT_STREAM_TYPES
  - says: intervals.icu sends them with the activity, and the activity list says whether it holds weather for each one.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/wire.rs#ACTIVITY_FIELDS
  - says: Veloq asks no weather service and sends no position or time to get any.
    proof: modules/veloqrs/rust/veloqrs/src/net/intervals/mod.rs#BASE_URL
  - says: An activity intervals.icu holds no weather for shows none, and a temperature from the device's sensor names the device.
    proof: src/features/activity/components/stats/useActivityStats.ts#fromWeather
  - says: The Conditions card's context reads Weather from intervals.icu when the temperature is intervals.icu's.
    proof: src/features/activity/components/stats/useActivityStats.ts#conditionParts
  - says: The background jobs page says the sync and the downloads bring the weather intervals.icu holds for each activity.
    proof: src/features/settings/components/BackgroundJobPage.tsx#Source
---

intervals.icu est la source qui contient le plus. Veloq n'a pas de compte à lui ni de serveur qui détient ton entraînement : la connexion relie la bibliothèque de ton téléphone à ton compte intervals.icu, et les activités sont copiées sur le téléphone.

## Ce qu'elle apporte

Les activités, le bien-être, la forme et la fatigue, le calendrier d'entraînement, ainsi que ton profil et tes zones. Le calendrier est lu en entier et gardé sur le téléphone. Ce que Veloq peut y renvoyer, et quand, est expliqué dans [échanger les plans](../exchanging-plans/). Fitness, fatigue, forme et eFTP sont des chiffres qu'intervals.icu calcule, donc ils restent vides sans lui. Les nouvelles activités arrivent quand intervals.icu les pousse, ce qui demande la connexion OAuth.

## Météo

La température, la température ressentie et le vent d'une activité sont la météo qu'intervals.icu détient pour elle. intervals.icu les envoie avec l'activité, et Veloq les copie sur le téléphone avec le reste. Veloq ne demande aucun service météo et n'envoie ni position ni heure pour en obtenir un. Une activité pour laquelle intervals.icu n'a pas de météo n'en affiche aucune.

Sur une activité, la ligne de la température affiche **{{label activity.stats.weatherFromIntervals}}** lorsque la température vient d'intervals.icu. Une température marquée comme celle de ton appareil est la mesure du capteur de l'enregistrement, et la fiche le signale ainsi.

La page des tâches de fond donne la même réponse pour la synchronisation et les téléchargements : **{{label backgroundJobs.page.source.weather}}**. Voir [tâches de fond](../../data/background-jobs/).

## Deux façons de se connecter

- **OAuth** est la voie habituelle. Tu te connectes sur la page d'intervals.icu elle-même, Veloq demande l'accès en lecture à tes activités, ton bien-être, ton calendrier et tes réglages, demande l'accès en écriture aux activités lorsque le premier enregistrement veut être envoyé, et l'accès en écriture au calendrier lorsque tu actives **{{label planExchange.switch}}**. À la connexion, il ne demande que l'accès en lecture. L'échange passe par un petit relais qui détient le secret de l'app et aucune de tes données. Il permet à intervals.icu de pousser des alertes vers le téléphone.
- **Une clé d'API** est une clé que tu copies depuis tes réglages intervals.icu. Veloq la vérifie auprès d'intervals.icu avant de la garder. Elle ne peut pas recevoir d'alertes push.

Ouvre la source depuis ta liste **{{label sources.title}}** pour passer de l'une à l'autre. Celle que tu as utilisée est indiquée sur la page de la source.

{{gallery source-detail intervals}}

## Quand tu y supprimes une activité

Une activité que tu supprimes sur intervals.icu disparaît du téléphone à la synchronisation suivante, sauf si une autre source la détient aussi. Veloq garde pour elle une entrée d'historique avec son nom, son sport, son départ, sa distance et la raison de son départ. L'entrée reste une fois l'activité partie.

## La retirer

Retirer intervals.icu garde toutes les activités et tous les chiffres qu'il a apportés. Une connexion OAuth est aussi terminée chez intervals.icu, ce qui déconnecte tout autre téléphone qui utilise le même compte. Voir [retirer une source](../removing-a-source/).

Pour ce qu'une source te donne que les autres ne te donnent pas, voir [ce qui marche sans intervals.icu](../advanced/without-intervals-icu/).
