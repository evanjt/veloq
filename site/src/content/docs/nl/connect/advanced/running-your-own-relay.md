---
title: "Je eigen relay draaien"
description: "Hoe je je telefoon en een computer aan elkaar voorstelt via een relay die je zelf draait, wat dat verandert en wat er bij Veloq blijft."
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

De relay van Veloq op `{{fact hosts.relay}}` is een helper die je telefoon en een computer aan elkaar voorstelt. Hij ziet de setupberichten en de adressen van beide kanten terwijl ze elkaar vinden, en stapt dan opzij. Je bibliotheek loopt er nooit doorheen. Wil je hem zelfs daarvoor liever niet gebruiken, dan kun je je eigen relay draaien.

## Wat een relay doet

Hij geeft setupberichten door tussen twee apparaten, en verder niets. Een relay draagt geen bibliotheekgegevens. Kunnen de twee apparaten na de kennismaking geen directe route vinden, dan mislukt de koppeling.

## Er een draaien

Draai op een computer die beide apparaten kunnen bereiken:

```
veloq relay
```

Hij toont het adres dat je de telefoon geeft, eindigend op een schuine streep. Met `--listen` kies je het adres en de poort om op te luisteren. Zonder die optie luistert de relay op elk netwerkadres van de computer, op poort 8787.

Wil je de relay via TLS bereiken zonder tweede programma, geef hem dan een certificaatketen en de sleutel ervan, beide PEM-bestanden:

```
veloq relay --cert chain.pem --key key.pem
```

Hij serveert dan `wss` op dezelfde poort en geeft de telefoon een `wss://`-adres om in te vullen, met een naam waar het certificaat voor is. Het ene zonder het andere opgeven wordt geweigerd. De relay vernieuwt of haalt geen certificaten op, dus herstart hem nadat je de bestanden hebt vervangen.

Open op de telefoon **{{label remoteLink.title}}**, dan **{{label remoteLink.advancedTitle}}**, en vul het adres in bij **{{label remoteLink.relayLabel}}**. De telefoon controleert het en meldt **{{label remoteLink.relayAnswered}}** of **{{label remoteLink.relayNoAnswer}}** Een leeg veld gaat terug naar de relay van Veloq. **{{label remoteLink.stunLabel}}** werkt hetzelfde voor de STUN-server, als `host:port`.

{{walk settings-linked-devices}}

Een uitnodiging neemt de relaykeuze van de telefoon mee, zodat beide kanten op dezelfde plek afspreken. Een computer die zelf een relay noemt, met `veloq pair --relay`, vertelt het de telefoon op dezelfde manier.

## De pagina zelf serveren

De Connect-pagina is een set statische bestanden, en die kun je ook zelf serveren.

`veloq connect` serveert de pagina vanaf je computer en opent hem in een browser. De pagina is die waarmee het commando is gebouwd. De poort blijft {{fact connect.port}} tenzij je een andere opgeeft, want een browser bewaart zijn koppeling per adres, en een poort die wisselt zou elke keer ongekoppeld beginnen. Een pagina die vanaf je eigen adres wordt geserveerd is een eigen koppeling, los van die je op `veloq.fit/connect` hebt gemaakt. Wil je niet bij elk bezoek een webpagina van een host laden, kies dan deze kopie: hij verandert alleen als je een nieuwe versie van het commando installeert.

Elke release voegt de pagina ook als zip bij, zodat je hem op je eigen server kunt hosten. De releaseworkflow attesteert elk bestand dat hij bijvoegt, dus `gh attestation verify <file> --repo <owner>/<repo>` controleert een download ertegen. Een kopie die met `cargo install` uit het cratesregister is gebouwd is niet geattesteerd.

## Wat bij de helperserver van Veloq blijft

Twee dingen verhuizen niet naar je relay.

- **Wekken.** Een eigen relay stelt apparaten aan elkaar voor en heeft geen route voor een wekbericht. De telefoon registreert zijn wekbericht alleen bij de helperserver van Veloq, en die beantwoordt wekverzoeken alleen voor de origins die hij vermeldt. De helperserver van Veloq beantwoordt wekberichten voor zijn eigen pagina en voor `veloq connect` op zijn standaardpoort, op `127.0.0.1` of `localhost`. Een pagina op een andere origin, ook die kopie op een poort die je zelf koos, kan een gesloten Veloq niet wekken en leest alleen terwijl de app op de telefoon open is. [Wat de koppeling verstuurt](../what-the-link-sends/) legt uit hoe wekken werkt.
- **Een pagina via https.** Een pagina die via een beveiligd adres is geladen kan alleen beveiligde sockets openen. Geef zo'n pagina dus een relay op een `wss`-adres, door `veloq relay` met `--cert` en `--key` te draaien, of met een TLS-proxy ervoor.

Een relay die je zelf draait is maar zo privé als de machine waarop hij draait, en hij kan de setupberichten lezen, die de adressen van beide kanten noemen. De bibliotheek kan hij niet lezen, want het kanaal is tussen de twee apparaten versleuteld.
