---
title: Link-API'et
description: Hvordan telefonens metoder navngives og tillades, protokolversionerne, grænserne for én forbindelse, de fejl et kald kan returnere, og hvad linket ikke tilbyder.
sidebar:
  order: 5
translatedFrom: 29dd3e1fa09587a6532617d669453de0e9e3a1fb
claims:
  - says: Every method has a name, a right it needs, whether it writes, and a description, and the table is generated from the engine's.
    proof: web/connect/methods.json
  - says: The generated schema files are produced from the engine's table of methods.
    proof: scripts/generate-link-schema.mjs
  - says: The phone and a client each name a range of protocol versions in link.hello and speak the highest both hold.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs
  - says: Replies are binary frames from protocol version 3.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#FRAMED_FROM
  - says: A frame carries up to 16 KiB behind a 10-byte header, and a reply over a size is gzipped first.
    proof: modules/veloqrs/rust/veloq-link/src/frames.rs
  - says: A connection holds sixteen asks outstanding and answers busy to the next.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#MAX_OUTSTANDING
  - says: An export is read at most 1 MiB at a time.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#EXPORT_READ_BYTES
  - says: A list answers at most 100 rows a page.
    proof: modules/veloqrs/rust/veloqrs/src/remote/protocol/params.rs#MAX_PAGE
  - says: A request on a device that holds no link is refused as not linked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/scope.rs
  - says: A call for a right the device was not given is refused as not permitted, naming the missing right.
    proof: modules/veloqrs/rust/veloqrs/src/remote/tests/scope.rs
  - says: A write while the phone is locked answers phone locked.
    proof: modules/veloqrs/rust/veloqrs/src/remote/service.rs#PHONE_LOCKED
  - says: A device always holds the read right, and the athlete adds edit, import and delete.
    proof: modules/veloqrs/rust/veloqrs/src/remote/scope.rs
  - says: A pairing with no common protocol version is answered version.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#VERSION
  - says: A method the phone does not have is answered unknown method.
    proof: modules/veloqrs/rust/veloqrs/src/remote/pairing.rs
  - says: A request with an id a frame cannot carry is refused as bad id.
    proof: modules/veloqrs/rust/veloq-link/src/request.rs#BAD_ID
---

Alt, hvad Connect-siden, kommandoen `veloq` og Python-pakken gør, er et kald til en navngiven metode på telefonen. Denne side er det, en scriptforfatter har brug for at vide om de kald. Det er ikke en webgrænseflade: telefonen tilbyder ingen adresse at sende en forespørgsel til.

## Ingen webadresse

Der er ingen HTTP- eller REST-grænseflade og ingen server på din computer, der rummer dine data. Et script når telefonen gennem [kommandoen `veloq`](../the-veloq-command/), [Python-pakken](../scripts-in-python-and-a-shell/) eller Rust-klienten, som hver holder det krypterede link, der er beskrevet under [hvad linket sender](../../../connect/advanced/what-the-link-sends/).

## Metoder

En metode har et navn som `feed.page`, den ret den kræver, om den skriver, og en beskrivelse. `veloq methods` lister hver metode på en telefon med dens ret, og `veloq get METHOD '{"limit":5}'` og `veloq call` kører én med dens parametre som JSON.

Motoren ejer tabellen. Metodelisten, TypeScript-typerne og JSON-skemaet er genereret ud fra den, så en metode, der tilføjes i motoren, dukker op i alle tre.

Hvert kald kræver en af fire rettigheder, som atleten giver ved parringen:

| Ret | Lader en enhed |
|---|---|
| read | Foretage hver læsning og eksportere biblioteket. En enhed har den altid |
| edit | Omdøbe, udelukke, ændre indstillinger og redigere strækninger |
| import | Bringe aktivitetsfiler ind |
| delete | Fjerne en strækning, et styrkepas eller en etiket fra hver aktivitet |

Ingen metode sletter en aktivitet.

## Protokolversioner

Telefonen og en klient angiver hver den nyeste og ældste version, de taler, i `link.hello`, som sendes først, og taler på den højeste, begge har. Den nuværende version er {{fact link.protocol}}, og den ældste, telefonen stadig svarer på, er {{fact link.oldestProtocol}}. En klient, der er ældre end telefonens ældste, eller en telefon, der er ældre end klientens, får besked om at opdatere.

Fra version 3 er et svar et sæt binære rammer: hver bærer op til 16 KiB bag en header på 10 byte, og et langt svar gzippes, før det skæres op.

## Grænser

- En forbindelse rummer {{fact link.asksOutstanding}} udestående forespørgsler. Den næste besvares med `busy` og køres ikke.
- En liste svarer med højst {{fact link.pageRows}} rækker pr. side. Bed om næste side for at læse videre.
- En eksport læses højst 1 MiB ad gangen.

## Fejl

| Svaret | Betyder |
|---|---|
| `not linked` | Telefonen har intet link til denne enhed, eller linket blev afsluttet |
| `not permitted: this device has no X scope` | Kaldet kræver en ret, enheden ikke fik |
| `phone locked` | En skrivning, mens Veloq ikke er foran dig på telefonen |
| `unknown method: NAME` | Telefonen har ingen metode med det navn |
| `busy` | {{fact link.asksOutstanding}} forespørgsler var allerede udestående |
| `bad id` | Forespørgslens id er et, en ramme ikke kan bære |
| `version` | De to ender deler ingen protokolversion |
