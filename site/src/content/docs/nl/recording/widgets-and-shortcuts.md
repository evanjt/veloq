---
title: Widgets en snelkoppelingen
description: De widgets op het beginscherm, hoe vers ze zijn en de manieren om Veloq klaar om op te nemen te openen van buiten de app.
sidebar:
  order: 6
translatedFrom: 539ddbd3a1ae5413ca6b2f95d7c03b2e44481187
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
---

Veloq heeft vier widgets voor het beginscherm en een paar manieren om de app klaar om op te nemen te openen. Alles staat op de telefoon, zonder iets naar een server te sturen.

## De widgets

- **Samenvatting**: een hoofdcijfer, een sparkline en ondersteunende cijfers. Vanaf middelgroot heeft hij een opnameknop.
- **Laatste activiteit**: de laatste activiteit, hoe hij zich op zijn route verhield en eventuele records.
- **Inzichten**: je beste inzichten, en jij kiest welke soorten.
- **Kracht**: een lichaamsdiagram van de laatste dertig dagen.

Op Android kan elke widget van grootte veranderen, en Samenvatting en Inzichten hebben een instelscherm waar je tot vier ondersteunende cijfers kiest. Op een iPhone staan widgets alleen op het beginscherm, niet op het vergrendelscherm. De cijfers, of de soorten inzichten, kiezen vraagt iOS 17, en een oudere iPhone toont een vaste set.

Widgets verversen na elke synchronisatie. Android ververst ze ook elke zes uur als het netwerk en batterij over heeft, en waar je de Garmin-controle op de achtergrond hebt aangezet draait die eerst in dezelfde ronde. Een iPhone herlaadt ongeveer elke vier uur, maar iOS bepaalt wanneer. Na een dag zonder verversing wordt de leeftijdsregel op beide oranje. Uitgelogd of in de demo toont een widget voorbeeldcijfers, gemarkeerd als demo.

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
