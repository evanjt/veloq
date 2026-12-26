---
title: At køre dit eget relæ
description: Hvordan du får din telefon og en computer introduceret gennem et relæ, du selv kører, hvad det ændrer, og hvad det lader blive hos Veloqs.
sidebar:
  order: 4
translatedFrom: d2b37f0fb4bffa0309506bf390410a5026465601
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

Veloqs relæ på `{{fact hosts.relay}}` er en hjælper, der introducerer din telefon og en computer for hinanden. Det ser opsætningsbeskederne og begge enders adresser, mens de mødes, og træder så til side, og dit bibliotek går aldrig gennem det. Hvis du hellere ikke vil bruge det til selv det, kan du køre dit eget.

## Hvad et relæ gør

Det sender opsætningsbeskeder mellem to enheder og intet andet. Et relæ bærer ikke bibliotekets data. Hvis de to enheder ikke kan finde en direkte vej, når de er introduceret, mislykkes linket.

## At køre et

På en computer, begge enheder kan nå, kør:

```
veloq relay
```

Det udskriver den adresse, telefonen skal have, sluttende med en skråstreg. `--listen` vælger adresse og port at lytte på, og uden den tager relæet hver netværksadresse på computeren på port 8787.

For at nå relæet over TLS uden et andet program giver du det en certifikatkæde og dens nøgle, begge PEM-filer:

```
veloq relay --cert chain.pem --key key.pem
```

Det serverer så `wss` på den samme port og giver telefonen en `wss://`-adresse at udfylde med et navn, certifikatet er til. At give kun én af de to afvises. Relæet fornyer eller henter ikke certifikater, så genstart det, når du har udskiftet filerne.

På telefonen åbner du **{{label remoteLink.title}}**, så **{{label remoteLink.advancedTitle}}**, og skriver adressen i **{{label remoteLink.relayLabel}}**. Telefonen tjekker den og siger **{{label remoteLink.relayAnswered}}** eller **{{label remoteLink.relayNoAnswer}}** Et tomt felt går tilbage til Veloqs relæ. **{{label remoteLink.stunLabel}}** virker på samme måde for STUN-serveren, som `host:port`.

{{walk settings-linked-devices}}

En invitation bærer telefonens valg af relæ med sig, så de to ender mødes samme sted. En computer, der selv angiver et relæ med `veloq pair --relay`, fortæller det til telefonen på samme måde.

## At servere siden selv

Connect-siden er et sæt statiske filer, og du kan servere dem selv også.

`veloq connect` serverer siden fra din computer og åbner den i en browser. Siden er den, kommandoen blev bygget med. Porten bliver {{fact connect.port}}, medmindre du angiver en anden, fordi en browser gemmer sin parring for hver adresse, og en port, der skiftede, ville starte uparret hver gang. En side serveret fra din egen adresse er sit eget link, adskilt fra det, du lavede på `veloq.fit/connect`. Hvis du ikke vil indlæse en webside fra en vært ved hvert besøg, er denne kopi valget: den ændrer sig kun, når du installerer en ny version af kommandoen.

Hver udgivelse vedhæfter også siden som en zip, så du kan hoste den på din egen server. Udgivelsesworkflowet attesterer hver fil, det vedhæfter, så `gh attestation verify <file> --repo <owner>/<repo>` tjekker en download mod den. En kopi bygget med `cargo install` fra crate-registret er ikke attesteret.

## Hvad der bliver hos Veloqs hjælperserver

To ting flytter ikke til dit relæ.

- **Opvågninger.** Et relæ, du selv kører, introducerer enheder og har ingen vej for en opvågning. Telefonen registrerer kun sin opvågning hos Veloqs hjælperserver, som kun svarer på opvågningsforespørgsler fra de oprindelser, den lister. Veloqs hjælperserver svarer på opvågninger for sin egen side og for `veloq connect` på dens standardport, på `127.0.0.1` eller `localhost`. En side på enhver anden oprindelse, også den kopi på en port, du selv valgte, kan ikke vække en lukket Veloq og læser kun, mens appen er åben på telefonen. [Hvad linket sender](../what-the-link-sends/) siger, hvordan opvågninger virker.
- **En side over https.** En side, der er indlæst over en sikker adresse, kan kun åbne sikre sockets, så giv sådan en side et relæ på en `wss`-adresse, ved at køre `veloq relay` med `--cert` og `--key` eller med en TLS-proxy foran.

Et relæ, du kører, er kun så privat som den maskine, det kører på, og det kan læse opsætningsbeskederne, som nævner begge enders adresser. Det kan ikke læse biblioteket, fordi kanalen er krypteret mellem de to enheder.
