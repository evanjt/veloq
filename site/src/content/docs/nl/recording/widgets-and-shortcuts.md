---
title: Widgets en snelkoppelingen
description: De widgets op het beginscherm, hoe vers ze zijn en de manieren om Veloq klaar om op te nemen te openen van buiten de app.
sidebar:
  order: 6
translatedFrom: dc940169f3ba9c1e62f4959bd3d53a6092cc527c
claims:
  - says: Every one-tap way into recording opens the record screen idle, so a tap in a pocket does not start a recording.
    proof: src/features/recording/lib/armCountdown.ts
  - says: On Android a Quick Settings tile opens an activity, and on iPhone a Control, Siri, Spotlight and Shortcuts can open one.
    proof: widget/android/java/RecordTileService.kt
  - says: A Control needs iOS 18, and Siri and Shortcuts offer a start phrase for the sports the athlete has recorded.
    proof: widget/ios/shared/VeloqAppShortcuts.swift
  - says: Choosing the metrics of the summary widget on an iPhone needs iOS 17, and an older iPhone gets a fixed set.
    proof: widget/ios/VeloqWidget/WidgetMetricIntent.swift
  - says: The widget age line turns amber after a day, on Android and on iPhone.
    proof: widget/android/java/SnapshotAge.kt
  - says: The Android widget refreshes in the background on a schedule, and every sync refreshes it.
    proof: modules/veloqrs/android/src/main/java/com/veloq/WidgetDataRefreshWorker.kt
  - says: Signed out or in the demo, a widget shows sample data marked as the demo.
    proof: src/features/home/lib/widgetSnapshot.ts
  - says: The Plan widget picks its days by the phone's date, so it moves on at midnight without the app, and each row opens Plan on that day.
    proof: widget/android/java/PlanWidgetModel.kt#dayUrl
  - says: A note, and an illness or injury mark a source sent, never reach the Plan widget.
    proof: modules/veloqrs/rust/veloqrs/src/widget_snapshot/plan.rs#shown
  - says: A plan change asks for a widget refresh.
    proof: src/features/home/hooks/usePlanWidgetRewrite.ts#scheduleWidgetSnapshot
---

Veloq heeft vijf widgets voor het beginscherm en een paar manieren om de app klaar om op te nemen te openen. Alles staat op de telefoon, zonder iets naar een server te sturen.

## De widgets

- **Samenvatting**: een hoofdcijfer, hoe het veranderde over de dagen van de grafiek, en een grafiek van alleen het hoofdcijfer met zijn twee grenzen erbij. Grotere formaten voegen vorm, je ondersteunende cijfers en een opnameknop toe. Zie hieronder.
- **Laatste activiteit**: de laatste activiteit, hoe hij zich op zijn route verhield en eventuele records.
- **Inzichten**: je beste inzichten, en jij kiest welke soorten.
- **Kracht**: een lichaamsdiagram van de laatste dertig dagen.
- **Plan**: wat er vandaag gepland staat, en op een middelgrote widget ook de volgende twee dagen. Zie hieronder.

Op Android kan elke widget van grootte veranderen, en Samenvatting en Inzichten hebben een instelscherm waar je tot vier ondersteunende cijfers kiest. Het instelscherm van Samenvatting heeft ook de keuze voor de vermoeidheidslijn. Op een iPhone staan widgets alleen op het beginscherm, niet op het vergrendelscherm. De cijfers, of de soorten inzichten, kiezen vraagt iOS 17, en een oudere iPhone toont een vaste set.

### Wat Samenvatting toont

Elk formaat leest in dezelfde volgorde: de naam, één groot getal, de verandering in woorden, dan de grafiek.

- **Klein**: het hoofdcijfer en zijn verandering, zoals "+6" boven "30 dagen", dan een grafiek van het hoofdcijfer. Waar het vak breed genoeg is, staan vorm en zijn zone naast het hoofdcijfer.
- **Middel**: links het hoofdcijfer, zijn verandering en zijn grafiek. Rechts staan het getal van vermoeidheid, vorm met zijn zone en je ondersteunende cijfers. Lage vakken en grote tekst laten de laatste cijfers het eerst vallen.
- **Groot**: hetzelfde, met zes weken vorm over zijn zones. Vanaf 300 dp hoog krijgt ook vermoeidheid een grafiek onder het hoofdcijfer.

De verandering beslaat de dagen die de grafiek toont, en het bijschrift zegt hoeveel. Met minder geschiedenis noemt het het echte aantal dagen.

De grafiek tekent alleen het hoofdcijfer. De lijn van vermoeidheid staat standaard uit, dus die deelt de grafiek niet meer. Zet hem aan met **Vermoeidheidslijn tonen** in de instellingen van de samenvattingskaart in de app, of met de keuze op het eigen instelscherm van de widget op Android en in zijn bewerkscherm op de iPhone. Vermoeidheid krijgt dan een eigen grafiek, met zijn naam, getal en grenzen. Op een kleine of middelgrote widget neemt die ruimte van de laatste ondersteunende cijfers. Is het vak te klein voor beide, dan blijft vermoeidheid een getal.

Zonder fitnessbron leidt de widget met de tijd van de week, dan de activiteiten en het gewicht van de week, en tekent hij geen grafiek. De keuze van het hoofdcijfer op het eigen instelscherm van de widget zet de week naast fitness, vorm en HRV, en een widget die op een van die staat houdt hem.

De schaal van de grafiek begint niet bij nul. Hij loopt van de laagste tot de hoogste waarde van de getoonde dagen, naar buiten afgerond, en is nooit smaller dan 10 punten. Beide grenzen staan erbij, en onder de lijn zit geen vulling. Een rustige maand kan er daardoor steil uitzien, dus lees de grenzen en de verandering in woorden. <!-- figure: LOAD_PLOT_SPAN in home/lib/plotScale.ts -->

Widgets verversen na elke synchronisatie. Android ververst ze ook elke zes uur als het netwerk en batterij over heeft, en waar je de Garmin-controle op de achtergrond hebt aangezet draait die eerst in dezelfde ronde. Een iPhone herlaadt ongeveer elke vier uur, maar iOS bepaalt wanneer. Na een dag zonder verversing wordt de leeftijdsregel op beide oranje. Uitgelogd of in de demo toont een widget voorbeeldcijfers, gemarkeerd als demo.

### Wat Plan toont

Plan is je week op het beginscherm, zonder het scrollen. Klein toont de eerste vermelding van vandaag, met een telling van al het andere dat die dag gepland staat. Middel toont vandaag, morgen en overmorgen, één rij elk. Een dag zonder iets zegt dat, en de rijen houden hun plek in beide gevallen.

De widget houdt de komende week op de telefoon en kiest vandaag naar de eigen datum van de telefoon, dus hij gaat om middernacht door zonder dat je Veloq opent. Tik op een rij en Plan opent op die dag.

Wedstrijden, sessies en je eigen tijd vrij staan erop. Notities blijven eraf, en ook een ziekte- of blessuremarkering die een gekoppelde bron stuurde, want iedereen kan naar een beginscherm kijken. Met niets gepland in de komende week, of als Veloq het plan nog niet heeft geschreven, vraagt de widget je Veloq te openen. Uitloggen of de bibliotheek verwijderen wist hem.

## Van buiten beginnen met opnemen

Elk hiervan opent Veloq op het opnamescherm met de sport gekozen. Je tikt nog steeds op start. Dat is met opzet, zodat een tik in een zak niets opneemt.

| | Android | iPhone |
|---|---|---|
| App-icoon ingedrukt houden | Drie recente sporten | Drie recente sporten |
| Tegel voor snelle instellingen | Ja | Nee |
| Bedieningscentrum, vergrendelscherm, actieknop | Nee | iOS 18 en later |
| Siri, Spotlight, Opdrachten | Nee | "Start een activiteit op Veloq", of een recente sport |
| Widgetknop | Samenvatting, middelgroot en groter | Samenvatting, middelgroot en groot |

## Buiten de app terwijl je opneemt

Een Android-opname heeft een melding met de klok, afstand, gemiddelde snelheid en een routespoor, en knoppen voor pauze, ronde en afronden. Een iPhone heeft een Live Activity en Dynamic Island met de klok, afstand, snelheid en spoor, en vanaf iOS 17 een pauzeknop. Een iPad heeft geen Live Activities. [Meldingen](../notifications/) noemt wat Veloq verder plaatst.
