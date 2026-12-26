---
title: Toestemmingen
description: Elke toestemming die Veloq aan de telefoon vraagt, wanneer hij erom vraagt en wat hij doet zonder.
sidebar:
  order: 4
translatedFrom: cb12437316414079ad3f8146a965fc3b4d644c1f
claims:
  - says: Veloq installs on iOS and Android versions from a floor set in the build.
    proof: app.json#deploymentTarget
  - says: The iPhone prompts say why each permission is asked, and the camera, local network, Face ID and Bluetooth reasons are the app's own words.
    proof: src/plugins/nativeStrings.js#INFO_PLIST_STRINGS
  - says: The Android build declares location, a location foreground service, network state, notifications, vibration and Health Connect reads, and blocks audio recording, drawing over other apps and the old storage permissions.
    proof: app.json#blockedPermissions
  - says: Calendar writing and activity writing on intervals.icu are asked together, on the Keep my plan in step switch's own tap, and sign-in asks for read access only.
    proof: src/features/settings/components/PlanExchangeGroup.tsx
  - says: Android 12 and later scan for Bluetooth sensors with no location grant, and the older Bluetooth permissions stop at Android 11.
    proof: src/plugins/with-android-bluetooth.js#configureManifest
  - says: The Always location prompt is asked once, on iPhone only, after an activity started from a quick-start surface is running.
    proof: src/features/recording/hooks/useAlwaysLocationPrompt.ts#useAlwaysLocationPrompt
  - says: An Android recording is a foreground service on the foreground grant alone, with no background location.
    proof: src/features/recording/hooks/useAlwaysLocationPrompt.ts
  - says: Health Connect reads are the twelve permissions the manifest declares.
    proof: src/plugins/with-android-health-connect.js
  - says: The Apple Health entitlement is read only.
    proof: src/plugins/with-ios-health.js
  - says: The camera scans the QR code of a Nextcloud app password and a link code.
    proof: src/features/settings/components/LinkedDevices.tsx#QrScanner
  - says: Face ID, Touch ID, a fingerprint or the phone's PIN is asked before the recovery key is shown, and to open Veloq when App lock is on.
    proof: src/shared/app/deviceAuthentication.ts
---

Veloq vraagt om een toestemming op het moment dat een functie hem nodig heeft en niet bij het opstarten. Hij werkt ook zonder de toestemmingen die je weigert, behalve waar de tabel zegt wat er stopt.

Veloq draait op {{fact os.iosMin}} en nieuwer op iPhone, en op Android {{fact os.androidMin}} en nieuwer.

| Toestemming | iPhone | Android | Gevraagd wanneer |
|---|---|---|---|
| Locatie | While Using the app. Always wordt één keer gevraagd, om te starten vanuit Siri, het Bedieningspaneel of een widget | While Using the app | Je start een opname, of vraagt om je positie op een kaart |
| Bluetooth | Ja | Zoeken en verbinden | Je koppelt een sensor |
| Camera | Ja | Ja | Je scant een Nextcloud-appwachtwoord, of de code van een computer die je koppelt |
| Meldingen | Ja | Ja | Je zet meldingen aan |
| Gezondheid | Apple Gezondheid, alleen lezen | Health Connect, alleen lezen | Je voegt het toe als bron |
| Lokaal netwerk | Ja | Niet gevraagd | Een computer op je netwerk vindt je telefoon om te koppelen |
| Face ID, vingerafdruk of pincode | Face ID of Touch ID, anders de toegangscode | Vingerafdruk of pincode | Je toont de herstelsleutel, of opent Veloq met App lock aan. Op een telefoon zonder slot wordt niets gevraagd |

Een recente iPhone kan ook Face ID eisen voor elke app vanaf het beginscherm. Dat is het eigen slot van de telefoon en staat los van de [App lock](../../../backup-and-privacy/app-lock/) van Veloq.

## intervals.icu

Dit is toestemming op je intervals.icu-account, niet op de telefoon. Inloggen met OAuth vraagt om leestoegang tot activiteiten, welzijn, de agenda en instellingen, en om niets anders.

| Toestemming | Gevraagd wanneer | Waarvoor |
|---|---|---|
| Activiteiten schrijven | Je eerste opname, of de schakelaar hieronder | Een opname uploaden en koppelingen versturen |
| Agenda schrijven | **{{label planExchange.switch}}** aanzetten | Je eigen planitems en wijzigingen versturen |

De twee worden samen gevraagd, op één pagina, door de tik op de schakelaar zelf. Agenda schrijven weigeren laat de schakelaar uit. Activiteiten schrijven weigeren verstuurt de items en houdt koppelingen in Veloq. Een persoonlijke API-sleutel heeft beide al en toont geen pagina. Zie [plannen uitwisselen](../../../sources/exchanging-plans/).

## Locatie

Opnemen gebruikt hem om je track te tekenen, en kaarten gebruiken hem om te tonen waar je bent. Op een iPhone is **Always** optioneel en wordt één keer gevraagd, nadat een activiteit die je vanaf een snelstartoppervlak startte loopt. Weiger je, dan neemt elke activiteit die je in de app start nog steeds op met de toestemming While Using.

Veloq heeft op Android geen achtergrondlocatie. Een opname is een voorgrondservice die een melding toont zolang de activiteit loopt, en hij draait op de voorgrondtoestemming alleen.

## Bluetooth

Veloq verbindt met hartslag-, vermogens- en cadanssensoren. Op Android 12 en nieuwer is voor het zoeken geen locatietoestemming nodig. Op Android 11 en ouder gebruikt Veloq de oudere Bluetooth-toestemmingen, die hij alleen voor die versies declareert, en gelden de eigen regels van Android ervoor. Een telefoon zonder Bluetooth-hardware draait Veloq gewoon, en het sensorscherm zegt het.

## Camera

Voor twee codes: de QR-code van een Nextcloud-appwachtwoord, als je een WebDAV-back-up instelt, en de code van een computer als je er een koppelt. Hij neemt geen geluid op.

## Gezondheid

Op een iPhone leest Veloq trainingen uit Apple Gezondheid, met hun routes, hartslag, vermogen, cadans, snelheid en afstand. Staat welzijn aan, dan leest hij ook rusthartslag, hartslagvariabiliteit, slaap, gewicht en stappen. Op Android geeft Health Connect hetzelfde via de leestoestemmingen die Veloq declareert: training en routes, hartslag, vermogen, snelheid, afstand, behaalde hoogtemeters, rusthartslag, hartslagvariabiliteit, slaap, gewicht en de oudere geschiedenis. Veloq vraagt om uit beide te lezen en declareert geen schrijfrechten.

## Wat Veloq aan Android vraagt niet te hebben

Veloq blokkeert de toestemmingen voor geluid opnemen, tekenen over andere apps en lezen en schrijven van gedeelde opslag. Met de bestandskiezer van de telefoon zelf kan Veloq een bestand lezen dat jij kiest.

## Lokaal netwerk en de herstelsleutel

Een computer op hetzelfde netwerk vindt je telefoon via het lokale netwerk, en iOS vraagt eerst jou. De herstelsleutel wordt getoond nadat het eigen slot van je telefoon bevestigt dat jij het bent, waar een slot is ingesteld.
