---
title: What the link sends
description: What crosses between your phone and a computer, what each helper on the way can see, and what a linked device is allowed to do.
sidebar:
  order: 3
claims:
  - says: Pairing proofs are an HMAC-SHA256 under the invitation's secret over the role and both certificate fingerprints, and each end then holds the other's fingerprint.
    proof: modules/veloqrs/rust/veloq-link/src/pairing.rs#proof
  - says: The relay's rooms hold two peers, take only offer, answer, ice and bye messages, and cap a message and the number a peer may send.
    proof: oauth-proxy/src/link/room.ts#SETUP_TYPES
  - says: A third peer joining a room pushes out the oldest.
    proof: oauth-proxy/src/link/room.ts#MAX_PEERS
  - says: A wake is a push the phone can answer for a few seconds, and the worker allows two quiet wakes a minute, six an hour and one visible wake a day for each link.
    proof: oauth-proxy/src/link/wake.ts#WAKE_LIMITS
  - says: A push waits at most a minute for the phone.
    proof: oauth-proxy/src/link/wake.ts#PUSH_TTL_SECS
  - says: The visible wake on an iPhone carries a fixed text and no device name or data.
    proof: oauth-proxy/src/link/wake.ts
  - says: The page's content security policy lets it talk to itself, the helper server and the map and elevation tile hosts.
    proof: web/connect/index.html
  - says: The country shown beside a connection is looked up on the phone from a table inside the app, so nothing is sent to an outside lookup, and it is approximate.
    proof: modules/veloqrs/rust/veloqrs/src/remote/country.rs
  - says: A connection holds sixteen asks outstanding and answers busy to more.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#MAX_OUTSTANDING
  - says: Reading is always given, and the right to edit, to import and to delete are each a switch on the phone, with deleting starting off.
    proof: src/features/settings/components/PairingAskSheet.tsx
  - says: No method deletes an activity.
    proof: web/connect/methods.json
  - says: The phone writes only when Veloq is in front of the athlete, and a write while the phone is locked answers that the phone is locked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/service.rs
---

Connect has no server that holds your library. The page, the `veloq` command and the Python package each speak to your phone over one encrypted channel between the two devices. This page lists what else is involved and what each can see.

{{diagram linking-a-computer}}

## Setting up the link

The computer shows an invitation, a QR code that lasts {{fact link.pairingSeconds}} seconds. Your phone scans it, and asks you what the device may do before anything is shared.

Both sides then prove they hold the invitation's secret. Each proof is an HMAC-SHA256 under that secret over the sender's role and both certificate fingerprints, so a proof made for one side never passes as the other's. Each end then keeps the other's fingerprint and refuses a certificate that does not match, so a stranger at the relay cannot take the place of either. A typed code is weaker than a QR code, whose secret is 32 random bytes the relay never sees: the code has 60 bits, and the relay is told the room it names, so each guess is made costly by stretching the code with Argon2id before the room and secret are taken from it. A relay that works out a code can still take the place of either end for that pairing.

The secret is spent on its first use, good proof or bad. A link then lasts {{fact link.idleDays}} days after its last connection, and each connection renews it.

## Who sees what

| Helper | It sees | It never sees |
|---|---|---|
| The relay's room, at `{{fact hosts.relay}}` | The offer, the answer, the connection candidates and a goodbye, and the addresses of both ends while the room is open | Any library data. The channel is encrypted between the two devices |
| The wake record | The wake key, the phone's push token, its platform, an expiry and the times of recent wakes | Names, activities, who you are |
| The push service | That a wake was sent, and on an iPhone the fixed text "A linked browser is asking to connect" | A device name or any data |
| The STUN server, `{{fact hosts.stun}}` | One address lookup | Anything else |
| `veloq.fit` | That a static page was fetched. It also supplies the page's code on each visit | Anything sent over the link, unless the host is taken over: it writes the code that reads the library |

The page at `veloq.fit/connect` is built from a release and checked daily. Each deploy writes a signed list of every file's SHA-256, and a daily job reads the live page back and fails on any difference. That finds a changed page. It does not stop one, and it misses a page served to one browser only. To avoid trusting the host at all, run `veloq connect`, which serves the page from your own computer.

The room holds two peers, and a third that joins pushes out the oldest. It takes four kinds of message, caps the size of a message and the number each peer may send, and closes after ten minutes, so it cannot serve as a pipe for anything else.

The page's content security policy lets it reach itself, the helper server and the map and elevation tile hosts, and nothing else.

A phone and a computer on one network can connect without the relay at all, and the connection then reads **{{label connectPage.connection.pathDirect}}**. Across the internet it reads **{{label connectPage.connection.pathInternet}}**. A connection the relay introduced says it was set up by **{{label connectPage.connection.setUpRelay}}**, whichever path it then runs over. The relay passes setup only: **{{label remoteLink.howRelay}}** There is no relay of data, so if the two devices cannot form a direct path, the link does not work.

## Waking the phone

A linked browser keeps its own copy and may ask the phone to send what changed even when Veloq is not open. That is a push, and the worker holds the wake key and the phone's push token for as long as the link lasts. It limits a link to two quiet wakes a minute and six an hour, and one visible wake, a notification you tap, a day. A push waits at most a minute for the phone.

The phone answers for a few seconds, and only reads. Writes need Veloq in front of you, since a change over the link should be one you can see. A write while the phone is locked is refused, and the page says to open Veloq on your phone. While a computer is connected, the phone's screen stays on.

## What a linked device may do

Each link has four rights, set on the phone when it is made and changed under **{{label remoteLink.title}}** afterwards. Reading is always given. Editing, importing and deleting are switches, and deleting starts off.

| Right | Lets it |
|---|---|
| Read | Read the library and export it, and end its own link |
| Edit | Rename, exclude and change settings and sections |
| Import | Bring in activity files |
| Delete | Remove sections, labels and strength workouts |

No method deletes an activity, whatever the rights. The set of methods is the {{fact link.methodCount}} that [the link's API reference](/api/) lists, at protocol {{fact link.protocol}}.

A connection holds sixteen asks at once and answers **busy** to more, and every list is read a page at a time.

The country beside each connection on the phone is looked up from a table inside the app, so no outside service is asked, and it is approximate: it records where an address block was first allocated.
