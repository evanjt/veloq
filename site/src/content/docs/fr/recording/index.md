---
title: Enregistrer
description: Comment Veloq enregistre une activité sur le téléphone, ce qu'il fait quand quelque chose tourne mal, et ce qui sort de l'app.
sidebar:
  order: 5
translatedFrom: 74b1aedfb60290e0c9c7bf82c7c27cc8acddb169
claims:
  - says: Recording writes an activity to the phone first, and only intervals.icu is an upload target.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#INTERVALS
---

Veloq enregistre les activités sur le téléphone lui-même : une trace GPS en extérieur, des capteurs en intérieur, un journal série par série pour une séance de musculation. Rien n'exige un compte chez nous, et un enregistrement ne va que là où tu l'envoies.

## Pour commencer

- [Ta première activité](your-first-activity/) : démarrer, rouler, arrêter, enregistrer.
- [Capteurs](sensors/) : appairer une ceinture, un capteur de puissance ou de cadence.
- [Séances planifiées et parcours](planned-workouts/) : partir de ton calendrier, et suivre un parcours enregistré.
- [Séances de musculation](strength-workouts/) : séries, repos, barres et disques.
- [La montre Garmin](garmin-watch/) : l'écran Veloq sur une montre, le plan qu'elle garde et suivre une séance.
- [Widgets et raccourcis](widgets-and-shortcuts/) : widgets d'écran d'accueil et accès en un geste.
- [Notifications](notifications/) : ce que Veloq publie, et ce qu'il lui faut pour le faire.

## Le détail

Pour quand tu veux voir comment ça marche.

- [GPS et pause automatique](advanced/gps-and-auto-pause/)
- [Reprendre un enregistrement](advanced/resuming-a-recording/)
- [Repos et disques](advanced/rest-and-plates/)
- [Notifications et ce qu'elles envoient](advanced/notification-payloads/)
- [Limites](advanced/limits/)
