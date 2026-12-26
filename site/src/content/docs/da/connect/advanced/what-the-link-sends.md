---
title: Hvad linket sender
description: Hvad der krydser mellem din telefon og en computer, hvad hver hjælper på vejen kan se, og hvad en koblet enhed må gøre.
sidebar:
  order: 3
translatedFrom: 7e0fb78b2964c69974f6a7bcf57173cd8b5d26b0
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

Connect har ingen server, der rummer dit bibliotek. Siden, kommandoen `veloq` og Python-pakken taler hver til din telefon over én krypteret kanal mellem de to enheder. Denne side lister, hvad der ellers er involveret, og hvad hver kan se.

{{diagram linking-a-computer}}

## At sætte linket op

Computeren viser en invitation, en QR-kode, der varer {{fact link.pairingSeconds}} sekunder. Din telefon scanner den og spørger dig, hvad enheden må, før noget deles.

Begge sider beviser så, at de har invitationens hemmelighed. Hvert bevis er en HMAC-SHA256 under den hemmelighed over afsenderens rolle og begge certifikaters fingeraftryk, så et bevis lavet til den ene side aldrig går igennem som den andens. Hver ende beholder så den andens fingeraftryk og afviser et certifikat, der ikke passer, så en fremmed ved relæet ikke kan indtage nogen af enderne. En indtastet kode er svagere end en QR-kode, hvis hemmelighed er 32 tilfældige bytes, relæet aldrig ser: koden har 60 bit, og relæet får at vide, hvilket rum den nævner, så hvert gæt gøres dyrt ved at strække koden med Argon2id, før rum og hemmelighed tages fra den. Et relæ, der regner en kode ud, kan stadig indtage hver af enderne for den parring.

Hemmeligheden bruges op ved første brug, godt eller dårligt bevis. Et link varer så {{fact link.idleDays}} dage efter sin sidste forbindelse, og hver forbindelse fornyer det.

## Hvem ser hvad

| Hjælper | Den ser | Den ser aldrig |
|---|---|---|
| Relæets rum, på `{{fact hosts.relay}}` | Tilbuddet, svaret, forbindelseskandidaterne og et farvel samt begge enders adresser, mens rummet er åbent | Nogen bibliotekdata. Kanalen er krypteret mellem de to enheder |
| Opvågningsposten | Opvågningsnøglen, telefonens push-token, dens platform, en udløbstid og tidspunkterne for de seneste opvågninger | Navne, aktiviteter, hvem du er |
| Push-tjenesten | At en opvågning blev sendt, og på en iPhone den faste tekst "A linked browser is asking to connect" | Et enhedsnavn eller nogen data |
| STUN-serveren, `{{fact hosts.stun}}` | Ét adresseopslag | Andet |
| `veloq.fit` | At en statisk side blev hentet. Den leverer også sidens kode ved hvert besøg | Noget, der sendes over linket, medmindre værten bliver overtaget: den skriver den kode, der læser biblioteket |

Siden på `veloq.fit/connect` bygges fra en udgivelse og tjekkes dagligt. Hver udrulning skriver en signeret liste over hver fils SHA-256, og et dagligt job læser den levende side tilbage og fejler ved enhver forskel. Det finder en ændret side. Det stopper ikke en, og det overser en side, der kun serveres til én browser. For slet ikke at stole på værten kan du køre `veloq connect`, som serverer siden fra din egen computer.

Rummet rummer to parter, og en tredje, der kommer med, skubber den ældste ud. Det tager fire slags beskeder, begrænser en beskeds størrelse og antallet, hver part må sende, og lukker efter ti minutter, så det ikke kan bruges som et rør til noget andet.

Sidens indholdssikkerhedspolitik lader den nå sig selv, hjælperserveren og værterne for kort- og højdefliser og intet andet.

En telefon og en computer på ét netværk kan forbinde helt uden relæet, og forbindelsen står så som **{{label connectPage.connection.pathDirect}}**. Over internettet står den som **{{label connectPage.connection.pathInternet}}**. En forbindelse, relæet introducerede, siger, at den blev sat op af **{{label connectPage.connection.setUpRelay}}**, uanset hvilken vej den så kører over. Relæet sender kun opsætning: **{{label remoteLink.howRelay}}** Der er intet relæ af data, så hvis de to enheder ikke kan danne en direkte vej, virker linket ikke.

## At vække telefonen

En koblet browser beholder sin egen kopi og kan bede telefonen sende, hvad der er ændret, også når Veloq ikke er åben. Det er et push, og arbejderen holder opvågningsnøglen og telefonens push-token, så længe linket varer. Den begrænser et link til to stille opvågninger i minuttet og seks i timen og én synlig opvågning, en notifikation, du trykker på, om dagen. Et push venter højst et minut på telefonen.

Telefonen svarer i nogle få sekunder og læser kun. Skrivninger kræver, at Veloq er foran dig, da en ændring over linket skal være en, du kan se. En skrivning, mens telefonen er låst, afvises, og siden siger, at du skal åbne Veloq på din telefon. Mens en computer er forbundet, forbliver telefonens skærm tændt.

## Hvad en koblet enhed må

Hvert link har fire rettigheder, sat på telefonen, når det laves, og ændret under **{{label remoteLink.title}}** bagefter. Læsning gives altid. Redigering, import og sletning er kontakter, og sletning starter slået fra.

| Ret | Lader den |
|---|---|
| Læs | Læse biblioteket og eksportere det og afslutte sit eget link |
| Redigér | Omdøbe, udelukke og ændre indstillinger og strækninger |
| Importér | Bringe aktivitetsfiler ind |
| Slet | Fjerne strækninger, etiketter og styrkepas |

Ingen metode sletter en aktivitet, uanset rettighederne. Sættet af metoder er de {{fact link.methodCount}}, som [linkets API-reference](/api/) lister, ved protokol {{fact link.protocol}}.

En forbindelse rummer seksten forespørgsler ad gangen og svarer **busy** på flere, og hver liste læses en side ad gangen.

Landet ved siden af hver forbindelse på telefonen slås op i en tabel inde i appen, så ingen ekstern tjeneste spørges, og det er omtrentligt: det registrerer, hvor en adresseblok først blev tildelt.
