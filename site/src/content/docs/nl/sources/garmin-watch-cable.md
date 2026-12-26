---
title: Een Garmin-horloge aan een kabel
description: Activiteiten rechtstreeks van een Garmin-horloge lezen dat aan een Android-telefoon hangt, wat elke melding betekent en wat het niet kan.
sidebar:
  order: 4
translatedFrom: fb3b09860c309c4b0d2b4db0814d61ab3181f45d
claims:
  - says: Watch import is an experimental feature, off until turned on, and Android only.
    proof: src/features/settings/lib/experimentalFeatures.ts#EXPERIMENTAL_FEATURES
  - says: Veloq reads the watch and never writes to it.
    proof: src/features/settings/components/WatchImportPage.tsx
  - says: The watch screen says one line for each state of the watch, and offers the action that state allows.
    proof: src/features/settings/lib/watchImportLines.ts#watchImportAction
  - says: A watch that stays getting ready past the limit gets a line that says how to reseat it.
    proof: src/features/settings/lib/watchImportLines.ts#PREPARING_SLOW_MS
  - says: A read keeps going with Veloq closed or the screen left, and Cancel stops it after the file in hand.
    proof: modules/veloq-usb-watch/android/src/main/java/com/veloq/usbwatch/WatchReadService.kt
  - says: With the feature off, a listed watch posts one offer in the notification panel, and the phone's device list is the only thing read.
    proof: src/features/settings/lib/notifications/watchCableNotice.ts
  - says: The watch mark in the title bar shows while the feature is on, outside demo, on Android, with a watch on the cable.
    proof: src/shared/ui/WatchCableHeaderItem.tsx
  - says: The watch screen lists the files the library lacks, and counts those it probably holds already.
    proof: src/features/settings/lib/watchImport.ts#splitWatchAnswers
---

Een Garmin-horloge kan zijn activiteitenbestanden via de oplaadkabel aan de telefoon geven. Veloq leest ze, bewaart de bestanden die je bibliotheek mist, en doet dat zonder dat het horloge eerst met iets synchroniseert. Handig voor de rit die Garmin Connect nooit bereikte, en voor een reis zonder bereik.

## Wat je nodig hebt

- een Android-telefoon en de kabel die bij het horloge zat, met een adapter als de telefoon een andere poort heeft
- een Garmin-horloge dat op USB-stand **telefoon** of **MTP** staat, niet massaopslag
- de functie aan: open **{{label experimental.title}}** in de groep **{{label about.developer}}** van Instellingen en zet **{{label experimental.usbWatch.title}}** aan

Zonder enig account heeft het eerste scherm een rij, **{{label login.startWatch}}**, die de activiteiten van het horloge via de kabel binnenhaalt. {{label login.watchBrings}}

Het is een voorproefje, dus het staat uit tot je het aanzet. Als het uitstaat en er een Garmin-horloge aan hangt, biedt het meldingenpaneel het één keer aan, en een tik zet het aan en opent het horlogescherm. Dat aanbod leest alleen de eigen lijst van aangesloten apparaten van de telefoon en niets anders.

## Het horloge lezen

Sluit het horloge aan. Een horlogesymbool verschijnt in de titelbalk zolang het aan de kabel hangt, en het opent het horlogescherm, met de titel **{{label watchImport.title}}**.

{{walk watch-import}}

Sla de eerste keer de activiteit op het horloge op en laat het eerst synchroniseren, en tik dan op **{{label watchImport.action.connect}}**. Android vraagt of Veloq het apparaat mag gebruiken. Veloq leest dan de bestandslijst van het horloge, zet de bestanden opzij die de bibliotheek al heeft en toont de rest onder **{{label watchImport.listTitle}}**. Kies er een paar of neem ze allemaal, en Veloq kopieert ze en importeert ze als elk ander bestand.

Een horloge kan tot {{fact watch.gettingReadySeconds}} seconden nodig hebben om klaar te zijn, dus geef het een minuut voor je gaat prutsen.

Een leesronde gaat door als je het scherm verlaat of Veloq sluit. Bestanden die al gekopieerd zijn blijven bewaard, dus een kabel die halverwege eruit gaat kost je het bestand in behandeling en verder niets. **{{label watchImport.action.cancel}}** stopt na het huidige bestand.

## Wat elke melding betekent

| Het scherm zegt | Wat het betekent | Wat te doen |
|---|---|---|
| {{label watchImport.line.absent}} | Niets aan de kabel dat de telefoon herkent. | Controleer of de kabel data voert en niet alleen stroom. |
| {{label watchImport.line.preparing}} | Het horloge opent zich voor de telefoon. | Wacht. |
| {{label watchImport.line.preparingSlow}} | Het heeft niet op tijd geantwoord. | Doe wat er staat: steek de kabel opnieuw in en controleer de USB-stand van het horloge. |
| {{label watchImport.line.needsTap}} | Android heeft Veloq nog niet binnengelaten. | Tik op {{label watchImport.action.connect}} en accepteer. |
| {{label watchImport.line.busy}} | Het horloge gebruikt zijn eigen opslag, bijvoorbeeld om een activiteit op te slaan. | Wacht en probeer het dan opnieuw. |
| {{label watchImport.line.ready}} | Alles staat klaar. | Tik op {{label watchImport.action.read}}. |
| {{label watchImport.line.finished}} | De gevraagde bestanden zijn binnen. | Haal de kabel eruit, of lees nog eens. |
| {{label watchImport.line.stalled}} | Het horloge viel midden in het lezen stil. | Steek de kabel opnieuw in en probeer het nog een keer. |
| {{label watchImport.line.unsupported}} | Veloq kon niet met dit horloge praten. | Zet de USB-stand op telefoon of MTP. |
| {{label watchImport.line.off}} | Twee fouten achter elkaar, dus de functie schakelde zichzelf uit. | Tik op {{label watchImport.action.turnOn}} als je het weer wilt proberen. |

## Veiligheid

Veloq leest alleen van je horloge. Het schrijft er niets naartoe en verwijdert er niets van.

Elke USB-verbinding met een horloge kan het toch laten herstarten of een lopende opname beëindigen, wat er ook aan de andere kant hangt. Sla de activiteit op en synchroniseer het horloge voordat je het aansluit.

## Wat het niet kan

- Het werkt niet op iPhone.
- Het bereikt geen horloge dat zich als schijf aan de telefoon laat zien. Zet het horloge in plaats daarvan op de telefoon- of MTP-stand.
- Het leest activiteiten. Slaap en hartslagvariabiliteit kunnen het horloge al verlaten hebben, dus die komen van je Garmin-sleutel of een andere bron, niet van de kabel.

Een activiteit die het horloge bewaart staat in haar lijst **{{label activity.places.title}}** als **{{label activity.places.watch.name}}**, in [in een activiteit](../../activities-and-the-map/inside-an-activity/). De andere Garmin-routes staan in [Garmin](../garmin/).
