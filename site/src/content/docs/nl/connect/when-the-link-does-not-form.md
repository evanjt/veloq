---
title: Als de koppeling niet tot stand komt
description: Wat elk bericht op de pagina betekent, en wat je eraan doet.
sidebar:
  order: 5
translatedFrom: f82f5a47e2284351352743020d27e82c38931bba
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

Het meeste dat misgaat met Connect is een van drie dingen: de telefoon is niet open, de code is verlopen of de twee apparaten kunnen elkaar niet vinden. De berichten hieronder zijn de woorden op de pagina en de telefoon.

{{walk connect-read-errors}}

## De pagina en de telefoon

| Je ziet | Het betekent | Wat te doen |
|---|---|---|
| **Open Veloq op je telefoon en houd hem ontgrendeld** | De telefoon antwoordt niet. | Open Veloq en laat hem vooraan staan. De pagina maakt zelf verbinding. |
| **Open Veloq op je telefoon om dit te wijzigen** | Lezen kan uit de kopie of een korte wekroep, maar een wijziging heeft de app vooraan nodig. | Open Veloq op de telefoon en doe het opnieuw. |
| **Heeft je telefoon nodig** | Die pagina staat niet in de kopie op deze computer. | Open Veloq op de telefoon. |
| **Geen geldige koppelcode, of hij is verlopen**, op de telefoon | De code is ouder dan {{fact link.pairingSeconds}} seconden, of is gebruikt. | Neem een nieuwe code van de pagina en scan opnieuw. |
| **Werk Veloq bij op je telefoon** | De telefoon is ouder dan waarin de pagina spreekt. | Werk Veloq bij en laad dan de pagina opnieuw. |
| **Laad deze pagina opnieuw** | De telefoon is nieuwer dan de pagina. | Laad opnieuw. Blijft het, dan staat de nieuwere pagina nog niet online. |
| **Deze browser kan niet met de telefoon koppelen** | De browser kan de verbinding niet maken of zijn sleutel niet bewaren. | Gebruik een actuele Chrome, Edge of Firefox. |
| **Deze browser is zijn koppeling vergeten** | Zijn opgeslagen gegevens zijn gewist. | Scan opnieuw. |

{{walk connect-phone-behind}}

## Gekoppeld, maar de pagina wacht

Een koppeling heeft de telefoon open nodig voor de meeste dingen. Lezen uit de kopie werkt zonder, en een push kan de telefoon een paar seconden wekken om te halen wat er veranderde. Schrijfacties, imports en exports hebben altijd Veloq open en vooraan nodig.

Op een iPhone toont een wekroep die niet wordt bezorgd in plaats daarvan een melding om op te tikken.

Nadat je op de telefoon de verbinding hebt verbroken, of als de telefoon een tijd buiten bereik was, biedt de pagina **Telefoon waarschuwen** aan. Die vraagt de helper een melding op de telefoon te tonen, waarop je tikt om Veloq te openen. De pagina zegt wanneer het verzoek is verstuurd. De helper staat één zo'n melding per dag voor elke koppeling toe, dus een tweede druk op dezelfde dag wordt geweigerd, en de pagina zegt dat.

## De twee apparaten kunnen elkaar niet vinden

Veloq gebruikt geen server om je gegevens te dragen. De apparaten ontmoeten elkaar via een helper die ze voorstelt, en praten dan rechtstreeks. Komt er geen direct pad tot stand, dan werkt de koppeling niet, en er is geen terugvalrelay.

- Zet eerst beide op hetzelfde wifi. Het eigen advies van de pagina als hij de telefoon niet kan bereiken is hetzelfde.
- Controleer onder **{{label remoteLink.title}}**, **{{label remoteLink.advancedTitle}}**, of **{{label remoteLink.directTitle}}** aan staat. Dat is standaard zo. De telefoon toont daar elk adres waarop hij antwoordt, elk met zijn eigen **{{label remoteLink.directAddressCopy}}**.
- Via een VPN heeft de telefoon meer dan één adres, en de computer kan er maar een paar bereiken. Zegt de pagina dat de telefoon niet antwoordde, dan biedt hij een vak voor een adres: typ er een dat de telefoon toont, en de pagina belt het meteen. Het commando `veloq` neemt hetzelfde adres met `--phone ADDR:PORT`.
- Een werk- of gastnetwerk dat apparaten van elkaar isoleert blokkeert een direct pad.
- Een thuiscomputer bereiken vanaf een telefoon op mobiele data is niet gemeten, dus Veloq belooft het niet.

## Een koppeling die weg is

Een koppeling verloopt na {{fact link.idleDays}} dagen zonder verbinding. De pagina heeft dan een nieuwe scan nodig. Je kunt ook een browser op de telefoon verwijderen onder **{{label remoteLink.title}}**, en de pagina vraagt dan opnieuw om te worden gekoppeld.

[Een computer koppelen](../linking-a-computer/) heeft de stappen.
