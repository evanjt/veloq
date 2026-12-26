---
title: "Wat de koppeling verstuurt"
description: "Wat er tussen je telefoon en een computer gaat, wat elke helper onderweg kan zien en wat een gekoppeld apparaat mag doen."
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

Connect heeft geen server die je bibliotheek bewaart. De pagina, het `veloq`-commando en het Python-pakket praten elk met je telefoon over één versleuteld kanaal tussen de twee apparaten. Deze pagina noemt wat er verder bij betrokken is en wat elk kan zien.

{{diagram linking-a-computer}}

## De koppeling opzetten

De computer toont een uitnodiging, een QR-code die {{fact link.pairingSeconds}} seconden geldig is. Je telefoon scant hem en vraagt wat het apparaat mag doen voordat er iets wordt gedeeld.

Beide kanten bewijzen dan dat ze het geheim van de uitnodiging hebben. Elk bewijs is een HMAC-SHA256 onder dat geheim over de rol van de afzender en beide certificaatvingerafdrukken, dus een bewijs dat voor de ene kant is gemaakt gaat nooit door voor dat van de andere. Elke kant bewaart dan de vingerafdruk van de ander en weigert een certificaat dat niet overeenkomt, zodat een vreemde bij de relay de plaats van geen van beiden kan innemen. Een getypte code is zwakker dan een QR-code, waarvan het geheim uit 32 willekeurige bytes bestaat die de relay nooit ziet: de code heeft 60 bits, en de relay hoort welke kamer hij noemt, dus elke gok wordt duur gemaakt doordat de code met Argon2id wordt uitgerekt voordat kamer en geheim eruit worden gehaald. Een relay die een code uitrekent kan voor die koppeling nog steeds de plaats van een van beide kanten innemen.

Het geheim is op bij het eerste gebruik, goed bewijs of slecht. Een koppeling duurt daarna {{fact link.idleDays}} dagen na de laatste verbinding, en elke verbinding verlengt hem.

## Wie ziet wat

| Helper | Wat hij ziet | Wat hij nooit ziet |
|---|---|---|
| De kamer van de relay, op `{{fact hosts.relay}}` | Het aanbod, het antwoord, de verbindingskandidaten en een afscheid, en de adressen van beide kanten zolang de kamer open is | Bibliotheekgegevens. Het kanaal is tussen de twee apparaten versleuteld |
| Het wekrecord | De weksleutel, het pushtoken van de telefoon, het platform, een vervaltijd en de tijden van recente wekberichten | Namen, activiteiten, wie je bent |
| De pushdienst | Dat er een wekbericht is verstuurd, en op een iPhone de vaste tekst "A linked browser is asking to connect" | Een apparaatnaam of enige gegevens |
| De STUN-server, `{{fact hosts.stun}}` | Eén adresopvraging | Verder niets |
| `veloq.fit` | Dat er een statische pagina is opgehaald. Hij levert ook bij elk bezoek de code van de pagina | Alles wat over de koppeling wordt verstuurd, tenzij de host wordt overgenomen: hij schrijft de code die de bibliotheek leest |

De pagina op `veloq.fit/connect` wordt uit een release gebouwd en dagelijks gecontroleerd. Elke uitrol schrijft een ondertekende lijst met de SHA-256 van elk bestand, en een dagelijkse taak leest de live pagina terug en faalt bij elk verschil. Dat vindt een gewijzigde pagina. Het voorkomt er geen, en mist een pagina die aan één browser alleen wordt geserveerd. Wil je de host helemaal niet vertrouwen, draai dan `veloq connect`, dat de pagina vanaf je eigen computer serveert.

De kamer heeft twee peers, en een derde die binnenkomt duwt de oudste eruit. Hij neemt vier soorten bericht aan, begrenst de grootte van een bericht en het aantal dat elke peer mag sturen, en sluit na tien minuten, zodat hij niet als pijp voor iets anders kan dienen.

Het content security policy van de pagina laat hem alleen zichzelf, de helperserver en de hosts van kaart- en hoogtetegels bereiken, en niets anders.

Een telefoon en een computer op hetzelfde netwerk kunnen verbinden zonder de relay, en de verbinding meldt dan **{{label connectPage.connection.pathDirect}}**. Over het internet meldt hij **{{label connectPage.connection.pathInternet}}**. Een verbinding die de relay heeft voorgesteld zegt dat hij is opgezet door **{{label connectPage.connection.setUpRelay}}**, welk pad hij daarna ook volgt. De relay geeft alleen de setup door: **{{label remoteLink.howRelay}}** Er is geen relay van gegevens, dus als de twee apparaten geen direct pad kunnen vormen, werkt de koppeling niet.

## De telefoon wekken

Een gekoppelde browser houdt een eigen kopie en kan de telefoon vragen te sturen wat er veranderd is, ook als Veloq niet open is. Dat is een push, en de worker houdt de weksleutel en het pushtoken van de telefoon zolang de koppeling duurt. Hij beperkt een koppeling tot twee stille wekberichten per minuut en zes per uur, en één zichtbaar wekbericht per dag, een melding waarop je tikt. Een push wacht hooguit een minuut op de telefoon.

De telefoon antwoordt een paar seconden, en leest alleen. Schrijven vraagt dat Veloq voor je neus staat, want een wijziging over de koppeling moet er een zijn die je kunt zien. Een schrijfactie terwijl de telefoon vergrendeld is wordt geweigerd, en de pagina zegt dat je Veloq op je telefoon moet openen. Zolang een computer verbonden is, blijft het scherm van de telefoon aan.

## Wat een gekoppeld apparaat mag doen

Elke koppeling heeft vier rechten, ingesteld op de telefoon als hij wordt gemaakt en daarna te wijzigen onder **{{label remoteLink.title}}**. Lezen is altijd gegeven. Bewerken, importeren en verwijderen zijn schakelaars, en verwijderen staat standaard uit.

| Recht | Staat toe |
|---|---|
| Read | De bibliotheek lezen en exporteren, en de eigen koppeling beëindigen |
| Edit | Hernoemen, uitsluiten en instellingen en secties wijzigen |
| Import | Activiteitbestanden binnenhalen |
| Delete | Secties, labels en krachttrainingen verwijderen |

Geen enkele methode verwijdert een activiteit, welke rechten er ook zijn. De set methoden zijn de {{fact link.methodCount}} die [de API-referentie van de koppeling](/api/) noemt, bij protocol {{fact link.protocol}}.

Een verbinding houdt zestien verzoeken tegelijk open en antwoordt **busy** op meer, en elke lijst wordt per pagina gelezen.

Het land naast elke verbinding op de telefoon wordt opgezocht in een tabel in de app, dus er wordt geen externe dienst gevraagd, en het is bij benadering: het geeft aan waar een adresblok het eerst is toegewezen.
