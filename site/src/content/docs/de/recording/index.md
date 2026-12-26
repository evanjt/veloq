---
title: Aufzeichnen
description: Wie Veloq eine Aktivität auf dem Telefon aufzeichnet, was es tut, wenn etwas schiefgeht, und was es außerhalb der App sendet.
sidebar:
  order: 5
translatedFrom: 74b1aedfb60290e0c9c7bf82c7c27cc8acddb169
claims:
  - says: Recording writes an activity to the phone first, and only intervals.icu is an upload target.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#INTERVALS
---

Veloq zeichnet Aktivitäten auf dem Telefon selbst auf: eine GPS-Strecke im Freien, Sensoren in der Halle, ein Satz-für-Satz-Protokoll bei einer Krafteinheit. Dafür braucht es kein Konto bei uns, und eine Aufzeichnung geht nur dorthin, wohin du sie schickst.

## Hier anfangen

- [Deine erste Aktivität](your-first-activity/): starten, sich bewegen, beenden, speichern.
- [Sensoren](sensors/): einen Brustgurt, einen Leistungsmesser oder einen Trittfrequenzsensor koppeln.
- [Geplantes Training und Routen](planned-workouts/): aus deinem Kalender starten und einer gespeicherten Route folgen.
- [Krafteinheiten](strength-workouts/): Sätze, Pausen, Stangen und Scheiben.
- [Die Garmin-Uhr](garmin-watch/): der Veloq-Bildschirm auf einer Uhr, der Plan, den sie hält, und einem Training folgen.
- [Widgets und Kurzbefehle](widgets-and-shortcuts/): Widgets für den Home-Bildschirm und Einstiege mit einem Tipp.
- [Benachrichtigungen](notifications/): was Veloq sendet und was es dafür braucht.

## Die Einzelheiten

Für den Fall, dass du wissen willst, wie es dahinter funktioniert.

- [GPS und Auto-Pause](advanced/gps-and-auto-pause/)
- [Eine Aufzeichnung fortsetzen](advanced/resuming-a-recording/)
- [Pausen und Scheiben](advanced/rest-and-plates/)
- [Benachrichtigungen und was sie senden](advanced/notification-payloads/)
- [Grenzen](advanced/limits/)
