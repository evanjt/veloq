---
title: "Nagrywanie"
description: "Jak Veloq nagrywa aktywność na telefonie, co robi, gdy coś pójdzie nie tak, i co wysyła poza aplikację."
sidebar:
  order: 5
translatedFrom: 74b1aedfb60290e0c9c7bf82c7c27cc8acddb169
claims:
  - says: Recording writes an activity to the phone first, and only intervals.icu is an upload target.
    proof: modules/veloqrs/rust/veloqrs/src/persistence/ride_uploads.rs#INTERVALS
---

Veloq nagrywa aktywności na samym telefonie: ślad GPS na zewnątrz, czujniki w pomieszczeniu, dziennik seria po serii w treningu siłowym. Nic nie wymaga naszego konta, a nagranie idzie tylko tam, gdzie je wyślesz.

## Zacznij tutaj

- [Twoja pierwsza aktywność](your-first-activity/): start, ruch, zatrzymanie, zapis.
- [Czujniki](sensors/): parowanie pasa, miernika mocy albo czujnika kadencji.
- [Zaplanowane treningi i trasy](planned-workouts/): start z kalendarza i podążanie za zapisaną trasą.
- [Treningi siłowe](strength-workouts/): serie, odpoczynek, gryfy i talerze.
- [Zegarek Garmin](garmin-watch/): ekran Veloq na zegarku, plan, który trzyma, i podążanie za treningiem.
- [Widżety i skróty](widgets-and-shortcuts/): widżety ekranu głównego i wejścia jednym stuknięciem.
- [Powiadomienia](notifications/): co Veloq wysyła i czego do tego potrzebuje.

## Szczegóły

Na wypadek, gdy chcesz poznać mechanikę za tym.

- [GPS i automatyczna pauza](advanced/gps-and-auto-pause/)
- [Wznawianie nagrania](advanced/resuming-a-recording/)
- [Odpoczynek i talerze](advanced/rest-and-plates/)
- [Powiadomienia i co wysyłają](advanced/notification-payloads/)
- [Limity](advanced/limits/)
