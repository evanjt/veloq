---
title: When the link does not form
description: What each message on the page means, and what to do about it.
sidebar:
  order: 5
claims:
  - says: Writes need Veloq in front on the phone, and a write while it is locked answers that the phone is locked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/service.rs#PHONE_LOCKED
  - says: A wake lets the phone answer reads for a short window while Veloq is not open.
    proof: src/features/settings/lib/deviceLink/remoteLink.ts#WAKE_WINDOW_MS
  - says: There is no relay of data, so if the two devices cannot form a direct path the link does not work.
    proof: modules/veloqrs/rust/veloq-link/src/lib.rs
  - says: A link code lasts two minutes and can be used once.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#PAIRING_TTL_SECS
  - says: A link lapses after thirty days without a connection.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#LINK_TTL_SECS
  - says: A page and a phone that do not speak the same version of the link say which one to update.
    proof: web/connect/link.ts
  - says: Clearing the browser's data makes the page forget its link.
    proof: web/connect/session.ts
---

Most of what goes wrong with Connect is one of three things: the phone is not open, the code is stale, or the two devices cannot find each other. The messages below are the words on the page and the phone.

{{walk connect-read-errors}}

## The page and the phone

| You see | It means | What to do |
|---|---|---|
| **Open Veloq on your phone and keep it unlocked** | The phone is not answering. | Open Veloq and leave it in front. The page connects on its own. |
| **Open Veloq on your phone to change this** | Reads can come from the copy or a short wake, but a change needs the app in front. | Open Veloq on the phone and do it again. |
| **Needs your phone** | That page is not in the copy on this computer. | Open Veloq on the phone. |
| **Not a valid link code, or it has expired**, on the phone | The code is over {{fact link.pairingSeconds}} seconds old, or was used. | Take a new code from the page and scan again. |
| **Update Veloq on your phone** | The phone is older than the page speaks. | Update Veloq, then reload the page. |
| **Reload this page** | The phone is newer than the page. | Reload. If it stays, the newer page is not online yet. |
| **This browser cannot link to the phone** | The browser cannot make the connection or keep its key. | Use a current Chrome, Edge or Firefox. |
| **This browser forgot its link** | Its stored data was cleared. | Scan again. |

{{walk connect-phone-behind}}

## Linked, but the page is waiting

A link needs the phone to be open for most things. Reading from the copy works without it, and a push can wake the phone for a few seconds to bring what changed. Writes, imports and exports always need Veloq open and in front.

On an iPhone a wake that is not delivered shows a notification to tap instead.

After you disconnect on the phone, or when the phone has been out of reach for a while, the page offers **Notify phone**. It asks the helper to show a notification on the phone, which you tap to open Veloq. The page says when the request was sent. The helper allows one such notification a day for each link, so a second press the same day is refused and the page says so.

## The two devices cannot find each other

Veloq uses no server to carry your data. The devices meet through a helper that introduces them, then talk directly. If no direct path forms, the link does not work, and there is no fallback relay.

- Put both on the same Wi-Fi first. The page's own advice when it cannot reach the phone is the same.
- Under **{{label remoteLink.title}}**, **{{label remoteLink.advancedTitle}}**, check that **{{label remoteLink.directTitle}}** is on. It is by default. The phone shows every address it answers on there, each with its own **{{label remoteLink.directAddressCopy}}**.
- Over a VPN the phone has more than one address, and the computer can reach only some of them. When the page says the phone did not answer, it offers a box for an address: type one the phone shows, and the page dials it at once. The `veloq` command takes the same address with `--phone ADDR:PORT`.
- A work or guest network that isolates devices from each other blocks a direct path.
- Reaching a home computer from a phone on mobile data has not been measured, so Veloq does not promise it.

## A link that has gone

A link lapses after {{fact link.idleDays}} days without a connection. The page then needs a new scan. You can also remove a browser on the phone under **{{label remoteLink.title}}**, and the page will ask to be linked again.

[Linking a computer](../linking-a-computer/) has the steps.
