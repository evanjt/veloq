---
title: Ce qui marche sans intervals.icu
description: Ce que permet chaque façon de se connecter, et ce qui demande un compte intervals.icu.
sidebar:
  order: 3
translatedFrom: 062380e143bee7311faf881a1c2b60d69dbbc629
claims:
  - says: Each way of signing in is one of intervals.icu with OAuth, intervals.icu with an API key, a Garmin key, imported files alone, or the demo.
    proof: src/shared/app/source/index.ts#SOURCES
  - says: Only the intervals.icu sign-ins have pages of their own to send you to.
    proof: src/shared/app/source/index.ts#links
  - says: A push token is registered only with an OAuth sign-in, since the server proves the athlete with an OAuth token alone.
    proof: src/shared/app/source/index.ts#remotePush
  - says: The phone announces an activity that arrives without your action where a source delivers activities in the background, which is an intervals.icu push or a Garmin pull.
    proof: src/shared/app/source/index.ts#localNotify
  - says: An OAuth grant carries scopes, so writing needs a write scope it may lack.
    proof: src/shared/app/source/index.ts#scoped
  - says: A new recording stays on the device when no credential that can upload is held, when the grant has no write permission, or when you turned automatic upload off.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/recording_destination.rs#FfiKeptReason
  - says: Soreness, fatigue, stress, mood and motivation come from intervals.icu alone, and fitness, fatigue, form and eFTP come from intervals.icu alone, blank without it.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/wellness_resolve.rs#PRECEDENCE
  - says: A library of imported files has no account, no credential and no connector.
    proof: src/shared/app/source/index.ts#files
---

Tu n'as pas besoin d'un compte intervals.icu pour utiliser Veloq. La bibliothèque est sur le téléphone, et une clé Garmin, des fichiers d'activité, des activités que tu enregistres et le magasin de santé du téléphone peuvent chacun la remplir. Sans compte, ce qui change, c'est ce que le compte faisait pour toi.

## Ce que peut chaque façon d'entrer

| | Ouvre ses propres pages | Notifications push | Activités annoncées à leur arrivée | L'écriture demande une portée |
|---|---|---|---|---|
| {{label settings.authOAuth}} | {{fact sources.oauth.sitePages}} | {{fact sources.oauth.remotePush}} | {{fact sources.oauth.localNotify}} | {{fact sources.oauth.scoped}} |
| {{label settings.authApiKey}} | {{fact sources.apiKey.sitePages}} | {{fact sources.apiKey.remotePush}} | {{fact sources.apiKey.localNotify}} | {{fact sources.apiKey.scoped}} |
| {{label settings.authGarmin}} | {{fact sources.garmin.sitePages}} | {{fact sources.garmin.remotePush}} | {{fact sources.garmin.localNotify}} | {{fact sources.garmin.scoped}} |
| {{label filesSource.authLabel}} | {{fact sources.files.sitePages}} | {{fact sources.files.remotePush}} | {{fact sources.files.localNotify}} | {{fact sources.files.scoped}} |
| {{label settings.authDemo}} | {{fact sources.demo.sitePages}} | {{fact sources.demo.remotePush}} | {{fact sources.demo.localNotify}} | {{fact sources.demo.scoped}} |

Le tableau est lu dans le code à la construction de ce site.

Chaque source que tu détiens est une ligne sur la page du compte. Une clé Garmin seule ressemble à ceci, les autres façons d'entrer restant à ajouter :

{{gallery sources-list added-source}}

## Garmin et intervals.icu ensemble

Les deux peuvent être connectés en même temps, depuis le premier écran avec **{{label login.startBoth}}** ou plus tard depuis le connecteur Garmin. La clé Garmin s'ajoute à côté de la connexion intervals.icu et ne la remplace jamais. La source d'où chaque sorte de chiffre est essayée, dans l'ordre, est dans [quel chiffre l'emporte](../which-figure-wins/).

Avec les deux connectés, le push d'intervals.icu donne l'alerte, et la récupération Garmin comble les activités qui ne sont pas encore arrivées. Le premier écran liste ce qu'apporte chaque départ.

## Ce que ça veut dire

- **Pages.** Seules les deux connexions intervals.icu ont un site à elles vers lequel t'envoyer. Une clé Garmin, des fichiers et la démo n'en ont pas.
- **Push.** Les notifications push demandent une connexion OAuth, parce que le serveur prouve qui tu es avec un jeton OAuth seulement. Une clé d'API ne peut pas en enregistrer.
- **Activités annoncées.** Là où une source livre des activités en arrière-plan, c'est le téléphone lui-même qui annonce une nouvelle activité. C'est un push d'intervals.icu, que possède une connexion OAuth et pas une clé d'API, ou une récupération Garmin. Il ne faut aucun jeton.
- **Écriture.** Une connexion OAuth porte des portées, donc envoyer une activité demande une portée d'écriture que tu n'as peut-être pas accordée.

## Enregistrer sans compte

Une activité que tu enregistres est stockée sur le téléphone, quelle que soit ta connexion. Elle ne part vers intervals.icu que s'il y a un identifiant capable d'envoyer, que l'autorisation permet d'écrire et que l'envoi automatique est activé. Sinon elle reste sur l'appareil. La façon dont les envois sont réessayés est dans [comment fonctionne la synchronisation](../how-sync-works/).

## Les chiffres

Sans intervals.icu, la charge, la forme, la fatigue, la fraîcheur, le rythme de progression et l'eFTP restent vides. Voir [quel chiffre l'emporte](../which-figure-wins/). Les cinq valeurs de ressenti (courbatures, fatigue, stress, humeur et motivation) n'ont pas d'autre source, donc un jour n'en montre aucune. [À qui est le chiffre](../../../fitness/whose-number-it-is/) liste ce qu'une bibliothèque sans intervals.icu affiche quand même.

## Ce qui reste pareil

Les itinéraires et les sections, la carte et les graphiques sont calculés sur le téléphone à partir des activités de la bibliothèque, donc ils ne dépendent pas de leur provenance.
