---
title: Et Garmin-ur på et kabel
description: Aktiviteter læst direkte fra et Garmin-ur, der sidder i en Android-telefon, hvad hver besked betyder, og hvad det ikke kan.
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

Et Garmin-ur kan give sine aktivitetsfiler til telefonen over opladerkablet. Veloq læser dem, beholder dem, dit bibliotek mangler, og gør det uden, at uret først synkroniserer til noget. Det er praktisk til løbeturen, der aldrig nåede Garmin Connect, og til en tur uden signal.

## Hvad du skal bruge

- en Android-telefon og det kabel, der fulgte med uret, med en adapter, hvis telefonen har en anden port
- et Garmin-ur sat til USB-tilstanden **telefon** eller **MTP**, ikke masselager
- funktionen slået til: åbn **{{label experimental.title}}** i gruppen **{{label about.developer}}** i Indstillinger og slå **{{label experimental.usbWatch.title}}** til

Uden nogen konto har den første skærm en række, **{{label login.startWatch}}**, der henter urets aktiviteter over kablet. {{label login.watchBrings}}

Det er en forhåndsvisning, så den er slået fra, til du slår den til. Med den slået fra og et Garmin-ur i kablet tilbyder notifikationspanelet den én gang, og et tryk slår den til og åbner urskærmen. Det tilbud læser kun telefonens egen liste over tilsluttede enheder og intet andet.

## At læse uret

Sæt uret i. Et urmærke dukker op i titellinjen, mens uret sidder i kablet, og det åbner urskærmen med titlen **{{label watchImport.title}}**.

{{walk watch-import}}

Første gang skal du gemme aktiviteten på uret og lade det synkronisere først, og så trykke på **{{label watchImport.action.connect}}**. Android spørger, om Veloq må bruge enheden. Veloq læser så urets filliste, lægger dem til side, som biblioteket allerede har, og viser resten under **{{label watchImport.listTitle}}**. Vælg nogle eller tag alle, og Veloq kopierer dem over og importerer dem som enhver anden fil.

Et ur kan bruge op til {{fact watch.gettingReadySeconds}} sekunder på at blive klar, så giv det et minut, før du begynder at rode med det.

En læsning fortsætter, hvis du forlader skærmen eller lukker Veloq. Filer, der allerede er kopieret, bliver, så et kabel, der trækkes halvvejs, koster dig filen i gang og intet mere. **{{label watchImport.action.cancel}}** stopper efter den aktuelle fil.

## Hvad hver besked betyder

| Skærmen siger | Hvad det betyder | Hvad du skal gøre |
|---|---|---|
| {{label watchImport.line.absent}} | Intet på kablet, som telefonen genkender. | Tjek, at kablet fører data og ikke kun strøm. |
| {{label watchImport.line.preparing}} | Uret åbner sig for telefonen. | Vent. |
| {{label watchImport.line.preparingSlow}} | Det har ikke svaret i tide. | Gør, som der står: sæt kablet i igen og tjek urets USB-tilstand. |
| {{label watchImport.line.needsTap}} | Android har endnu ikke lukket Veloq ind. | Tryk på {{label watchImport.action.connect}} og accepter. |
| {{label watchImport.line.busy}} | Uret bruger sit eget lager, for eksempel til at gemme en aktivitet. | Vent, og prøv så igen. |
| {{label watchImport.line.ready}} | Alt er på plads. | Tryk på {{label watchImport.action.read}}. |
| {{label watchImport.line.finished}} | De filer, du bad om, er kopieret over. | Træk kablet ud, eller læs igen. |
| {{label watchImport.line.stalled}} | Uret gik i stå midt i læsningen. | Sæt kablet i igen, og prøv en gang til. |
| {{label watchImport.line.unsupported}} | Veloq kunne ikke tale med dette ur. | Sæt dets USB-tilstand til telefon eller MTP. |
| {{label watchImport.line.off}} | To fejl i træk, så funktionen slog sig selv fra. | Tryk på {{label watchImport.action.turnOn}}, når du vil prøve igen. |

## Sikkerhed

Veloq læser kun fra dit ur. Det skriver intet til det og sletter intet fra det.

Enhver USB-forbindelse til et ur kan alligevel genstarte det eller afslutte en optagelse i gang, uanset hvad der sidder i den anden ende. Gem aktiviteten, og synkroniser uret, før du sætter det i.

## Hvad det ikke kan

- Det virker ikke på iPhone.
- Det når ikke et ur, der ser ud som et drev for telefonen. Sæt i stedet uret til telefon- eller MTP-tilstand.
- Det læser aktiviteter. Søvn og pulsvariation kan allerede have forladt uret, så de kommer fra din Garmin-nøgle eller en anden kilde, ikke fra kablet.

En aktivitet, uret har, står i dens liste **{{label activity.places.title}}** som **{{label activity.places.watch.name}}**, i [inde i en aktivitet](../../activities-and-the-map/inside-an-activity/). De andre Garmin-veje står under [Garmin](../garmin/).
