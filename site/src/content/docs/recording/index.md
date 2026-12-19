---
title: Recording
description: How Veloq records an activity on the phone, what it does when something goes wrong, and what it sends outside the app.
sidebar:
  order: 5
claims:
  - says: Recording writes a ride to the phone first, and only intervals.icu is an upload target.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#INTERVALS
---

Veloq records rides, runs, walks and the rest on the phone itself: a GPS track outdoors, sensors indoors, a set-by-set log in a strength workout. The page below is for when you want the working behind it.

## The detail

- [GPS and auto-pause](advanced/gps-and-auto-pause/)
- [Resuming a recording](advanced/resuming-a-recording/)
- [Rest and plates](advanced/rest-and-plates/)
- [Notifications and what they send](advanced/notification-payloads/)
- [Limits](advanced/limits/)
