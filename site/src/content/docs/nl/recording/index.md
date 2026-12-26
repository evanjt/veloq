---
title: Opnemen
description: Hoe Veloq een activiteit op de telefoon opneemt, wat het doet als er iets misgaat en wat het buiten de app verstuurt.
sidebar:
  order: 5
translatedFrom: 74b1aedfb60290e0c9c7bf82c7c27cc8acddb169
claims:
  - says: Recording writes an activity to the phone first, and only intervals.icu is an upload target.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#INTERVALS
---

Veloq neemt activiteiten op de telefoon zelf op: een gps-track buiten, sensoren binnen, een set-voor-setlog bij een krachttraining. Er is geen account van ons voor nodig, en een opname gaat alleen waarheen jij hem stuurt.

## Hier beginnen

- [Je eerste activiteit](your-first-activity/): starten, bewegen, stoppen, opslaan.
- [Sensoren](sensors/): een borstband, een vermogensmeter of een cadanssensor koppelen.
- [Geplande trainingen en routes](planned-workouts/): starten vanuit je kalender en een opgeslagen route volgen.
- [Krachttrainingen](strength-workouts/): sets, rust, stangen en schijven.
- [Het Garmin-horloge](garmin-watch/): het Veloq-scherm op een horloge, het plan dat het bewaart en een training volgen.
- [Widgets en snelkoppelingen](widgets-and-shortcuts/): widgets op het beginscherm en ingangen met één tik.
- [Meldingen](notifications/): wat Veloq plaatst en wat het daarvoor nodig heeft.

## De details

Voor als je de werking erachter wilt.

- [Gps en auto-pauze](advanced/gps-and-auto-pause/)
- [Een opname hervatten](advanced/resuming-a-recording/)
- [Rust en schijven](advanced/rest-and-plates/)
- [Meldingen en wat ze versturen](advanced/notification-payloads/)
- [Grenzen](advanced/limits/)
