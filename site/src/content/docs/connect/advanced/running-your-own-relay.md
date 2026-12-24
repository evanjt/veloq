---
title: Running your own relay
description: How to introduce your phone and a computer through a relay you run, what that changes, and what it leaves with Veloq's.
sidebar:
  order: 4
claims:
  - says: A relay introduces the two devices and carries no library data.
    proof: src/i18n/locales/en-GB.json#relayHint
  - says: veloq relay listens on every network address of the computer, on a port set by its listen flag.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs#RELAY_LISTEN
  - says: A relay address is a ws or wss address with a host and a path ending in a slash.
    proof: modules/veloqrs/rust/veloq-link/src/endpoints.rs
  - says: An invitation carries the relay choice to the phone so both ends meet at the same place.
    proof: modules/veloqrs/rust/veloq-link/src/endpoints.rs
  - says: veloq relay serves wss when given a PEM certificate chain and key, and refuses one without the other.
    proof: modules/veloqrs/rust/veloq-cli/src/args.rs#RelayCli
  - says: The phone's Relay address and STUN server fields are under Advanced on the Linked devices screen, and a blank field returns to Veloq's.
    proof: src/i18n/locales/en-GB.json#relayHint
  - says: The phone checks a relay address it is given and says whether it answered.
    proof: src/i18n/locales/en-GB.json#relayAnswered
  - says: veloq connect serves the Connect page from the computer itself, on a port that stays the same between runs, and the browser keeps its pairing per address.
    proof: modules/veloqrs/rust/veloq-cli/src/serve.rs#DEFAULT_PORT
  - says: The command's relay has no wake route, and the phone registers wakes only with Veloq's own helper server.
    proof: modules/veloqrs/rust/veloq-link/src/relay.rs
  - says: Veloq's helper server answers wake requests only for the origins it lists.
    proof: oauth-proxy/src/link/wake.ts#WAKE_ORIGINS
  - says: Each release attaches a zip of the Connect page to host elsewhere.
    proof: .github/workflows/release.yml
---

Veloq's relay at `{{fact hosts.relay}}` is a helper that introduces your phone and a computer to each other. It sees the setup messages and the addresses of both ends while they meet, then steps aside, and your library never passes through it. If you would rather not use it for even that, you can run your own.

## What a relay does

It passes setup messages between two devices, and nothing else. A relay does not carry library data. If the two devices cannot find a direct path once introduced, the link fails.

## Running one

On a computer both devices can reach, run:

```
veloq relay
```

It prints the address to give the phone, ending in a slash. `--listen` chooses the address and port to listen on, and without it the relay takes every network address of the computer on port 8787.

To reach the relay over TLS without a second program, give it a certificate chain and its key, both PEM files:

```
veloq relay --cert chain.pem --key key.pem
```

It then serves `wss` on the same port, and gives the phone a `wss://` address to fill in with a name the certificate is for. Giving one of the two without the other is refused. The relay does not renew or fetch certificates, so restart it after replacing the files.

On the phone, open **{{label remoteLink.title}}**, then **{{label remoteLink.advancedTitle}}**, and enter the address in **{{label remoteLink.relayLabel}}**. The phone checks it and says **{{label remoteLink.relayAnswered}}** or **{{label remoteLink.relayNoAnswer}}** A blank field goes back to Veloq's relay. **{{label remoteLink.stunLabel}}** works the same way for the STUN server, as `host:port`.

{{walk settings-linked-devices}}

An invitation carries the phone's choice of relay with it, so the two ends meet at the same place. A computer that names a relay for itself, with `veloq pair --relay`, tells the phone the same way.

## Serving the page yourself

The Connect page is a set of static files, and you can serve them yourself too.

`veloq connect` serves the page from your computer and opens it in a browser. The page is the one the command was built with. The port stays at {{fact connect.port}} unless you give another, because a browser keeps its pairing for each address and a port that changed would start unpaired each time. A page served from your own address is its own link, apart from the one you made at `veloq.fit/connect`. If you do not want to load a web page from a host each visit, this copy is the choice: it changes only when you install a new version of the command.

Each release also attaches the page as a zip, so you can host it on a server of your own. The release workflow attests every file it attaches, so `gh attestation verify <file> --repo <owner>/<repo>` checks a download against it. A copy built with `cargo install` from the crate registry is not attested.

## What stays with Veloq's helper server

Two things do not move to your relay.

- **Wakes.** A relay of your own introduces devices, and has no route for a wake. The phone registers its wake only with Veloq's helper server, which answers wake requests only for the origins it lists. Veloq's helper server answers wakes for its own page and for `veloq connect` on its default port, at `127.0.0.1` or `localhost`. A page on any other origin, including that copy on a port you chose, cannot wake a closed Veloq, and reads only while the app is open on the phone. [What the link sends](../what-the-link-sends/) says how wakes work.
- **A page over https.** A page loaded over a secure address can only open secure sockets, so give such a page a relay at a `wss` address, by running `veloq relay` with `--cert` and `--key`, or with a TLS proxy in front of it.

A relay you run is only as private as the machine it runs on, and it can read the setup messages, which name both ends' addresses. It cannot read the library, because the channel is encrypted between the two devices.
