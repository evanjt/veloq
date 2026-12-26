---
title: De link-API
description: 'Hoe de methoden van de telefoon heten en worden toegestaan, de protocolversies, de limieten van één verbinding, de fouten die een aanroep kan geven en wat de link niet biedt.'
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

Alles wat de Connect-pagina, het commando `veloq` en het Python-pakket doen, is een aanroep van een benoemde methode op de telefoon. Deze pagina zegt wat een scriptschrijver over die aanroepen moet weten. Het is geen webinterface: de telefoon biedt geen adres om een verzoek naartoe te sturen.

## Geen webadres

Er is geen HTTP- of REST-interface, en geen server op je computer die je gegevens bewaart. Een script bereikt de telefoon via het [commando `veloq`](../the-veloq-command/), het [Python-pakket](../scripts-in-python-and-a-shell/) of de Rust-client. Elk daarvan gebruikt de versleutelde link die [wat de link verstuurt](../../../connect/advanced/what-the-link-sends/) beschrijft.

## Methoden

Een methode heeft een naam zoals `feed.page`, het recht dat ze nodig heeft, of ze schrijft, en een beschrijving. `veloq methods` toont elke methode op een telefoon met haar recht, en `veloq get METHOD '{"limit":5}'` en `veloq call` voeren er een uit, met de parameters als JSON.

De engine bezit de tabel. De methodelijst, de TypeScript-types en het JSON-schema worden ervan afgeleid, dus een methode die in de engine erbij komt, verschijnt in alle drie.

Elke aanroep heeft een van vier rechten nodig, die de atleet bij het koppelen geeft:

| Recht | Laat een apparaat |
|---|---|
| read | Alles lezen en de bibliotheek exporteren. Een apparaat heeft dit altijd |
| edit | Hernoemen, uitsluiten, instellingen wijzigen en secties bewerken |
| import | Activiteitsbestanden binnenbrengen |
| delete | Een sectie, een krachttraining of een label bij elke activiteit verwijderen |

Geen enkele methode verwijdert een activiteit.

## Protocolversies

De telefoon en een client noemen elk de nieuwste en oudste versie die ze spreken in `link.hello`, dat als eerste wordt verstuurd, en praten met de hoogste die ze allebei hebben. De huidige versie is {{fact link.protocol}}, en de oudste die de telefoon nog beantwoordt is {{fact link.oldestProtocol}}. Een client die ouder is dan de oudste van de telefoon, of een telefoon die ouder is dan die van de client, krijgt te horen dat hij moet updaten.

Vanaf versie 3 is een antwoord een reeks binaire frames: elk draagt tot 16 KiB achter een kop van 10 bytes, en een lang antwoord wordt gegzipt voordat het in stukken wordt gesneden.

## Limieten

- Een verbinding houdt {{fact link.asksOutstanding}} openstaande vragen vast. Op de volgende volgt `busy` en wordt hij niet uitgevoerd.
- Een lijst geeft hoogstens {{fact link.pageRows}} rijen per pagina. Vraag om de volgende pagina om verder te lezen.
- Een export wordt per keer hoogstens 1 MiB gelezen.

## Fouten

| Het antwoord | Betekent |
|---|---|
| `not linked` | De telefoon heeft geen link voor dit apparaat, of de link is beëindigd |
| `not permitted: this device has no X scope` | De aanroep vraagt een recht dat het apparaat niet kreeg |
| `phone locked` | Een schrijfactie terwijl Veloq niet vooraan staat op de telefoon |
| `unknown method: NAME` | De telefoon heeft geen methode met die naam |
| `busy` | Er stonden al {{fact link.asksOutstanding}} vragen open |
| `bad id` | De id van het verzoek is er een die een frame niet kan dragen |
| `version` | De twee kanten delen geen protocolversie |
