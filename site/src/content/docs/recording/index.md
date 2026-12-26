---
title: Recording
description: How Veloq records an activity on the phone, what it does when something goes wrong, and what it sends outside the app.
sidebar:
  order: 5
claims:
  - says: Recording writes an activity to the phone first, and only intervals.icu is an upload target.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#INTERVALS
---

Veloq records activities on the phone itself: a GPS track outdoors, sensors indoors, a set-by-set log in a strength workout. Nothing needs an account of ours, and a recording goes only where you send it.

## Start here

- [Your first activity](your-first-activity/): starting, moving, stopping, saving.
- [Sensors](sensors/): pairing a strap, a power meter or a cadence sensor.
- [Planned workouts and routes](planned-workouts/): starting from your calendar, and following a saved route.
- [Strength workouts](strength-workouts/): sets, rest, bars and plates.
- [The Garmin watch](garmin-watch/): the Veloq screen on a watch, the plan it holds and following a workout.
- [Widgets and shortcuts](widgets-and-shortcuts/): Home Screen widgets and one-tap ways in.
- [Notifications](notifications/): what Veloq posts, and what it needs to do it.

## The detail

For when you want the working behind it.

- [GPS and auto-pause](advanced/gps-and-auto-pause/)
- [Resuming a recording](advanced/resuming-a-recording/)
- [Rest and plates](advanced/rest-and-plates/)
- [Notifications and what they send](advanced/notification-payloads/)
- [Limits](advanced/limits/)
