---
title: In een activiteit
description: De kaart achter het blad, de tabs erop, de statistiekkaarten en waar elk cijfer vandaan komt.
sidebar:
  order: 4
translatedFrom: 26f161950f110ee5b5415b7be689950a385c689c
claims:
  - says: An activity opens as a map with a sheet that rests at Peek, Half or Full, and as one plain page when it has no track.
    proof: src/features/activity/components/ActivityDetailScreenContent.tsx
  - says: The tabs are Charts always, Exercises for strength, Lengths for pool swims, and Route and Sections for activities with GPS when route matching is on.
    proof: src/features/activity/components/ActivityDetailCard.tsx
  - says: Map layers on an activity holds the style, 3D, colour by gradient, and the heatmap, sections and routes around it.
    proof: src/features/maps/components/DetailMapLayers.tsx
  - says: Colour by gradient uses steps at 2, 5 and 10 percent, not a smooth ramp.
    proof: src/features/maps/lib/divergingStep.ts
  - says: The stat cards are load, power, heart rate, cadence, speed, new ground, energy and conditions, and a card whose stream is already drawn as a lane is left out.
    proof: src/features/activity/lib/statListLayout.ts
  - says: The sections tab marks a section on the map on the first tap and opens it on the second.
    proof: src/features/activity/components/ActivitySectionsSection.tsx
  - says: A line at the foot names the source when it is not intervals.icu.
    proof: src/features/activity/components/ActivityProvenance.tsx
  - says: When the activity produced a notification, the charts tab shows, under the stat cards, the notification as it was sent and the figures it was judged on.
    proof: src/features/activity/components/ActivityNotificationClaim.tsx#ActivityNotificationClaim
---

Tik op een kaart in de feed en de activiteit opent.

{{walk tab-feed}}

## De kaart en het blad

De track staat op de kaart, en erboven ligt een blad. Het blad rust op drie hoogtes, **{{label maps.sheetStop.peek}}**, half en vol, zodat je de cijfers kunt lezen en toch kunt zien waar je was. Sleep het ertussen. Een activiteit zonder track, een gymsessie of een rit op de rollen, is één gewone pagina.

{{walk activity-sheet}}

Op een tablet, of in een breed genoeg venster, staat het blad naast de kaart in plaats van erover.

## De knoppen van de kaart

**{{label maps.layers}}** bevat wat de kaart tekent:

- de kaartstijl, licht, donker of satelliet;
- 3D-terrein;
- **{{label maps.colorByGradient}}**, als de activiteit hoogte heeft. Het kleurt de track in stappen: vlak tot 2 procent, daarna 2 tot 5, 5 tot 10 en meer dan 10, koel voor bergaf en warm voor bergop; <!-- figure: the step edges in maps/lib/divergingStep.ts -->
- de **heatmap**, **secties** en **routes** rond deze activiteit. Alle drie staan eerst uit, en Veloq onthoudt je keuze apart voor activiteit-, sectie- en routekaarten.

{{walk activity-layers}}

Ernaast staan een knop voor de kaart op volledig scherm en een kompas dat verschijnt als je de kaart draait of kantelt. Tik op een sectie of de gevonden route op de kaart en zijn tab opent, met het blad opgetild vanaf de laagste stand.

Welke stijl, 3D of camera je ook achterlaat bij het verlaten van een activiteit, wordt voor die activiteit bewaard. Verlaat je 3D nadat je de camera hebt verplaatst, dan wordt het plaatje in de feed daarvan opnieuw getekend, met een ongedaanknop.

## De tabs

- **{{label activityDetail.tabs.charts}}** is er altijd. Zie [de grafieken lezen](../reading-the-charts/).
- **Oefeningen** is de eerste tab bij een krachttraining.
- **Banen** is voor een zwemtraining in het bad: een tabel per slag en elke baan.
- **{{label activityDetail.tabs.route}}** vergelijkt deze activiteit met je andere op dezelfde route, of zegt dat er nog geen match is.
- **{{label activityDetail.tabs.sections}}** heeft een kaart voor elke sectie die de activiteit kruist, elk met een klein plotje van je tijden. De bovenste regel telt records, sneller en langzamer. Tik eenmaal op een kaart om hem op de kaart te markeren en nog eens om hem te openen. Veeg er een weg om hem van deze activiteit te verwijderen, met een ongedaanknop.

De tabs voor route en secties verschijnen bij activiteiten met gps, en alleen als routeherkenning aan staat. Zie [routes en secties](../../routes-and-sections/).

## Waarom je een melding kreeg

Een activiteit die een melding opleverde toont, onder de statistiekkaarten op zijn tab met grafieken, **{{label activity.notificationClaim.title}}**. Daar staat de melding zoals hij is verstuurd en de cijfers waarop hij werd beoordeeld: je tijd op een sectie tegenover de tijd om te verslaan, of de watts van een drempelstap. Was de routeherkenning nog niet rond toen de melding werd verstuurd, dan zegt het dat. Een activiteit die er geen opleverde toont niets.

## Statistiekkaarten

Onder de grafieken staan kaarten voor trainingsbelasting, vermogen, hartslag, cadans, snelheid of tempo, nieuw terrein, energie en omstandigheden. Een kaart verschijnt als de activiteit het cijfer heeft, en er wordt er een weggelaten als zijn stream al een baan in de grafiek is. Tik op een kaart voor het blad erachter: het maximum, de cijfers die ernaast staan en, bij hartslag, de rusthartslag en variabiliteit van die dag.

Een paar ervan zeggen waar ze vandaan komen:

- **Vereist intervals.icu** staat waar hartslagherstel, belasting of weer zou staan, bij een activiteit die intervals.icu niet heeft geleverd.
- **Nieuw terrein** is het aandeel van de kaartvakjes dat je aanraakte en dat geen eerdere activiteit had. Zie [nieuw terrein](../../maps-and-charts/advanced/new-ground/).

## Waar het vandaan kwam

Een regel onderaan zegt waar de activiteit vandaan kwam als dat niet intervals.icu is: opgenomen op deze telefoon, geïmporteerd uit een bestand, uit Health Connect of Apple Health, of aangevuld uit je Garmin-bestand.

Kon een deel van een activiteit niet worden gelezen, dan zegt een melding welk deel, de track of de streams.
