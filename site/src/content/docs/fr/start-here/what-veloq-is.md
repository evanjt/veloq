---
title: Ce qu'est Veloq
description: Ce que Veloq fait de tes activités, ce qu'il garde, et où il le garde.
sidebar:
  order: 1
translatedFrom: e2fd32820cba1e6ac70bc6ffe2fe224abffdfe19
claims:
  - says: The library is one database file in the app's own storage, and no Veloq server holds training data.
    proof: src/shared/native/engine.ts
  - says: The only Veloq server pieces are a sign-in relay at auth.veloq.fit and push device tokens.
    proof: src/features/auth/constants.ts#OAUTH
  - says: Sections and routes are found on the phone from tracks already in the library.
    proof: modules/veloqrs/rust/tracematch/src/sections/mod.rs
  - says: The app runs on Android and iOS at or above the stated versions.
    proof: app.json
---

Veloq lit tes activités et te les montre plus en détail que l'endroit d'où elles viennent. Il les dessine sur une carte, compte le temps passé dans chaque zone, et repère les routes et les côtes sur lesquelles tu reviens sans cesse. La charge, la forme, la fatigue et la fraîcheur viennent d'intervals.icu, donc sans compte intervals.icu elles ne s'affichent pas.

Tout repose sur une idée : les chiffres sont à toi, et ils vivent sur ton téléphone.

## Ce qu'il garde

Tout va dans une **bibliothèque**, un seul fichier de base de données dans le stockage propre de l'appli. Les activités, le bien-être, les sections, les réglages et les calculs faits dessus y sont tous. Il n'y a pas de compte Veloq ni de serveur Veloq qui détienne ton entraînement. Deux petits morceaux sont hébergés : le relais qui termine une connexion intervals.icu (il détient le secret de l'appli, pas tes données), et les jetons de notification qui permettent aux notifications de retrouver ton téléphone.

Les sections et les itinéraires sont aussi calculés sur le téléphone, à partir des tracés que tu as déjà. Voir [itinéraires et sections](../../routes-and-sections/).

## D'où viennent les activités

Une bibliothèque peut se remplir à partir de plusieurs endroits, et aucun n'est obligatoire :

- **intervals.icu**, la source la plus riche. Veloq n'y est pas affilié. Elle apporte le calendrier planifié, ton profil et ses propres chiffres.
- **Une clé Garmin**, pour les activités Garmin sans compte intervals.icu.
- **Des fichiers** que tu importes : FIT, GPX, TCX et les exports de compte complets.
- **Health Connect** ou **Apple Health**, là où le téléphone les propose.
- **Enregistrer** une activité dans Veloq lui-même.

La page suivante, [façons d'entrer](../ways-in/), te guide dans les choix.

## Ce qu'il faut

Veloq tourne sur Android {{fact os.androidMin}} et plus récent, et sur iOS {{fact os.iosMin}} et plus récent.

## À lire ensuite

Si tu préfères regarder avant de sauter, essaie [la démo](../the-demo/). Si tu sais ce que tu veux, va à [façons d'entrer](../ways-in/).
