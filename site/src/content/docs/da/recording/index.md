---
title: Optagelse
description: Hvordan Veloq optager en aktivitet på telefonen, hvad den gør, når noget går galt, og hvad den sender uden for appen.
sidebar:
  order: 5
translatedFrom: 74b1aedfb60290e0c9c7bf82c7c27cc8acddb169
claims:
  - says: Recording writes an activity to the phone first, and only intervals.icu is an upload target.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#INTERVALS
---

Veloq optager aktiviteter på selve telefonen: et GPS-spor udendørs, sensorer indendørs og en sæt-for-sæt-log i en styrketræning. Intet kræver en konto hos os, og en optagelse går kun derhen, hvor du sender den.

## Start her

- [Din første aktivitet](your-first-activity/): start, bevægelse, stop og gem.
- [Sensorer](sensors/): at parre en pulsbælte, en effektmåler eller en kadencesensor.
- [Planlagte træninger og ruter](planned-workouts/): at starte fra din kalender og følge en gemt rute.
- [Styrketræning](strength-workouts/): sæt, hvile, stænger og skiver.
- [Garmin-uret](garmin-watch/): Veloq-skærmen på et ur, den plan, det rummer, og at følge en træning.
- [Widgets og genveje](widgets-and-shortcuts/): widgets på startskærmen og genveje med ét tryk.
- [Notifikationer](notifications/): hvad Veloq sender, og hvad den skal bruge for at gøre det.

## Detaljerne

Til når du vil se, hvordan det virker bag kulisserne.

- [GPS og autopause](advanced/gps-and-auto-pause/)
- [At genoptage en optagelse](advanced/resuming-a-recording/)
- [Hvile og skiver](advanced/rest-and-plates/)
- [Notifikationer og hvad de sender](advanced/notification-payloads/)
- [Grænser](advanced/limits/)
